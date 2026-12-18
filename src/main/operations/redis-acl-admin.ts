import {createHash} from 'node:crypto'
import {TextDecoder} from 'node:util'
import {normalizeRedisAclChange,redisAclArgv,redisAclProtected,redisAclScope,redisAclUser,type RedisAclOperation,type RedisAclScope,type RedisAclSelector,type RedisAclSnapshot} from '../../shared/redis-acl-admin'
import {checkAborted,emptyResult,requireWrite,MAX_BYTES,type OperationContext} from './common'
import type {OperationResult} from '../../shared/types'
export interface RedisAclDriver{node:string;call:(...args:string[])=>Promise<unknown>}
const fail=()=>Error('REDIS_ACL: 无法完整读取 ACL 用户或节点信息')
const decoder=new TextDecoder('utf-8',{fatal:true})
function scalar(v:unknown):string{
 const s=Buffer.isBuffer(v)?decoder.decode(v):v
 if(typeof s!=='string'||Buffer.byteLength(s)>256*1024||s.includes('\0'))throw fail()
 return s
}
function list(v:unknown,max=500):unknown[]{if(!Array.isArray(v)||v.length>max)throw fail();return v}
function map(v:unknown):Map<string,unknown>{
 const values=list(v,40)
 if(values.length%2)throw fail()
 const out=new Map<string,unknown>()
 for(let i=0;i<values.length;i+=2){const k=scalar(values[i]);if(out.has(k))throw fail();out.set(k,values[i+1])}
 return out
}
function selector(m:Map<string,unknown>):RedisAclSelector{
 return {commands:scalar(m.get('commands')),keys:scalar(m.get('keys')),channels:scalar(m.get('channels'))}
}
export async function executeRedisAcl(op:RedisAclOperation,context:OperationContext,driver:RedisAclDriver):Promise<OperationResult>{
 if(op.action==='redis.aclChange')requireWrite(context)
 const call=async(...args:string[])=>{
  checkAborted(context.signal)
  try{return await driver.call(...args)}
  catch{checkAborted(context.signal);throw Error('REDIS_ACL: 原生 ACL 命令失败，请检查 Redis 版本、权限与节点状态')}
 }
 async function scope():Promise<RedisAclScope>{
  const info=scalar(await call('INFO','server')),version=/^redis_version:(\d+)\./m.exec(info),serverId=/^run_id:([a-f0-9]{40})\r?$/m.exec(info)?.[1]
  if(!version||Number(version[1])<7||!serverId)throw Error('REDIS_ACL: ACL 管理需要 Redis 7 或更高版本')
  return redisAclScope({node:driver.node,serverId,current:scalar(await call('ACL','WHOAMI'))})
 }
 const current=await scope()
 async function detail(user:string):Promise<RedisAclSnapshot|undefined>{
  const reply=await call('ACL','GETUSER',user)
  if(reply===null)return undefined
  const m=map(reply)
  if([...m.keys()].some(k=>!['flags','passwords','commands','keys','channels','selectors'].includes(k)))throw fail()
  const hashes=list(m.get('passwords')).map(scalar)
  if(hashes.some(h=>!/^[0-9a-f]{64}$/i.test(h)))throw fail()
  const state={...current,user,flags:list(m.get('flags'),100).map(scalar),passwordCount:hashes.length,...selector(m),selectors:list(m.get('selectors')).map(v=>selector(map(v))),editable:!redisAclProtected(user,current.current)}
  if(Buffer.byteLength(JSON.stringify(state))>MAX_BYTES)throw fail()
  // Hashes are used only in main for a revision; never return hashes.
  const revision=createHash('sha256').update(JSON.stringify(state)).update(JSON.stringify(hashes)).digest('hex')
  return {...state,revision}
 }
 if(op.action==='redis.aclCatalog'){
  const q=op.search??'',offset=op.offset??0
  if(typeof q!=='string'||q.length>256||!Number.isSafeInteger(offset)||offset<0||offset>1000000)throw fail()
  const users=list(await call('ACL','USERS'),5000).map(v=>redisAclUser(scalar(v))).filter(v=>v.toLowerCase().includes(q.toLowerCase())).sort()
  return {...emptyResult(''),queryReadOnly:true,redisAclCatalog:{...current,users:users.slice(offset,offset+100),nextOffset:offset+100<users.length?offset+100:undefined}}
 }
 if(op.action==='redis.aclDetail'){
  const snapshot=await detail(redisAclUser(op.user));if(!snapshot)throw Error('REDIS_ACL: 用户已变化或不存在，请刷新')
  return {...emptyResult(''),queryReadOnly:true,redisAclSnapshot:snapshot}
 }
 const expected=redisAclScope(op.scope),c=normalizeRedisAclChange(op.change)
 if(JSON.stringify(current)!==JSON.stringify(expected))throw Error('EDIT_CONFLICT: Redis 节点或登录用户已变化，请刷新')
 if(redisAclProtected(c.user,current.current))throw Error('REDIS_ACL: default 及当前登录用户受保护')
 const before=await detail(c.user)
 if(c.mode==='create'?!!before:!before||before.revision!==c.revision)throw Error('EDIT_CONFLICT: Redis ACL 用户已变化，请刷新')
 // Root rules are edited without clearing selectors. Existing selectors
 // may confer access independently of the root rules.
 if(JSON.stringify(await scope())!==JSON.stringify(current))throw Error('EDIT_CONFLICT: Redis 节点或登录用户已变化，请刷新')
 checkAborted(context.signal)
 const reply=await call(...redisAclArgv(c,false))
 if(c.mode==='delete'?reply!==1:scalar(reply)!=='OK')throw Error('REDIS_ACL: ACL 操作结果不确定，请刷新')
 return emptyResult('Redis ACL 操作已提交',1)
}
