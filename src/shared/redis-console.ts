import {redisCommandNames,validateRedisCommand,redisCommandWrites} from './redis-command-policy'
import {redisEncode} from './redis-binary'
export type RedisConsoleMode='native'|'json'
const invalid=()=>Error('REDIS_CONSOLE: 命令格式无效，请检查引号或参数')
export function redisConsoleMode(text:string):RedisConsoleMode{return text.trimStart().startsWith('[')?'json':'native'}
/** A single argv command, never shell, JavaScript, or multi-command execution.
 * Quoted text supports JSON-style escapes (plus escaped single quotes). */
export function parseRedisConsole(text:string,mode:RedisConsoleMode=redisConsoleMode(text)):string[]{
 if(typeof text!=='string'||text.length>1024*1024)throw invalid()
 let args:unknown
 if(mode==='json'){
  try{args=JSON.parse(text)}catch{throw invalid()}
 }else{
  if(/[\r\n\u0000]/.test(text))throw invalid()
  const tokens:string[]=[]
  let current='',quote='',started=false
  const escapes:Record<string,string>={n:'\n',r:'\r',t:'\t',b:'\b',f:'\f','\\':'\\','"':'"',"'":"'",'/':'/'}
  const flush=()=>{if(started){tokens.push(current);current='';started=false}}
  for(let i=0;i<text.length;i++){
   const c=text[i]!
   if(c==='\\'){
    const next=text[++i]
    if(next==='u'){
     const hex=text.slice(i+1,i+5)
     if(!/^[0-9a-fA-F]{4}$/.test(hex))throw invalid()
     current+=String.fromCharCode(parseInt(hex,16));i+=4
    }else{
     if(next===undefined||!Object.hasOwn(escapes,next))throw invalid()
     current+=escapes[next]
    }
    started=true;continue
   }
   if(quote){if(c===quote)quote='';else current+=c;continue}
   if(c==='"'||c==="'"){quote=c;started=true;continue}
   if(c===' '||c==='\t'){flush();continue}
   if(c===';'||c.charCodeAt(0)<32)throw invalid()
   current+=c;started=true
  }
  if(quote)throw invalid()
  flush();args=tokens
 }
 return validateRedisCommand(args)
}
export function formatRedisConsoleArgs(args:readonly string[],mode:RedisConsoleMode):string{
 return mode==='json'?JSON.stringify(args,null,2):args.map(value=>/^[A-Za-z0-9_:@.*+\/=-]+$/.test(value)?value:JSON.stringify(value)).join(' ')
}
export const redisConsoleSignatures:Record<string,string>={
 PING:'PING [message]',GET:'GET key',GETRANGE:'GETRANGE key start end',SET:'SET key value',APPEND:'APPEND key value',SETRANGE:'SETRANGE key offset value',INCRBY:'INCRBY key increment',DECRBY:'DECRBY key decrement',EXISTS:'EXISTS key [key ...]',DEL:'DEL key [key ...]',UNLINK:'UNLINK key [key ...]',EXPIRE:'EXPIRE key seconds',PERSIST:'PERSIST key',SCAN:'SCAN cursor [MATCH pattern] [COUNT count]',HSCAN:'HSCAN key cursor [MATCH pattern] [COUNT count]',SSCAN:'SSCAN key cursor [MATCH pattern] [COUNT count]',ZSCAN:'ZSCAN key cursor [MATCH pattern] [COUNT count]',HGET:'HGET key field',HSTRLEN:'HSTRLEN key field',HEXISTS:'HEXISTS key field',HSET:'HSET key field value [field value ...]',HDEL:'HDEL key field [field ...]',HINCRBY:'HINCRBY key field increment',LRANGE:'LRANGE key start stop',LPUSH:'LPUSH key value [value ...]',RPUSH:'RPUSH key value [value ...]',LSET:'LSET key index value',LREM:'LREM key count value',LTRIM:'LTRIM key start stop',LPOP:'LPOP key [count]',RPOP:'RPOP key [count]',SISMEMBER:'SISMEMBER key member',SADD:'SADD key member [member ...]',SREM:'SREM key member [member ...]',ZSCORE:'ZSCORE key member',ZRANGE:'ZRANGE key start stop [WITHSCORES]',ZADD:'ZADD key score member [score member ...]',ZREM:'ZREM key member [member ...]',ZINCRBY:'ZINCRBY key increment member',XRANGE:'XRANGE key start end [COUNT count]',XADD:'XADD key id field value [field value ...]',XDEL:'XDEL key id [id ...]',XTRIM:'XTRIM key MAXLEN count'
}
export function redisConsoleSignature(name:string){return redisCommandNames.includes(name)?redisConsoleSignatures[name]||name+' key':''}
export function redisConsoleSuggestions(prefix:string){
 const first=/^\s*([A-Za-z]*)$/.exec(prefix)
 if(first)return redisCommandNames.filter(name=>name.startsWith(first[1]!.toUpperCase()))
 // Avoid completion in quoted arguments. Native command signatures remain
 // visible even when the current argument is not a keyword.
 if(/["'\\]/.test(prefix))return []
 const parts=prefix.trimStart().split(/[ \t]+/),command=parts[0]?.toUpperCase()||''
 const choices=['SCAN','HSCAN','SSCAN','ZSCAN'].includes(command)?['MATCH','COUNT']:command==='ZRANGE'?['WITHSCORES']:command==='XRANGE'?['COUNT']:command==='XTRIM'?['MAXLEN']:[]
 const minimum=command==='SCAN'?3:command==='XTRIM'?3:command==='ZRANGE'||command==='XRANGE'?5:4
 if(parts.length<minimum)return []
 return choices.filter(choice=>choice.startsWith((parts.at(-1)||'').toUpperCase())&&!parts.slice(1,-1).some(p=>p.toUpperCase()===choice))
}
export function redisConsoleRisk(args:readonly string[]){
 const name=args[0]?.toUpperCase()||''
 return {write:redisCommandWrites([...args]),destructive:['DEL','UNLINK','LPOP','RPOP','LREM','LTRIM','HDEL','SREM','ZREM','XDEL','XTRIM','SET'].includes(name),clearsTtl:name==='SET'}
}
export type RedisConsoleValue={kind:'text'|'binary'|'integer'|'unavailable';value:string;bytes?:number}|{kind:'null'}|{kind:'array';items:RedisConsoleValue[]}
export interface RedisConsoleReply{value:RedisConsoleValue;truncated:boolean;node?:string}
export function redisConsoleReply(value:unknown,alreadyTruncated=false):RedisConsoleReply{
 let truncated=alreadyTruncated,nodes=0,budget=512*1024
 function visit(v:unknown,depth=0):RedisConsoleValue{
  if(++nodes>500||depth>16||budget<64){truncated=true;return {kind:'unavailable',value:'preview limit'}}
  budget-=32
  if(v===null)return {kind:'null'}
  if(typeof v==='number'){
   if(!Number.isSafeInteger(v)){truncated=true;return {kind:'unavailable',value:'integer precision unavailable'}}
   return {kind:'integer',value:String(v)}
  }
  if(typeof v==='string'||v instanceof Uint8Array){
   const original=typeof v==='string'?new TextEncoder().encode(v):v
   const bytes=original.subarray(0,Math.min(64*1024,Math.max(0,Math.floor(budget/8))))
   if(bytes.length<original.length)truncated=true
   budget-=bytes.length*8
   try{return {kind:'text',value:new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes),bytes:original.length}}
   catch{return {kind:'binary',value:redisEncode(bytes,'base64'),bytes:original.length}}
  }
  if(Array.isArray(v)){
   const items:RedisConsoleValue[]=[]
   for(const item of v){if(nodes>=500||budget<64){truncated=true;break}items.push(visit(item,depth+1))}
   return {kind:'array',items}
  }
  truncated=true;return {kind:'unavailable',value:'unsupported reply'}
 }
 return {value:visit(value),truncated}
}
export function redisConsoleText(value:RedisConsoleValue,depth=0):string{
 if(value.kind==='null')return '(nil)'
 if(value.kind==='integer')return '(integer) '+value.value
 if(value.kind==='binary')return '(base64) '+value.value
 if(value.kind==='text')return JSON.stringify(value.value)
 if(value.kind==='unavailable')return '['+value.value+']'
 if(value.kind!=='array')return '[unsupported reply]'
 if(!value.items.length)return '(empty array)'
 return value.items.map((item,i)=>'  '.repeat(depth)+(i+1)+') '+(item.kind==='array'?'\n':'')+redisConsoleText(item,item.kind==='array'?depth+1:depth)).join('\n')
}
