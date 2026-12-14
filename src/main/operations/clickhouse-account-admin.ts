import {createHash} from 'node:crypto'
import {chPrincipal,chAccountProtected,chAccountSql,normalizeChAccountChange,type ChAccountOperation,type ChAccountRow,type ChAccountSnapshot,type ChRoleGrant,type ChRoleMember,type ChPrivilege,type ChPrincipal} from '../../shared/clickhouse-account-admin'
import type {OperationResult,SqlRow} from '../../shared/types'
import {checkAborted,emptyResult,requireWrite,MAX_BYTES,type OperationContext} from './common'
export interface ChAccountDriver{query:(sql:string,params:Record<string,unknown>,limit:number)=>Promise<OperationResult>;command:(sql:string)=>Promise<unknown>}
const fail=()=>Error('CH_ACCOUNT: 无法完整读取账户或权限信息')
const text=(value:unknown)=>{if(typeof value!=='string'||value.length>4096||value.includes('\0'))throw fail();return value}
const nullable=(value:unknown)=>value===null?null:text(value)
const flag=(v:unknown)=>{if(v!=='0'&&v!=='1'&&v!==0&&v!==1)throw fail();return v==='1'||v===1}
const array=(v:unknown):string[]=>{
 const raw=JSON.parse(text(v)) as unknown
 if(typeof raw==='string')return [text(raw)]
 if(!Array.isArray(raw)||raw.length>500)throw fail()
 return raw.map(text)
}
const storageWritable=(storage:string)=>storage==='local_directory'
export async function executeChAccount(op:ChAccountOperation,context:OperationContext,driver:ChAccountDriver):Promise<OperationResult>{
 if(op.action==='clickhouse.changeAccount')requireWrite(context)
 const query=async(sql:string,params:Record<string,unknown>={},limit=500)=>{
  checkAborted(context.signal)
  let r:OperationResult
  try{r=await driver.query(sql,params,limit)}catch{checkAborted(context.signal);throw Error('CH_ACCOUNT: 原生账户查询失败，请检查服务端版本及权限')}
  if(r.truncated||!r.rawRows||r.rawRows.length>limit)throw fail()
  return r.rawRows
 }
 const who=await query('SELECT currentUser() AS name',{},1)
 if(who.length!==1)throw fail()
 const current=text(who[0]!.name)
 const roleEdges=async(p:ChPrincipal):Promise<ChRoleGrant[]>=>{
  const col=p.kind==='user'?'user_name':'role_name'
  const rows=await query('SELECT granted_role_name,granted_role_is_default,with_admin_option FROM system.role_grants WHERE '+col+'={name:String} ORDER BY granted_role_name LIMIT 501',{name:p.name})
  return rows.map(r=>({role:text(r.granted_role_name),default:flag(r.granted_role_is_default),admin:flag(r.with_admin_option)}))
 }
 async function currentRoleProtected(name:string){
  const seen=new Set<string>(),queue=(await roleEdges({kind:'user',name:current})).map(r=>r.role)
  while(queue.length){
   const next=queue.shift()!
   if(next===name)return true
   if(seen.has(next))continue
   if(seen.size>=100)throw Error('CH_ACCOUNT: 当前登录角色关系过多，禁止修改')
   seen.add(next);queue.push(...(await roleEdges({kind:'role',name:next})).map(r=>r.role))
   if(queue.length>5000)throw fail()
  }
  return false
 }
 function row(r:SqlRow,kind:ChPrincipal['kind']):ChAccountRow{
  const p=chPrincipal({kind,name:r.name}),id=text(r.id),storage=text(r.storage)
  if(!/^[a-f0-9-]{36}$/i.test(id))throw fail()
  return {...p,id,storage,protected:chAccountProtected(p,current)||!storageWritable(storage)}
 }
 const account=async(p:ChPrincipal,expanded=false)=>{
  const cols='name,toString(id) AS id,storage'+(expanded&&p.kind==='user'?',toJSONString(auth_type) AS auth_types,toJSONString(host_ip) AS host_ips,toJSONString(host_names) AS host_names_json,toJSONString(host_names_regexp) AS host_regex,toJSONString(host_names_like) AS host_like':'')
  const rows=await query('SELECT '+cols+' FROM system.'+(p.kind==='user'?'users':'roles')+' WHERE name={name:String} LIMIT 2',{name:p.name},2)
  if(rows.length>1)throw fail()
  return rows[0]?{r:rows[0],account:row(rows[0],p.kind)}:undefined
 }
 async function detail(p:ChPrincipal):Promise<ChAccountSnapshot>{
  const found=await account(p,true)
  if(!found)throw Error('CH_ACCOUNT: 用户或角色已变化或不存在，请刷新')
  const {r,account:actual}=found
  if(p.kind==='role'&&await currentRoleProtected(p.name))actual.protected=true
  const authTypes=p.kind==='user'?array(r.auth_types):[]
  const hostIps=p.kind==='user'?array(r.host_ips):[],hostNames=p.kind==='user'?array(r.host_names_json):[],hostRegex=p.kind==='user'?array(r.host_regex):[],hostLike=p.kind==='user'?array(r.host_like):[]
  const granted=await roleEdges(p)
  const members:ChRoleMember[]=p.kind==='role'?(await query('SELECT user_name,role_name,granted_role_is_default,with_admin_option FROM system.role_grants WHERE granted_role_name={name:String} ORDER BY user_name,role_name LIMIT 501',{name:p.name})).map(r=>{
   const user=nullable(r.user_name),role=nullable(r.role_name)
   if((user===null)===(role===null))throw fail()
   return {kind:user!==null?'user':'role',name:user??role!,default:flag(r.granted_role_is_default),admin:flag(r.with_admin_option)}
  }):[]
  const col=p.kind==='user'?'user_name':'role_name'
  const privileges:ChPrivilege[]=(await query('SELECT toString(access_type) AS access,database,table,column,is_partial_revoke,grant_option FROM system.grants WHERE '+col+'={name:String} ORDER BY access,database,table,column,is_partial_revoke,grant_option LIMIT 501',{name:p.name})).map(r=>({access:text(r.access),database:nullable(r.database),table:nullable(r.table),column:nullable(r.column),partial:flag(r.is_partial_revoke),grantOption:flag(r.grant_option)}))
  const s={account:actual,authTypes,hostIps,hostNames,hostRegex,hostLike,granted,members,privileges,editable:!actual.protected,passwordEditable:!actual.protected&&p.kind==='user'&&authTypes.length===1&&['sha256_password','double_sha1_password','plaintext_password'].includes(authTypes[0]!)}
  if(Buffer.byteLength(JSON.stringify(s))>MAX_BYTES)throw fail()
  return {...s,revision:createHash('sha256').update(JSON.stringify(s)).digest('hex')}
 }
 if(op.action==='clickhouse.accountCatalog'){
  if(op.kind!=='user'&&op.kind!=='role')throw fail()
  const search=op.search??'',offset=op.offset??0
  if(typeof search!=='string'||search.length>200||!Number.isSafeInteger(offset)||offset<0||offset>1000000)throw fail()
  const list=await query('SELECT name,toString(id) AS id,storage FROM system.'+(op.kind==='user'?'users':'roles')+' WHERE positionCaseInsensitiveUTF8(name,{search:String})>0 OR {search:String}=\'\' ORDER BY name LIMIT 101 OFFSET '+offset,{search},101)
  return {...emptyResult(''),queryReadOnly:true,chAccountPage:{current,kind:op.kind,accounts:list.slice(0,100).map(r=>row(r,op.kind)),nextOffset:list.length>100?offset+100:undefined}}
 }
 if(op.action==='clickhouse.accountDetail')return {...emptyResult(''),queryReadOnly:true,chAccountSnapshot:await detail(chPrincipal(op.target))}
 const c=normalizeChAccountChange(op.change),p=c.target
 if(chAccountProtected(p,current)||p.kind==='role'&&await currentRoleProtected(p.name))throw Error('CH_ACCOUNT: default 及当前登录身份受保护')
 let before:ChAccountSnapshot|undefined
 if(c.mode==='createUser'||c.mode==='createRole'){
  if(await account(p)||await account({kind:p.kind==='user'?'role':'user',name:p.name}))throw Error('EDIT_CONFLICT: 用户或角色已存在，请刷新')
 }else{
  before=await detail(p)
  if(!before.editable)throw Error('CH_ACCOUNT: 当前登录身份或配置文件身份受保护')
  if(before.revision!==c.revision)throw Error('EDIT_CONFLICT: 用户或角色权限已变化，请刷新后重试')
  if(c.mode==='password'&&!before.passwordEditable)throw Error('CH_ACCOUNT: 当前认证方式不支持可视化密码修改')
  if(c.mode==='drop'&&before.members.length)throw Error('CH_ACCOUNT: 请先移除全部角色成员')
 }
 const selected=c.mode==='grantRole'||c.mode==='revokeRole'?[c.role]:c.mode==='defaultRoles'?c.roles:[]
 for(const name of selected){
  if(!await account({kind:'role',name}))throw Error('CH_ACCOUNT: 指定角色不存在或不可见')
  const has=before?.granted.some(r=>r.role===name)??false
  if(c.mode==='grantRole'?has:!has)throw Error('EDIT_CONFLICT: 用户或角色权限已变化，请刷新后重试')
 }
 if(c.mode==='grantPrivilege'||c.mode==='revokePrivilege'){
  if((await query('SELECT name FROM system.databases WHERE name={db:String} LIMIT 1',{db:c.database},1)).length!==1)throw Error('CH_ACCOUNT: 目标数据库或表不存在')
  if(c.table!==undefined&&(await query('SELECT name FROM system.tables WHERE database={db:String} AND name={table:String} LIMIT 1',{db:c.database,table:c.table},1)).length!==1)throw Error('CH_ACCOUNT: 目标数据库或表不存在')
  // Only exact explicit non-column grants may be revoked here; broad and
  // partial revokes, wildcard and inherited permissions remain native.
  if(c.mode==='revokePrivilege'&&c.privileges.some(priv=>!before?.privileges.some(r=>r.access===priv&&r.database===c.database&&r.table===(c.table??null)&&r.column===null&&!r.partial)))throw Error('CH_ACCOUNT: 仅支持撤销明确显示的直接权限')
 }
 checkAborted(context.signal)
 try{await driver.command(chAccountSql(c,false))}
 catch(e){
  checkAborted(context.signal)
  const code=String((e as {code?:unknown})?.code??'UNKNOWN').replace(/[^a-zA-Z0-9_-]/g,'').slice(0,80)
  throw Error('CH_ACCOUNT: 原生账户操作失败（'+code+'）。请检查服务端版本及权限')
 }
 return emptyResult('ClickHouse 用户或角色操作已提交',1)
}
