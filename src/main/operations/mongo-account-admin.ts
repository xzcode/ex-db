import {createHash} from 'node:crypto'
import {BSON,type Document,type MongoClient} from 'mongodb'
import {mongoAuthDatabase,normalizeMongoPrincipal,normalizeMongoRoleRef,normalizeMongoAdminChange,mongoAdminCommand,mongoAccountProtected,mongoRoleKey,sameMongoPrincipal,type MongoPrincipal,type MongoRoleRef,type MongoAccountSummary,type MongoAccountSnapshot,type MongoPrivilege,type MongoAdminOperation} from '../../shared/mongo-account-admin'
import type {OperationResult} from '../../shared/types'
import {checkAborted,emptyResult,requireWrite,TIMEOUT_MS,MAX_BYTES,type OperationContext} from './common'
export interface MongoAccountDriver{command:(database:string,command:Document)=>Promise<Document>}
const fail=()=>Error('MONGO_ACCOUNT: 无法完整读取用户或角色信息')
const compare=(a:string,b:string)=>a<b?-1:a>b?1:0
const bounded=(v:unknown,max=500):unknown[]=>{if(!Array.isArray(v)||v.length>max)throw fail();return v}
const obj=(v:unknown):Record<string,unknown>=>{if(!v||typeof v!=='object'||Array.isArray(v))throw fail();return v as Record<string,unknown>}
function roles(v:unknown,max=500):MongoRoleRef[]{
 return bounded(v,max).map(normalizeMongoRoleRef).sort((a,b)=>compare(mongoRoleKey(a),mongoRoleKey(b)))
}
function strings(v:unknown):string[]{
 return bounded(v).map(x=>{if(typeof x!=='string'||x.length>256||/[\u0000-\u001f\u007f]/.test(x))throw fail();return x}).sort(compare)
}
function privileges(v:unknown):MongoPrivilege[]{
 return bounded(v).map(value=>{
  const p=obj(value),r=obj(p.resource)
  // Only documented scalar resource shapes. Unknown native resource types
  // fail closed instead of inventing a narrower privilege.
  const keys=Object.keys(r).sort()
  if(!keys.length||keys.length>2||keys.some(k=>!['db','collection','cluster','anyResource','system_buckets'].includes(k)))throw fail()
  const resource:Record<string,string|boolean>={}
  for(const key of keys){
   const val=r[key]
   if(key==='cluster'||key==='anyResource'){if(val!==true||keys.length!==1)throw fail();resource[key]=true}
   else{if(typeof val!=='string'||val.length>256||/[\u0000-\u001f\u007f]/.test(val))throw fail();resource[key]=val}
  }
  return {resource,actions:strings(p.actions)}
 }).sort((a,b)=>compare(JSON.stringify(a),JSON.stringify(b)))
}
function verifySize(value:unknown){if(Buffer.byteLength(JSON.stringify(value))>MAX_BYTES)throw fail()}
function accountRow(raw:unknown,kind:MongoPrincipal['kind'],current:MongoPrincipal[]):MongoAccountSummary{
 const r=obj(raw),p=normalizeMongoPrincipal({kind,db:r.db,name:kind==='user'?r.user:r.role})
 if(kind==='role'&&typeof r.isBuiltin!=='boolean')throw fail()
 const builtin=kind==='role'&&r.isBuiltin===true
 return {...p,builtin,protected:builtin||mongoAccountProtected(p)||current.some(v=>sameMongoPrincipal(v,p)),roles:roles(r.roles)}
}
export function nativeMongoAccountDriver(client:MongoClient,signal:AbortSignal):MongoAccountDriver{
 return {command:(database,command)=>client.db(database).command(command,{signal,timeoutMS:TIMEOUT_MS,readPreference:'primary'})}
}
export async function executeMongoAccount(operation:MongoAdminOperation,context:OperationContext,driver:MongoAccountDriver):Promise<OperationResult>{
 const database=mongoAuthDatabase(operation.database)
 if(operation.action==='mongo.changeAccount')requireWrite(context)
 const command=async(db:string,cmd:Document)=>{
  checkAborted(context.signal)
  try{
   const r=await driver.command(db,cmd)
   if(r.ok!==1||r.writeConcernError)throw Object.assign(Error('Native command failed'),{code:'UNACKNOWLEDGED'})
   return r
  }catch(e){
   checkAborted(context.signal)
   // Never return native command text, credentials, custom data or driver messages.
   const code=String((e as {codeName?:unknown;code?:unknown})?.codeName??(e as {code?:unknown})?.code??'UNKNOWN').replace(/[^a-zA-Z0-9_-]/g,'').slice(0,80)
   throw Error('MONGO_ACCOUNT: 原生用户或角色操作失败（'+code+'）。请检查数据库权限及服务端支持')
  }
 }
 const status=obj((await command('admin',{connectionStatus:1,showPrivileges:false})).authInfo)
 const current=bounded(status.authenticatedUsers,100).map(value=>{
  const r=obj(value);return normalizeMongoPrincipal({kind:'user',db:r.db,name:r.user})
 })
 const currentRoles=roles(status.authenticatedUserRoles,500)
 async function currentRoleProtected(p:MongoPrincipal){
  if(p.kind!=='role'||!currentRoles.length)return false
  const key=mongoRoleKey({role:p.name,db:p.db})
  if(currentRoles.some(r=>mongoRoleKey(r)===key))return true
  try{
   const raw=bounded((await command('admin',{rolesInfo:currentRoles,showPrivileges:false})).roles)
   if(raw.length!==currentRoles.length)return true
   const returned=new Set<string>()
   for(const row of raw){
    const r=obj(row);returned.add(mongoRoleKey(normalizeMongoRoleRef(r)))
    if(roles(r.inheritedRoles).some(x=>mongoRoleKey(x)===key))return true
   }
   return currentRoles.some(r=>!returned.has(mongoRoleKey(r)))
  }catch{return true} // cannot establish current-role safety
 }
 const exact=async(p:MongoPrincipal,expanded:boolean)=>{
  const cmd=p.kind==='user'?{usersInfo:{user:p.name,db:p.db},showCredentials:false,showCustomData:false,showPrivileges:expanded}:{rolesInfo:{role:p.name,db:p.db},showPrivileges:expanded}
  const raw=bounded((await command(p.db,cmd))[p.kind==='user'?'users':'roles'],2)
  if(!raw.length)return undefined
  if(raw.length!==1)throw fail()
  const r=obj(raw[0]),account=accountRow(r,p.kind,current)
  if(!sameMongoPrincipal(account,p))throw fail()
  return {r,account}
 }
 async function snapshot(p:MongoPrincipal):Promise<MongoAccountSnapshot>{
  const found=await exact(p,true)
  if(!found)throw Error('MONGO_ACCOUNT: 用户或角色已变化或不存在，请刷新')
  const {r,account}=found
  if(await currentRoleProtected(account))account.protected=true
  const mechanisms=account.kind==='user'?strings(r.mechanisms??[]):[]
  const inheritedRoles=roles(r.inheritedRoles)
  const directPrivileges=account.kind==='role'?privileges(r.privileges):[]
  const inheritedPrivileges=privileges(r.inheritedPrivileges)
  const state={account,mechanisms,inheritedRoles,privileges:directPrivileges,inheritedPrivileges,editable:!account.protected,passwordEditable:!account.protected&&account.kind==='user'&&mechanisms.length>0&&mechanisms.every(v=>v==='SCRAM-SHA-1'||v==='SCRAM-SHA-256')}
  verifySize(state)
  // User UUID detects drop/recreate where available. No password hashes or
  // customData enter the response or revision. Credential-only changes may
  // not change this revision, which is not a server-side CAS.
  const revision=createHash('sha256').update(JSON.stringify(state)).update(BSON.EJSON.stringify(r.userId??null,{relaxed:false})).digest('hex')
  return {...state,revision}
 }
 if(operation.action==='mongo.accountCatalog'){
  const kind=operation.kind
  if(kind!=='user'&&kind!=='role')throw fail()
  const search=operation.search??'',offset=operation.offset??0
  if(typeof search!=='string'||search.length>256||/[\u0000-\u001f\u007f]/.test(search)||!Number.isSafeInteger(offset)||offset<0||offset>1000000)throw fail()
  const escaped=search.replace(/[.*+?^$\x7b\x7d()|[\]\\]/g,'\\$&')
  const cmd=kind==='user'?{usersInfo:1,showCredentials:false,showCustomData:false,...(search?{filter:{user:{$regex:escaped,$options:'i'}}}:{})}:{rolesInfo:1,showBuiltinRoles:true,showPrivileges:false}
  // usersInfo/rolesInfo are command replies, not cursors. Bound only the
  // normalized response, never expose raw native account records.
  const raw=bounded((await command(database,cmd))[kind==='user'?'users':'roles'],5000)
  const list=raw.map(row=>accountRow(row,kind,current)).filter(row=>row.db===database&&row.name.toLowerCase().includes(search.toLowerCase())).sort((a,b)=>compare(a.name,b.name))
  const accounts=list.slice(offset,offset+100)
  verifySize(accounts)
  return {...emptyResult(''),queryReadOnly:true,mongoAccountPage:{database,kind,accounts,current,nextOffset:offset+100<list.length?offset+100:undefined}}
 }
 if(operation.action==='mongo.accountDetail'){
  const p=normalizeMongoPrincipal(operation.target)
  if(p.db!==database)throw fail()
  return {...emptyResult(''),queryReadOnly:true,mongoAccountSnapshot:await snapshot(p)}
 }
 const c=normalizeMongoAdminChange(operation.change),p=c.target
 if(p.db!==database||mongoAccountProtected(p)||current.some(u=>sameMongoPrincipal(u,p))||await currentRoleProtected(p))throw Error('MONGO_ACCOUNT: 当前身份、系统身份或外部认证身份受保护')
 let before:MongoAccountSnapshot|undefined
 if(c.mode==='createUser'||c.mode==='createRole'){
  if(await exact(p,false))throw Error('EDIT_CONFLICT: 用户或角色已存在，请刷新')
 }else{
  before=await snapshot(p)
  if(!before.editable)throw Error('MONGO_ACCOUNT: 当前身份、系统身份或外部认证身份受保护')
  if(before.revision!==c.revision)throw Error('EDIT_CONFLICT: 用户或角色权限已变化，请刷新后重试')
  if(c.mode==='password'&&!before.passwordEditable)throw Error('MONGO_ACCOUNT: 当前认证方式不支持可视化密码修改')
 }
 const selected=c.mode==='createUser'||c.mode==='createRole'?c.roles:c.mode==='grantRole'||c.mode==='revokeRole'?[c.role]:[]
 for(const role of selected){
  const ref:MongoPrincipal={kind:'role',db:role.db,name:role.role}
  const r=await exact(ref,false)
  if(!r)throw Error('MONGO_ACCOUNT: 指定角色不存在或不可见')
  const has=before?.account.roles.some(x=>mongoRoleKey(x)===mongoRoleKey(role))??false
  if(c.mode==='grantRole'&&has||c.mode==='revokeRole'&&!has)throw Error('EDIT_CONFLICT: 用户或角色权限已变化，请刷新后重试')
  if(p.kind==='role'&&c.mode!=='revokeRole'&&roles(r.r.inheritedRoles).some(x=>x.db===p.db&&x.role===p.name))throw Error('MONGO_ACCOUNT: 不允许循环角色继承')
 }
 if(c.mode==='grantPrivilege'||c.mode==='revokePrivilege'){
  const r=c.privilege.resource
  const actions=new Set((before?.privileges??[]).filter(x=>Object.keys(x.resource).length===2&&x.resource.db===r.db&&x.resource.collection===r.collection).flatMap(x=>x.actions))
  if(c.privilege.actions.some(a=>actions.has(a)!==(c.mode==='revokePrivilege')))throw Error('EDIT_CONFLICT: 用户或角色权限已变化，请刷新后重试')
 }
 checkAborted(context.signal)
 // Explicitly reviewed single command. Majority acknowledgment; no automatic
 // retry or optimistic success if acknowledgement is lost.
 await command(database,{...mongoAdminCommand(c,false),writeConcern:{w:'majority',wtimeout:5000}})
 return emptyResult('MongoDB 用户或角色操作已提交',1)
}
