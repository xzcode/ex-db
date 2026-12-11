import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {Redis} from 'ioredis'
import {RedisOperations} from '../src/main/operations/redis'
import {readRedisMemoryRows,redisMemoryBytes,summarizeRedisMemory,formatRedisMemoryBytes} from '../src/shared/redis-memory-analysis'
const read={writable:false,confirmed:false}
test('B6 Redis memory analysis de-duplicates, preserves unknowns and ranks by native bytes',()=>{
 const rows=readRedisMemoryRows([{key:'a',type:'string',ttl:'-1',memoryBytes:'4096'},{key:'b',type:'hash',ttl:'0',memoryBytes:'512'},{key:'a',type:'string',ttl:'-1',memoryBytes:'123'},{key:'c',type:'list',ttl:'86400',memoryBytes:''},{key:'d',type:'set',ttl:'3600',memoryBytes:'100'}])
 const report=summarizeRedisMemory(rows)
 assert.equal(report.sampled,4);assert.equal(report.known,3);assert.equal(report.unknown,1);assert.equal(report.estimatedBytes,'4708')
 assert.deepEqual(report.expiry,{persistent:1,underHour:1,underDay:1,longer:1})
 assert.deepEqual(report.topKeys.map(x=>x.key),['a','b','d'])
 assert.deepEqual(report.types.find(x=>x.type==='list'),{type:'list',count:1,known:0,estimatedBytes:'0'})
 for(const invalid of [null,'',NaN,'-1','1.5','9007199254740993'])assert.equal(redisMemoryBytes(invalid),null)
 assert.equal(formatRedisMemoryBytes(4096),'4.00 KiB')
 assert.throws(()=>readRedisMemoryRows([{key:'k',type:'string',ttl:'',memoryBytes:'4'}]),/REDIS_MEMORY/)
})
test('B6 memory analysis scans bounded filtered pages, samples only matches and marks unavailable memory',async()=>{
 const keys=Array.from({length:121},(_,i)=>'key:'+i)
 const sampled:string[]=[]
 const mock={options:{host:'fixture',port:6379},scanBuffer:async()=>[Buffer.from('0'),[...keys.map(k=>Buffer.from(k)),Buffer.from([255])]],type:async(k:string)=>Number(k.slice(4))%2?'hash':'string',ttl:async()=>-1,call:async(...args:string[])=>{assert.equal(args[0],'MEMORY');assert.equal(args[1],'USAGE');assert.deepEqual(args.slice(3),['SAMPLES','5']);sampled.push(args[2]);if(args[2]==='key:3')throw Error('NOPERM denied');return args[2]==='key:5'?null:256}} as unknown as Redis
 const ops=new RedisOperations(mock)
 let cursor:string|undefined,offset:number|undefined
 const rows=[]
 do{
  const page=await ops.execute({action:'redis.memoryScan',cursor,offset,keyType:'hash',expiry:'persistent',limit:10},read)
  assert(page.rows.length<=10);assert.equal(page.redisMemorySkippedUnsupported,true);assert.equal(page.redisScanNode,'fixture:6379')
  rows.push(...readRedisMemoryRows(page.rows));cursor=page.nextCursor;offset=page.nextOffset
 }while(cursor!==undefined)
 assert.equal(rows.length,60);assert.equal(new Set(sampled).size,60);assert.equal(summarizeRedisMemory(rows).unknown,2)
 await assert.rejects(ops.execute({action:'redis.memoryScan',limit:101},read))
})
test('B6 isolated Redis native memory usage matches server estimates without reading full values',{skip:process.env.DB_EX_INTEGRATION!=='1',timeout:60000},async()=>{
 const uri=process.env.REDIS_URL||'redis://127.0.0.1:6379'
 assert(/^redis:\/\/127\.0\.0\.1:\d+(?:\/\d+)?$/.test(uri))
 const client=new Redis(uri,{lazyConnect:true,enableOfflineQueue:false,maxRetriesPerRequest:0,retryStrategy:null,commandTimeout:5000})
 client.on('error',()=>{})
 const p='dbex:b6:mem:'+randomUUID()+':',names=['small','large','hash','list','set','zset','stream'].map(x=>p+x)
 await client.connect()
 try{
  await client.set(names[0]!,'tiny')
  await client.set(names[1]!,'x'.repeat(256*1024),'EX',600)
  await client.hset(names[2]!,'a','b');await client.rpush(names[3]!,'x','y');await client.sadd(names[4]!,'x');await client.zadd(names[5]!,1,'x');await client.xadd(names[6]!,'*','v','x')
  const ops=new RedisOperations(client),rows=[]
  let cursor:string|undefined,offset:number|undefined
  do{
   const page=await ops.execute({action:'redis.memoryScan',cursor,offset,pattern:p+'*',limit:3},read)
   rows.push(...readRedisMemoryRows(page.rows));cursor=page.nextCursor;offset=page.nextOffset
  }while(cursor!==undefined)
  const report=summarizeRedisMemory(rows)
  assert.equal(report.sampled,7);assert.equal(report.known,7);assert.equal(report.topKeys[0]?.key,names[1]);assert.equal(report.expiry.underHour,1)
  for(const row of rows)assert.equal(row.bytes,await client.call('MEMORY','USAGE',row.key,'SAMPLES','5'))
  assert.equal(await client.strlen(names[1]!),256*1024);assert((await client.ttl(names[1]!))>0)
  assert.equal(await client.exists(...names),7)
 }finally{await client.unlink(...names).catch(()=>{});client.disconnect()}
})
