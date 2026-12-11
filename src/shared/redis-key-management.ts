export const redisKeyTypes=['all','string','hash','list','set','zset','stream'] as const
export type RedisKeyTypeFilter=typeof redisKeyTypes[number]
export const redisExpiryFilters=['all','persistent','expiring'] as const
export type RedisExpiryFilter=typeof redisExpiryFilters[number]
export const redisTtlPolicies=['all','persistent','expiring'] as const
export type RedisTtlPolicy=typeof redisTtlPolicies[number]
export type RedisTtlOutcome='changed'|'unchanged'|'missing'|'uncertain'|'not-run'
export interface RedisTtlBatchResult{rows:{key:string;outcome:RedisTtlOutcome}[];changed:number;unchanged:number;missing:number;uncertain:number;notRun:number}
const invalid=()=>Error('REDIS_KEY_MANAGEMENT: 参数无效')
export function redisKeyFilters(type:unknown,expiry:unknown):{keyType:RedisKeyTypeFilter;expiry:RedisExpiryFilter}{
 const keyType=type===undefined?'all':type,expires=expiry===undefined?'all':expiry
 if(!redisKeyTypes.includes(keyType as RedisKeyTypeFilter)||!redisExpiryFilters.includes(expires as RedisExpiryFilter))throw invalid()
 return {keyType:keyType as RedisKeyTypeFilter,expiry:expires as RedisExpiryFilter}
}
export function matchesRedisKey(type:string,ttl:number,filters:ReturnType<typeof redisKeyFilters>){
 return type!=='none'&&ttl>=-1&&(filters.keyType==='all'||filters.keyType===type)&&(filters.expiry==='all'||(filters.expiry==='persistent'?ttl===-1:ttl>=0))
}
export function normalizeRedisTtlBatch(keys:unknown,ttl:unknown,policy:unknown):{keys:string[];ttl:number;policy:RedisTtlPolicy}{
 if(!Array.isArray(keys)||!keys.length||keys.length>100||keys.some(k=>typeof k!=='string'||new TextEncoder().encode(k).length>4096||k.includes('\0'))||typeof ttl!=='number'||!Number.isSafeInteger(ttl)||ttl< -1||ttl===0||ttl>2147483647||!redisTtlPolicies.includes(policy as RedisTtlPolicy))throw invalid()
 return {keys:[...new Set(keys as string[])],ttl,policy:policy as RedisTtlPolicy}
}
export function summarizeRedisTtlBatch(rows:RedisTtlBatchResult['rows']):RedisTtlBatchResult{
 return {rows,changed:rows.filter(r=>r.outcome==='changed').length,unchanged:rows.filter(r=>r.outcome==='unchanged').length,missing:rows.filter(r=>r.outcome==='missing').length,uncertain:rows.filter(r=>r.outcome==='uncertain').length,notRun:rows.filter(r=>r.outcome==='not-run').length}
}
