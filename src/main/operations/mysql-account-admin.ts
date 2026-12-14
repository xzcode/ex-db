import {createHash} from 'node:crypto'
import {mysqlAccountSearch,mysqlAccountProtected,mysqlPrincipalSql,normalizeMysqlPrincipal,normalizeMysqlGrantChange,mysqlGrantSql,sanitizeMysqlGrants,normalizeMysqlLifecycle,mysqlLifecyclePreview,type MysqlAccountEngine,type MysqlAccountOperation,type MysqlAccountRow,type MysqlGrantSnapshot,type MysqlPrincipal} from '../../shared/mysql-account-admin'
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
 if(operation.action==='mysql.changeGrant'||operation.action==='mysql.accountLifecycle'){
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
