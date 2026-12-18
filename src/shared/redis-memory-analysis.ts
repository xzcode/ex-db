export interface RedisMemoryRow{key:string;type:string;ttl:number;bytes:number|null}
export type RedisMemoryStatus='running'|'complete'|'limit'|'budget'|'stopped'|'failed'
export const redisMemorySampleLimits=[100,500,1000,5000] as const
export const REDIS_MEMORY_SAMPLES=5
export const REDIS_MEMORY_MAX_PAGES=250
export const REDIS_MEMORY_MAX_MS=120000
export function redisMemoryBytes(value:unknown):number|null{
 if(typeof value!=='number'&&typeof value!=='string')return null
 if(typeof value==='string'&&!/^\d+$/.test(value))return null
 const n=Number(value)
 return Number.isSafeInteger(n)&&n>=0?n:null
}
export function readRedisMemoryRows(rows:Record<string,unknown>[]):RedisMemoryRow[]{
 return rows.map(row=>{
  const ttl=Number(row.ttl)
  if(typeof row.key!=='string'||typeof row.type!=='string'||(typeof row.ttl!=='number'&&typeof row.ttl!=='string')||String(row.ttl).trim()===''||!Number.isSafeInteger(ttl)||ttl< -1)throw Error('REDIS_MEMORY: 内存分析响应无效')
  return {key:row.key,type:row.type,ttl,bytes:redisMemoryBytes(row.memoryBytes)}
 })
}
export function redisMemoryExpiry(ttl:number){
 return ttl===-1?'persistent':ttl<3600?'underHour':ttl<86400?'underDay':'longer'
}
export function summarizeRedisMemory(rows:readonly RedisMemoryRow[]){
 const seen=new Set<string>(),types=new Map<string,{count:number;known:number;bytes:bigint}>()
 const expiry={persistent:0,underHour:0,underDay:0,longer:0}
 const ranked:RedisMemoryRow[]=[]
 let bytes=0n,known=0
 for(const row of rows){
  if(seen.has(row.key))continue
  seen.add(row.key)
  const type=types.get(row.type)||{count:0,known:0,bytes:0n}
  type.count++
  expiry[redisMemoryExpiry(row.ttl)]++
  if(row.bytes!==null){known++;type.known++;type.bytes+=BigInt(row.bytes);bytes+=BigInt(row.bytes);ranked.push(row)}
  types.set(row.type,type)
 }
 ranked.sort((a,b)=>b.bytes!-a.bytes!||a.key.localeCompare(b.key))
 return {sampled:seen.size,known,unknown:seen.size-known,estimatedBytes:String(bytes),types:[...types.entries()].map(([type,data])=>({type,count:data.count,known:data.known,estimatedBytes:String(data.bytes)})).sort((a,b)=>b.count-a.count||a.type.localeCompare(b.type)),expiry,topKeys:ranked.slice(0,100)}
}
export function formatRedisMemoryBytes(value:string|number){
 const n=Number(value)
 if(!Number.isFinite(n)||n<0)return '—'
 let scaled=n,i=0
 const units=['B','KiB','MiB','GiB','TiB','PiB']
 while(scaled>=1024&&i<units.length-1){scaled/=1024;i++}
 return (i?scaled.toFixed(2):String(scaled))+' '+units[i]
}
