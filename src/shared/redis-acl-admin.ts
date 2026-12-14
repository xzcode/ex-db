export interface RedisAclScope{node:string;serverId:string;current:string}
export interface RedisAclCatalog extends RedisAclScope{users:string[];nextOffset?:number}
export interface RedisAclSelector{commands:string;keys:string;channels:string}
export interface RedisAclSnapshot extends RedisAclScope{user:string;flags:string[];passwordCount:number;commands:string;keys:string;channels:string;selectors:RedisAclSelector[];editable:boolean;revision:string}
export const redisAclCommands=['ping','get','mget','set','mset','del','exists','expire','ttl','hget','hset','hdel','hgetall','lrange','lpush','rpush','sadd','srem','smembers','zadd','zrange','zrem','xadd','xrange','publish','subscribe','psubscribe','unsubscribe','punsubscribe'] as const
export type RedisAclCommand=typeof redisAclCommands[number]
export type RedisAclChange=
 | {mode:'create';user:string;password:string;enabled:boolean}
 | {mode:'password';user:string;revision:string;password:string}
 | {mode:'enable';user:string;revision:string}
 | {mode:'disable';user:string;revision:string}
 | {mode:'delete';user:string;revision:string;typedIdentity:string}
 | {mode:'allow';user:string;revision:string;commands:RedisAclCommand[]}
 | {mode:'deny';user:string;revision:string;commands:RedisAclCommand[]}
 | {mode:'addKey';user:string;revision:string;pattern:string}
 | {mode:'addChannel';user:string;revision:string;pattern:string}
 | {mode:'clearKeys';user:string;revision:string}
 | {mode:'clearChannels';user:string;revision:string}
export type RedisAclOperation=
 | {action:'redis.aclCatalog';node?:string;search?:string;offset?:number}
 | {action:'redis.aclDetail';node?:string;user:string}
 | {action:'redis.aclChange';scope:RedisAclScope;change:RedisAclChange;confirmed?:boolean}
export const redisAclActions=['redis.aclCatalog','redis.aclDetail','redis.aclChange'] as const
const invalid=()=>Error('REDIS_ACL: 用户或权限参数无效')
function record(v:unknown):Record<string,unknown>{if(!v||typeof v!=='object'||Array.isArray(v))throw invalid();return v as Record<string,unknown>}
const text=(v:unknown,max:number)=>{if(typeof v!=='string'||!v||new TextEncoder().encode(v).length>max||/[\u0000-\u001f\u007f]/.test(v))throw invalid();return v}
export function redisAclUser(v:unknown){const user=text(v,256);if(/\s/.test(user))throw invalid();return user}
export function redisAclScope(v:unknown):RedisAclScope{
 const s=record(v),serverId=text(s.serverId,40)
 if(!/^[a-f0-9]{40}$/.test(serverId))throw invalid()
 return {node:text(s.node,512),serverId,current:redisAclUser(s.current)}
}
export const redisAclProtected=(user:string,current:string)=>user==='default'||user===current
export function normalizeRedisAclChange(v:unknown):RedisAclChange{
 const c=record(v),user=redisAclUser(c.user),mode=c.mode
 if(redisAclProtected(user,''))throw Error('REDIS_ACL: default 及当前登录用户受保护')
 if(mode==='create'){if(typeof c.enabled!=='boolean')throw invalid();return {mode,user,password:text(c.password,512),enabled:c.enabled}}
 if(typeof c.revision!=='string'||!/^[a-f0-9]{64}$/.test(c.revision))throw invalid()
 const revision=c.revision
 if(mode==='password')return {mode,user,revision,password:text(c.password,512)}
 if(mode==='delete'){if(c.typedIdentity!==user)throw Error('REDIS_ACL: 请准确输入用户名称以确认删除');return {mode,user,revision,typedIdentity:user}}
 if(mode==='allow'||mode==='deny'){
  if(!Array.isArray(c.commands)||!c.commands.length||c.commands.length>redisAclCommands.length||new Set(c.commands).size!==c.commands.length||c.commands.some(v=>!redisAclCommands.includes(v as RedisAclCommand)))throw invalid()
  const commands=[...c.commands].sort() as RedisAclCommand[]
  return mode==='allow'?{mode,user,revision,commands}:{mode,user,revision,commands}
 }
 if(mode==='addKey'||mode==='addChannel'){
  const pattern=text(c.pattern,512)
  // A single literal argv rule, no selector or whitespace grammar.
  if(/\s/.test(pattern)||pattern==='*')throw invalid()
  return mode==='addKey'?{mode,user,revision,pattern}:{mode,user,revision,pattern}
 }
 if(mode==='enable')return {mode,user,revision}
 if(mode==='disable')return {mode,user,revision}
 if(mode==='clearKeys')return {mode,user,revision}
 if(mode==='clearChannels')return {mode,user,revision}
 throw invalid()
}
export function redisAclArgv(input:unknown,redact=true):string[]{
 const c=normalizeRedisAclChange(input)
 if(c.mode==='delete')return ['ACL','DELUSER',c.user]
 const argv=['ACL','SETUSER',c.user]
 switch(c.mode){
  case 'create':return [...argv,c.enabled?'on':'off','-@all','resetkeys','resetchannels','>'+ (redact?'[REDACTED]':c.password)]
  case 'password':return [...argv,'resetpass','>'+(redact?'[REDACTED]':c.password)]
  case 'enable':return [...argv,'on']
  case 'disable':return [...argv,'off']
  case 'allow':return [...argv,...c.commands.map(v=>'+'+v)]
  case 'deny':return [...argv,...c.commands.map(v=>'-'+v)]
  case 'addKey':return [...argv,'~'+c.pattern]
  case 'addChannel':return [...argv,'&'+c.pattern]
  case 'clearKeys':return [...argv,'resetkeys']
  case 'clearChannels':return [...argv,'resetchannels']
 }
}
export function redisAclPreview(scope:unknown,change:unknown){return JSON.stringify({node:redisAclScope(scope).node,argv:redisAclArgv(change)},null,2)}
