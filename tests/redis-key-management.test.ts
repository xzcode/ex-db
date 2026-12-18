import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {Redis} from 'ioredis'
import {RedisOperations} from '../src/main/operations/redis'
import {redisKeyFilters,matchesRedisKey,normalizeRedisTtlBatch} from '../src/shared/redis-key-management'
const read={writable:false,confirmed:false},write={writable:true,confirmed:true}

test('B6 Redis key scan replays oversized native batches and never advances past unshown matching keys',async()=>{
 const names=Array.from({length:707},(_,i)=>'key:'+i)
 const raw=[...names.map(x=>Buffer.from(x)),Buffer.from([255]),Buffer.from('key:0'),Buffer.from('nul\0key')]
 const mock={options:{host:'fixture',port:6379},scanBuffer:async()=>[Buffer.from('0'),raw],type:async(k:string)=>Number(k.slice(4))%2?'hash':'string',ttl:async(k:string)=>Number(k.slice(4))%3===0?0:-1} as unknown as Redis
 const ops=new RedisOperations(mock)
 async function traverse(keyType:'all'|'hash',expiry:'all'|'expiring'){
  let cursor:string|undefined,offset:number|undefined;const seen:string[]=[],positions=new Set<string>()
  do{
   const position=JSON.stringify([cursor,offset]);assert(!positions.has(position));positions.add(position)
   const page=await ops.execute({action:'redis.scan',cursor,offset,keyType,expiry},read)
   assert(page.rows.length<=100);assert.equal(page.redisScanNode,'fixture:6379')
   assert.match(page.message||'',/跳过 2 个非UTF-8/)
   seen.push(...page.rows.map(row=>row.key))
   cursor=page.nextCursor;offset=page.nextOffset
   assert(positions.size<20)
  }while(cursor!==undefined)
  return seen
 }
 assert.deepEqual(await traverse('all','all'),names)
 assert.deepEqual(await traverse('hash','expiring'),names.filter((_,i)=>i%2===1&&i%3===0))
 const noMatch=await ops.execute({action:'redis.scan',keyType:'stream'},read)
 assert.equal(noMatch.rows.length,0);assert.equal(noMatch.nextCursor,'0');assert.equal(noMatch.nextOffset,500)
 const final=await ops.execute({action:'redis.scan',keyType:'stream',cursor:noMatch.nextCursor,offset:noMatch.nextOffset},read)
 assert.equal(final.nextCursor,undefined)
})
test('B6 Redis filters and TTL batch validate explicit scope and retain exact keys',()=>{
 assert(matchesRedisKey('hash',0,redisKeyFilters('hash','expiring')))
 assert(!matchesRedisKey('none',-2,redisKeyFilters('all','all')))
 assert(!matchesRedisKey('string',-1,redisKeyFilters('all','expiring')))
 assert.throws(()=>redisKeyFilters('bogus','all'),/REDIS_KEY_MANAGEMENT/)
 assert.throws(()=>normalizeRedisTtlBatch(['key'],0,'all'),/REDIS_KEY_MANAGEMENT/)
 assert.throws(()=>normalizeRedisTtlBatch(['key'],60,'other'),/REDIS_KEY_MANAGEMENT/)
 assert.throws(()=>normalizeRedisTtlBatch(['a\0b'],60,'all'),/REDIS_KEY_MANAGEMENT/)
 assert.throws(()=>normalizeRedisTtlBatch(Array(101).fill('a'),60,'all'),/REDIS_KEY_MANAGEMENT/)
 assert.deepEqual(normalizeRedisTtlBatch(['a *','a *','b'],60,'persistent'),{keys:['a *','b'],ttl:60,policy:'persistent'})
})
test('B6 Redis TTL batch reports missing/unchanged/uncertain/unattempted independently',async()=>{
 const called:string[]=[]
 const client={eval:async(_script:string,n:number,key:string)=>{assert.equal(n,1);called.push(key);if(key==='bad')throw Error('network');return key==='missing'?2:key==='keep'?0:1}} as unknown as Redis
 const ops=new RedisOperations(client),operation={action:'redis.ttlBatch' as const,keys:['a','keep','missing','bad','next'],ttl:60,policy:'all' as const,confirmed:true}
 await assert.rejects(ops.execute(operation,read),/WRITE_CONFIRMATION_REQUIRED/)
 assert.deepEqual(called,[])
 const data=await ops.execute(operation,write)
 assert.deepEqual(called,['a','keep','missing','bad'])
 assert.deepEqual(data.redisTtlBatch,{rows:[{key:'a',outcome:'changed'},{key:'keep',outcome:'unchanged'},{key:'missing',outcome:'missing'},{key:'bad',outcome:'uncertain'},{key:'next',outcome:'not-run'}],changed:1,unchanged:1,missing:1,uncertain:1,notRun:1})
 assert.equal(data.affectedRows,1)
 assert.match(data.message||'',/未全部完成/)
})
test('B6 isolated Redis native SCAN and per-key conditional TTL updates preserve values and unselected keys',{skip:process.env.DB_EX_INTEGRATION!=='1',timeout:60000},async()=>{
 const uri=process.env.REDIS_URL||'redis://127.0.0.1:6379'
 assert(/^redis:\/\/127\.0\.0\.1:\d+(?:\/\d+)?$/.test(uri),'loopback fixture only')
 const client=new Redis(uri,{lazyConnect:true,enableOfflineQueue:false,maxRetriesPerRequest:0,retryStrategy:null,commandTimeout:5000})
 client.on('error',()=>{})
 const prefix='dbex:b6:'+randomUUID()+':',names=Array.from({length:230},(_,i)=>prefix+'item:'+i)
 const ops=new RedisOperations(client)
 const traverse=async(expiry:'all'|'persistent'|'expiring',keyType:'all'|'hash'|'string')=>{
  let cursor:string|undefined,offset:number|undefined
  const seen=new Set<string>(),positions=new Set<string>()
  do{
   const position=JSON.stringify([cursor,offset]);assert(!positions.has(position));positions.add(position)
   const page=await ops.execute({action:'redis.scan',cursor,offset,pattern:prefix+'*',keyType,expiry},read)
   assert(page.rows.length<=100);page.rows.forEach(r=>seen.add(r.key))
   cursor=page.nextCursor;offset=page.nextOffset
  }while(cursor!==undefined)
  return seen
 }
 await client.connect()
 try{
  const pipeline=client.pipeline()
  names.forEach((name,i)=>{if(i%2)pipeline.hset(name,'v','fixture');else pipeline.set(name,'fixture');if(i%3===0)pipeline.expire(name,3600)})
  const replies=await pipeline.exec();assert(replies?.every(r=>!r[0]))
  assert.deepEqual(await traverse('all','all'),new Set(names))
  assert.deepEqual(await traverse('expiring','hash'),new Set(names.filter((_,i)=>i%2===1&&i%3===0)))
  assert.deepEqual(await traverse('persistent','string'),new Set(names.filter((_,i)=>i%2===0&&i%3!==0)))
  const missing=prefix+'missing',op={action:'redis.ttlBatch' as const,keys:[names[0]!,names[1]!,missing,names[1]!],ttl:120,policy:'persistent' as const,confirmed:true}
  await assert.rejects(ops.execute(op,read),/WRITE_CONFIRMATION_REQUIRED/)
  const batch=(await ops.execute(op,write)).redisTtlBatch!
  assert.deepEqual(batch.rows.map(r=>r.outcome),['unchanged','changed','missing'])
  assert(await client.ttl(names[0]!)>3000)
  assert(await client.ttl(names[1]!)>0&&await client.ttl(names[1]!)<=120)
  const persist=(await ops.execute({...op,keys:[names[1]!,names[2]!],ttl:-1,policy:'expiring'},write)).redisTtlBatch!
  assert.deepEqual(persist.rows.map(r=>r.outcome),['changed','unchanged'])
  assert.equal(await client.ttl(names[1]!),-1);assert.equal(await client.hget(names[1]!,'v'),'fixture')
  assert.equal(await client.get(names[2]!),'fixture');assert(await client.ttl(names[3]!)>3000)
  assert.equal(await client.exists(missing),0)
 }finally{await client.unlink(...names).catch(()=>{});client.disconnect()}
})
