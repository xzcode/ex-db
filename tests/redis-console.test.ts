import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {Redis} from 'ioredis'
import {RedisOperations} from '../src/main/operations/redis'
import {parseRedisConsole,formatRedisConsoleArgs,redisConsoleReply,redisConsoleText,redisConsoleSuggestions,redisConsoleRisk,redisConsoleSignature} from '../src/shared/redis-console'
import {redisCommandNames} from '../src/shared/redis-command-policy'
import {adapterOperationWrites} from '../src/main/connections/adapters'
const read={writable:false,confirmed:false},write={writable:true,confirmed:true}
test('B6 native command parsing preserves quoted values and exact JSON argv without executing scripts',()=>{
 const args=parseRedisConsole('set "key space" "hello\\n世界\\t\\"test\\""')
 assert.deepEqual(args,['SET','key space','hello\n世界\t"test"'])
 for(const mode of ['native','json'] as const)assert.deepEqual(parseRedisConsole(formatRedisConsoleArgs(args,mode),mode),args)
 assert.deepEqual(parseRedisConsole("SET k ''"),['SET','k',''])
 assert.deepEqual(parseRedisConsole('SCAN 0 MATCH "a b:*"'),['SCAN','0','MATCH','a b:*','COUNT','100'])
 for(const text of ['PING\nDEL k','PING;DEL k','SET k "unclosed','SET k "\\xFF"','SET k "\\uD800"','SCAN','FLUSHALL','HGETALL k','EVAL "return 1" 0'])assert.throws(()=>parseRedisConsole(text))
 assert.deepEqual(parseRedisConsole('["PING"]'),['PING'])
 assert.throws(()=>parseRedisConsole('["SET","k",1]'))
})
test('B6 completion is aligned with the main policy and identifies write risks',()=>{
 for(const name of ['HGET','HSTRLEN','HEXISTS','ZSCORE','SISMEMBER'])assert(redisCommandNames.includes(name))
 for(const name of ['HGETALL','MGET','INFO','KEYS','FLUSHALL'])assert(!redisCommandNames.includes(name))
 assert.deepEqual(redisConsoleSuggestions('hg'),['HGET'])
 assert(redisConsoleSuggestions('SCAN 0 ').includes('MATCH'))
 assert(redisConsoleSignature('HGET').includes('field'))
 assert.equal(redisConsoleRisk(['GET','k']).write,false)
 assert.deepEqual(redisConsoleRisk(['SET','k','v']),{write:true,destructive:true,clearsTtl:true})
 assert.equal(adapterOperationWrites('redis',{action:'redis.command',args:['HGET','k','f'],nativeReply:true},false),false)
 assert.equal(adapterOperationWrites('redis',{action:'redis.command',args:['SET','k','v'],nativeReply:true},true),true)
})
test('B6 result previews preserve binary bytes, integer/nil and nested array structure',()=>{
 const reply=redisConsoleReply([Buffer.from(''),null,1,[Buffer.from([255,0]),Buffer.from('\ufeffhello')]])
 assert.deepEqual(reply.value,{kind:'array',items:[{kind:'text',value:'',bytes:0},{kind:'null'},{kind:'integer',value:'1'},{kind:'array',items:[{kind:'binary',value:'/wA=',bytes:2},{kind:'text',value:'\ufeffhello',bytes:8}]}]})
 assert.match(redisConsoleText(reply.value),/\(nil\)/)
 assert.match(redisConsoleText(reply.value),/base64/)
 assert.equal(redisConsoleReply(Number.MAX_SAFE_INTEGER+1).truncated,true)
 assert.equal(redisConsoleReply(Buffer.alloc(200000)).truncated,true)
 assert.equal(redisConsoleReply(Array(1000).fill(null)).truncated,true)
})
test('B6 native command console real Redis reply types, write gating and quoted values',{skip:process.env.DB_EX_INTEGRATION!=='1',timeout:60000},async()=>{
 const uri=process.env.REDIS_URL||'redis://127.0.0.1:6379'
 assert(/^redis:\/\/127\.0\.0\.1:\d+(?:\/\d+)?$/.test(uri))
 const client=new Redis(uri,{lazyConnect:true,enableOfflineQueue:false,maxRetriesPerRequest:0,retryStrategy:null,commandTimeout:5000})
 client.on('error',()=>{})
 const p='dbex:b6:console:'+randomUUID()+':',key=p+'quoted key',hash=p+'hash',list=p+'list',zset=p+'zset',binary=p+'binary',large=p+'large'
 const ops=new RedisOperations(client)
 const run=(args:string[],w=false)=>ops.execute({action:'redis.command',args,nativeReply:true,confirmed:w},w?write:read)
 await client.connect()
 try{
  await assert.rejects(run(['SET',key,'value']),/WRITE_CONFIRMATION_REQUIRED/)
  assert.equal((await run(['GET',key])).redisConsoleReply?.value.kind,'null')
  const set=parseRedisConsole(formatRedisConsoleArgs(['SET',key,'one\n two'],'native'))
  assert.equal((await run(set,true)).redisConsoleReply?.value.kind,'text')
  assert.deepEqual((await run(['GET',key])).redisConsoleReply?.value,{kind:'text',value:'one\n two',bytes:8})
  await client.hset(hash,'f',Buffer.from([255,0,128]))
  assert.deepEqual((await run(['HGET',hash,'f'])).redisConsoleReply?.value,{kind:'binary',value:'/wCA',bytes:3})
  assert.deepEqual((await run(['HEXISTS',hash,'f'])).redisConsoleReply?.value,{kind:'integer',value:'1'})
  await client.rpush(list,'a','b')
  assert.deepEqual((await run(['LRANGE',list,'0','1'])).redisConsoleReply?.value,{kind:'array',items:[{kind:'text',value:'a',bytes:1},{kind:'text',value:'b',bytes:1}]})
  await client.zadd(zset,1.25,'a')
  assert.equal((await run(['ZSCORE',zset,'a'])).redisConsoleReply?.value.kind,'text')
  await client.set(binary,Buffer.from([255,0]))
  assert.deepEqual((await run(['GET',binary])).redisConsoleReply?.value,{kind:'binary',value:'/wA=',bytes:2})
  await client.set(large,'x'.repeat(100000))
  assert.equal((await run(['GET',large])).redisConsoleReply?.truncated,true)
  const scan=await run(['SCAN','0','MATCH',p+'*','COUNT','10'])
  assert.equal(scan.redisConsoleReply?.value.kind,'array')
  assert(scan.redisConsoleReply?.node?.startsWith('127.0.0.1:'))
  assert.equal((await run(['EXISTS',key,hash])).redisConsoleReply?.value.kind,'integer')
  assert.equal(await client.exists(key,hash,list,zset,binary,large),6)
 }finally{await client.unlink(key,hash,list,zset,binary,large).catch(()=>{});client.disconnect()}
})
