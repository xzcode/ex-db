import {createHash} from 'node:crypto'
import {mysqlAccountSearch,mysqlAccountProtected,mysqlPrincipalSql,normalizeMysqlPrincipal,normalizeMysqlGrantChange,mysqlGrantSql,sanitizeMysqlGrants,normalizeMysqlLifecycle,mysqlLifecyclePreview,normalizeMysqlRoleChange,mysqlRoleSql,sameMysqlPrincipal,mysqlRoleDropEligible,type MysqlRoleEdge,type MysqlRoleGraph,type MysqlAccountEngine,type MysqlAccountOperation,type MysqlAccountRow,type MysqlGrantSnapshot,type MysqlPrincipal} from '../../shared/mysql-account-admin'
import type {OperationResult,SqlValue} from '../../shared/types'
import {requireWrite,checkAborted,emptyResult,type OperationContext} from './common'
type NativeRows={values:unknown[][];truncated:boolean}
export interface MysqlAccountDriver{transactionActive:boolean;query:(sql:string,parameters:SqlValue[],limit:number,prepared:boolean)=>Promise<NativeRows>}
const fail=()=>Error('MYSQL_ACCOUNT: 无法完整读取账户或授权信息')
function readAccount(row:unknown[],engine:MysqlAccountEngine,current:string):MysqlAccountRow{
 if(!row||typeof row[0]!=='string'||typeof row[1]!=='string')throw fail()
 const account=normalizeMysqlPrincipal({user:row[0],host:row[1],kind:engine==='mariadb'&&String(row[3])==='Y'?'role':'account'},engine)
 return {...account,plugin:typeof row[2]==='string'?row[2].slice(0,128):'',...(engine==='mysql'?{locked:row[3]==='Y'?true:row[3]==='N'?false:undefined,passwordExpired:row[4]==='Y'?true:row[4]==='N'?false:undefined}:{defaultRole:typeof row[4]==='string'?row[4]:undefined}),protected:mysqlAccountProtected(account,current)}
}
const selectColumns=(engine:MysqlAccountEngine)=>engine==='mysql'?'User,Host,plugin,account_locked,password_expired':'User,Host,plugin,is_role,default_role'
const permissionDenied=(e:unknown)=>['ER_TABLEACCESS_DENIED_ERROR','ER_DBACCESS_DENIED_ERROR','ER_COLUMNACCESS_DENIED_ERROR','ER_ACCESS_DENIED_ERROR','ER_SPECIFIC_ACCESS_DENIED_ERROR'].includes(String((e as {code?:unknown})?.code))
export async function executeMysqlAccount(engine:MysqlAccountEngine,operation:MysqlAccountOperation,context:OperationContext,driver:MysqlAccountDriver):Promise<OperationResult>{
 const query=driver.query
 if(operation.action==='mysql.changeGrant'||operation.action==='mysql.accountLifecycle'||operation.action==='mysql.changeRole'){
  requireWrite(context)
  if(driver.transactionActive)throw Error('TRANSACTION_ACTIVE: 当前已有未完成事务')
 }
 const who=await query('SELECT CURRENT_USER()',[],1,false),current=who.values[0]?.[0]
 if(who.truncated||typeof current!=='string'||!current||current.length>1500)throw fail()
 async function account(input:MysqlPrincipal){
  const p=normalizeMysqlPrincipal(input,engine)
  const data=await query('SELECT '+selectColumns(engine)+' FROM mysql.user WHERE BINARY User=BINARY ? AND BINARY Host=BINARY ? LIMIT 2',[p.user,p.host],2,true)
  if(data.truncated||data.values.length!==1)throw Error('MYSQL_ACCOUNT: 账户已变化或不存在，请刷新')
  const row=readAccount(data.values[0]!,engine,current as string)
  if(row.kind!==p.kind)throw Error('MYSQL_ACCOUNT: 账户已变化或不存在，请刷新')
  return row
 }
 async function grants(input?:MysqlPrincipal):Promise<MysqlGrantSnapshot>{
  const actual=input?await account(input):undefined
  const raw=await query(actual?'SHOW GRANTS FOR '+mysqlPrincipalSql(engine,actual):'SHOW GRANTS',[],500,false)
  if(raw.truncated||!raw.values.length)throw fail()
  const safe=sanitizeMysqlGrants(raw.values.map(row=>row[0]))
  const revision=createHash('sha256').update(JSON.stringify({account:actual??null,...safe})).digest('hex')
  return {account:actual,current:current as string,...safe,revision,editable:!!actual&&!actual.protected}
 }
 async function roleGraph(input:MysqlPrincipal):Promise<MysqlRoleGraph>{
  const actual=await account(input)
  const bound=async(sql:string,params:SqlValue[])=>{
   const result=await query(sql,params,501,true)
   if(result.truncated||result.values.length>500)throw Error('MYSQL_ACCOUNT: 角色关系过多或读取不完整，禁止修改')
   return result.values
  }
  const edge=(row:unknown[],kind:'account'|'role'):MysqlRoleEdge=>{
   if(typeof row[0]!=='string'||typeof row[1]!=='string'||!['Y','N'].includes(String(row[2])))throw fail()
   return {principal:normalizeMysqlPrincipal({user:row[0],host:row[1],kind},engine),admin:row[2]==='Y'}
  }
  const args=[actual.user,actual.host]
  let granted:MysqlRoleEdge[],members:MysqlRoleEdge[],defaults:MysqlPrincipal[]
  if(engine==='mysql'){
   granted=(await bound('SELECT FROM_USER,FROM_HOST,WITH_ADMIN_OPTION FROM mysql.role_edges WHERE BINARY TO_USER=BINARY ? AND BINARY TO_HOST=BINARY ? ORDER BY BINARY FROM_USER,BINARY FROM_HOST LIMIT 501',args)).map(r=>edge(r,'account'))
   members=(await bound('SELECT TO_USER,TO_HOST,WITH_ADMIN_OPTION FROM mysql.role_edges WHERE BINARY FROM_USER=BINARY ? AND BINARY FROM_HOST=BINARY ? ORDER BY BINARY TO_USER,BINARY TO_HOST LIMIT 501',args)).map(r=>edge(r,'account'))
   defaults=(await bound('SELECT DEFAULT_ROLE_USER,DEFAULT_ROLE_HOST FROM mysql.default_roles WHERE BINARY USER=BINARY ? AND BINARY HOST=BINARY ? ORDER BY BINARY DEFAULT_ROLE_USER,BINARY DEFAULT_ROLE_HOST LIMIT 501',args)).map(r=>normalizeMysqlPrincipal({user:r[0],host:r[1],kind:'account'},engine))
  }else{
   granted=(await bound("SELECT Role,'' AS role_host,Admin_option FROM mysql.roles_mapping WHERE BINARY User=BINARY ? AND BINARY Host=BINARY ? ORDER BY BINARY Role LIMIT 501",args)).map(r=>edge(r,'role'))
   members=actual.kind==='role'?(await bound('SELECT m.User,m.Host,m.Admin_option,u.is_role FROM mysql.roles_mapping m LEFT JOIN mysql.user u ON BINARY u.User=BINARY m.User AND BINARY u.Host=BINARY m.Host WHERE BINARY m.Role=BINARY ? ORDER BY BINARY m.User,BINARY m.Host LIMIT 501',[actual.user])).map(r=>{
    if(!['Y','N'].includes(String(r[3])))throw fail()
    return edge(r,r[3]==='Y'?'role':'account')
   }):[]
   defaults=actual.kind==='account'&&actual.defaultRole?[normalizeMysqlPrincipal({user:actual.defaultRole,host:'',kind:'role'},engine)]:[]
  }
  const snapshot={account:actual,granted,members,defaults}
  return {...snapshot,revision:createHash('sha256').update(JSON.stringify(snapshot)).digest('hex'),editable:!actual.protected}
 }
 if(operation.action==='mysql.roleGraph')return {...emptyResult(''),queryReadOnly:true,mysqlRoleGraph:await roleGraph(operation.account)}
 if(operation.action==='mysql.changeRole'){
  const c=normalizeMysqlRoleChange(engine,operation.change)
  const protect=(p:MysqlPrincipal)=>{if(mysqlAccountProtected(p,current))throw Error('MYSQL_ACCOUNT: 当前登录账户及系统账户不允许在此修改')}
  const fresh=async(p:MysqlPrincipal,revision:string)=>{
   protect(p)
   const g=await roleGraph(p)
   if(!g.editable||g.revision!==revision)throw Error('EDIT_CONFLICT: 角色关系已变化，请刷新后重试')
   return g
  }
  if(c.mode==='create'){
   protect(c.role)
   const found=await query('SELECT User,Host FROM mysql.user WHERE BINARY User=BINARY ? AND BINARY Host=BINARY ? LIMIT 2',[c.role.user,c.role.host],2,true)
   if(found.truncated||found.values.length)throw Error('EDIT_CONFLICT: 账户已存在，请刷新')
  }else if(c.mode==='drop'){
   const g=await fresh(c.role,c.revision)
   // For MariaDB allow only the sole implicit current administrator
   // assignment as an exception to the no-direct-grantees rule.
   if(!mysqlRoleDropEligible(engine,g.account,g.members,current as string))throw Error('MYSQL_ACCOUNT: 删除前请锁定 MySQL 账户并移除全部角色成员')
   if(engine==='mariadb'){
    // MariaDB retains default-role records after revocation/drop. Refuse
    // deletion while any account still records this role as its default.
    const usage=await query("SELECT User,Host FROM mysql.user WHERE BINARY default_role=BINARY ? LIMIT 1",[c.role.user],1,true)
    if(usage.truncated||usage.values.length)throw Error('MYSQL_ACCOUNT: 请先清除该角色的默认角色引用')
   }else{
    const usage=await query('SELECT USER,HOST FROM mysql.default_roles WHERE BINARY DEFAULT_ROLE_USER=BINARY ? AND BINARY DEFAULT_ROLE_HOST=BINARY ? LIMIT 1',[c.role.user,c.role.host],1,true)
    if(usage.truncated||usage.values.length)throw Error('MYSQL_ACCOUNT: 请先清除该角色的默认角色引用')
   }
  }else{
   const g=await fresh(c.account,c.revision)
   const has=(p:MysqlPrincipal)=>g.granted.some(e=>sameMysqlPrincipal(e.principal,p))
   if(c.mode==='default'){
    for(const role of c.roles){protect(role);await account(role);if(!has(role))throw Error('MYSQL_ACCOUNT: 默认角色必须是直接授予的角色')}
   }else{
    protect(c.role);await account(c.role)
    if(has(c.role)!==(c.mode==='revoke'))throw Error('EDIT_CONFLICT: 角色关系已变化，请刷新后重试')
    if(c.mode==='revoke'&&g.defaults.some(r=>sameMysqlPrincipal(r,c.role)))throw Error('MYSQL_ACCOUNT: 请先清除该角色的默认角色引用')
    if(engine==='mariadb'&&c.mode==='grant'){
     const mode=await query('SELECT @@SESSION.sql_mode',[],1,false)
     if(mode.truncated||typeof mode.values[0]?.[0]!=='string'||!mode.values[0][0].split(',').includes('NO_AUTO_CREATE_USER'))throw Error('MYSQL_ACCOUNT: MariaDB 必须启用 NO_AUTO_CREATE_USER')
    }
   }
  }
  checkAborted(context.signal)
  await query(mysqlRoleSql(engine,c),[],1,false)
  return emptyResult('角色操作已提交',1)
 }
 if(operation.action==='mysql.accounts'){
  const search=mysqlAccountSearch(operation.search,operation.offset)
  try{
   const raw=await query('SELECT '+selectColumns(engine)+' FROM mysql.user WHERE LOCATE(?,User)>0 OR LOCATE(?,Host)>0 ORDER BY BINARY User,BINARY Host LIMIT 101 OFFSET '+search.offset,[search.query,search.query],101,true)
   if(raw.truncated)throw fail()
   return {...emptyResult(''),queryReadOnly:true,mysqlAccountPage:{engine,current,accounts:raw.values.slice(0,100).map(row=>readAccount(row,engine,current)),nextOffset:raw.values.length>100?search.offset+100:undefined,restricted:false}}
  }catch(e){
   if(!permissionDenied(e))throw e
   return {...emptyResult(''),queryReadOnly:true,mysqlAccountPage:{engine,current,accounts:[],restricted:true}}
  }
 }
 if(operation.action==='mysql.accountGrants')return {...emptyResult(''),queryReadOnly:true,mysqlGrantSnapshot:await grants(operation.account)}
 if(operation.action==='mysql.accountLifecycle'){
  const c=normalizeMysqlLifecycle(engine,operation.change)
  if(mysqlAccountProtected(c.account,current))throw Error('MYSQL_ACCOUNT: 当前登录账户及系统账户不允许在此修改')
  if(c.mode==='create'){
   const existing=await query('SELECT User,Host FROM mysql.user WHERE BINARY User=BINARY ? AND BINARY Host=BINARY ? LIMIT 2',[c.account.user,c.account.host],2,true)
   if(existing.truncated||existing.values.length)throw Error('EDIT_CONFLICT: 账户已存在，请刷新')
  }else{
   const before=await grants(c.account)
   if(!before.editable)throw Error('MYSQL_ACCOUNT: 当前登录账户及系统账户不允许在此修改')
   if(before.revision!==c.revision)throw Error('EDIT_CONFLICT: 账户授权已变化，请刷新后重试')
   // This editor supports password-based authentication, not external auth plugins.
   if(c.mode==='password'&&!['mysql_native_password','caching_sha2_password','sha256_password'].includes(before.account?.plugin||''))throw Error('MYSQL_ACCOUNT: 当前认证插件不支持可视化密码修改')
  }
  let sql=mysqlLifecyclePreview(engine,c)
  if(c.mode==='create'||c.mode==='password'){
   // Native DCL uses an actual SQL literal; escape it for this physical session.
   const mode=await query('SELECT @@SESSION.sql_mode',[],1,false)
   if(mode.truncated||typeof mode.values[0]?.[0]!=='string')throw fail()
   const noBackslash=mode.values[0][0].split(',').includes('NO_BACKSLASH_ESCAPES')
   const literal="'"+(noBackslash?c.password:c.password.replaceAll('\\','\\\\')).replaceAll("'","''")+"'"
   const target=mysqlPrincipalSql(engine,c.account)
   sql=(c.mode==='create'?'CREATE USER ':'ALTER USER ')+target+' IDENTIFIED BY '+literal+(c.mode==='create'&&c.locked?' ACCOUNT LOCK':'')
  }
  checkAborted(context.signal)
  try{await query(sql,[],1,false)}
  catch(e){
   checkAborted(context.signal)
   if(c.mode==='create'||c.mode==='password'){
    // A native error may echo the query or literal. Never return the original message.
    const code=String((e as {code?:unknown})?.code??'UNKNOWN').replace(/[^a-zA-Z0-9_-]/g,'').slice(0,80)
    throw Error('MYSQL_ACCOUNT: 账户或密码操作失败（'+code+'）。请检查服务器版本、权限及密码策略')
   }
   throw e
  }
  return emptyResult('账户操作已提交',1)
 }
 const change=normalizeMysqlGrantChange(engine,operation.change)
 const before=await grants(change.account)
 if(!before.editable)throw Error('MYSQL_ACCOUNT: 当前登录账户及系统账户不允许在此修改')
 if(before.revision!==change.revision)throw Error('EDIT_CONFLICT: 账户授权已变化，请刷新后重试')
 const db=await query('SELECT SCHEMA_NAME FROM information_schema.SCHEMATA WHERE BINARY SCHEMA_NAME=BINARY ? LIMIT 2',[change.database],2,true)
 if(db.truncated||db.values.length!==1||db.values[0]?.[0]!==change.database)throw Error('MYSQL_ACCOUNT: 目标数据库或数据表不存在或不可见')
 if(change.table!==undefined){
  const table=await query('SELECT TABLE_NAME FROM information_schema.TABLES WHERE BINARY TABLE_SCHEMA=BINARY ? AND BINARY TABLE_NAME=BINARY ? LIMIT 2',[change.database,change.table],2,true)
  if(table.truncated||table.values.length!==1||table.values[0]?.[0]!==change.table)throw Error('MYSQL_ACCOUNT: 目标数据库或数据表不存在或不可见')
 }
 // MariaDB's GRANT can create a missing account when NO_AUTO_CREATE_USER
 // is disabled. Do not allow that legacy behavior in the visual editor.
 if(engine==='mariadb'&&change.mode==='grant'){
  const mode=await query('SELECT @@SESSION.sql_mode',[],1,false)
  if(mode.truncated||typeof mode.values[0]?.[0]!=='string'||!mode.values[0][0].split(',').includes('NO_AUTO_CREATE_USER'))throw Error('MYSQL_ACCOUNT: MariaDB 必须启用 NO_AUTO_CREATE_USER')
 }
 checkAborted(context.signal)
 // One explicit native operation; no direct writes to system grant tables.
 await query(mysqlGrantSql(engine,change),[],1,false)
 // Do not make successful DCL appear to have failed if a subsequent read
 // loses permission or the connection drops. The caller refreshes separately.
 return emptyResult('授权操作已提交',1)
}
