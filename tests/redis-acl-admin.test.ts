import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {Redis} from 'ioredis'
import {RedisOperations} from '../src/main/operations/redis'
import {executeRedisAcl,type RedisAclDriver} from '../src/main/operations/redis-acl-admin'
import {redisAclArgv,redisAclPreview,normalizeRedisAclChange,type RedisAclChange} from '../src/shared/redis-acl-admin'
import {adapterAllowsAction,adapterOperationWrites} from '../src/main/connections/adapters'
const read={writable:false,confirmed:false},write={writable:true,confirmed:true},rev='a'.repeat(64)
test('B8 Redis ACL compiler masks passwords and refuses arbitrary rule injection',()=>{
 const secret=randomUUID(),scope={node:'localhost:6379',serverId:'a'.repeat(40),current:'default'}
 const c:RedisAclChange={mode:'create',user:'app',password:secret,enabled:false}
 assert(!redisAclPreview(scope,c).includes(secret))
 assert(redisAclArgv(c,false).includes('>'+secret))
 assert.throws(()=>normalizeRedisAclChange({...c,user:'default'}))
 assert.throws(()=>normalizeRedisAclChange({mode:'allow',user:'app',revision:rev,commands:['acl|setuser']}))
 assert.throws(()=>normalizeRedisAclChange({mode:'addKey',user:'app',revision:rev,pattern:'*'}))
 assert.throws(()=>normalizeRedisAclChange({mode:'delete',user:'app',revision:rev,typedIdentity:'other'}))
 assert.equal(adapterAllowsAction('mysql','redis.aclCatalog'),false)
 assert.equal(adapterOperationWrites('redis',{action:'redis.aclChange',scope,change:c},true),true)
})
test('B8 Redis ACL hides credential hashes, preserves selectors and checks node/revision',async()=>{
 const hash='f'.repeat(64),secret=randomUUID(),serverId='a'.repeat(40),scope={node:'localhost:6379',serverId,current:'default'}
 let commands='-@all',exists=true
 const driver:RedisAclDriver={node:scope.node,call:async(...args)=>{
  if(args[0]==='INFO')return 'redis_version:7.4.0\r\nrun_id:'+serverId+'\r\n'
  if(args[1]==='WHOAMI')return 'default'
  if(args[1]==='GETUSER')return exists?['flags',['on'],'passwords',[hash],'commands',commands,'keys','~app:*','channels','','selectors',[['commands','+get','keys','~other:*','channels','']]]:null
  if(args[1]==='SETUSER'){if(args.includes('resetpass'))throw Error('LEAK '+secret);commands+=' +get';return 'OK'}
  if(args[1]==='DELUSER'){exists=false;return 1}
  throw Error('unexpected')
 }}
 const detail=async()=>(await executeRedisAcl({action:'redis.aclDetail',user:'app'},read,driver)).redisAclSnapshot!
 const run=(change:RedisAclChange,ctx=write)=>executeRedisAcl({action:'redis.aclChange',scope,change},ctx,driver)
 const snapshot=await detail()
 assert(!JSON.stringify(snapshot).includes(hash))
 assert.equal(snapshot.selectors.length,1)
 const grant:RedisAclChange={mode:'allow',user:'app',revision:snapshot.revision,commands:['get']}
 await assert.rejects(run(grant,read),/READ_ONLY/)
 await assert.rejects(run(grant,{writable:true,confirmed:false}),/CONFIRMATION_REQUIRED/)
 await run(grant)
 await assert.rejects(run(grant),/EDIT_CONFLICT/)
 await assert.rejects(run({mode:'password',user:'app',revision:(await detail()).revision,password:secret}),e=>e instanceof Error&&!e.message.includes(secret))
 await run({mode:'delete',user:'app',revision:(await detail()).revision,typedIdentity:'app'})
 assert(!exists)
})
test('B8 real Redis ACL lifecycle and authentication on disposable loopback fixture',{skip:process.env.DB_EX_INTEGRATION!=='1',timeout:60000},async()=>{
 const url=process.env.REDIS_URL||'redis://127.0.0.1:6379'
 assert(['127.0.0.1','localhost','[::1]'].includes(new URL(url).hostname))
 const options={lazyConnect:true,enableOfflineQueue:false,maxRetriesPerRequest:0,retryStrategy:null,connectTimeout:5000,commandTimeout:5000}
 const client=new Redis(url,options);client.on('error',()=>{})
 await client.connect()
 const user='dbex_acl_'+randomUUID().replace(/-/g,'').slice(0,12),password=randomUUID(),next=randomUUID()
 const ops=new RedisOperations(client)
 const catalog=(await ops.execute({action:'redis.aclCatalog'},read)).redisAclCatalog!
 const scope={node:catalog.node,serverId:catalog.serverId,current:catalog.current}
 const change=(c:RedisAclChange)=>ops.execute({action:'redis.aclChange',scope,change:c},write)
 const detail=async()=>(await ops.execute({action:'redis.aclDetail',node:scope.node,user},read)).redisAclSnapshot!
 const auth=async(pwd:string)=>{const c=new Redis(url,{...options,username:user,password:pwd,enableReadyCheck:false});c.on('error',()=>{});try{await c.connect();await c.ping()}finally{c.disconnect()}}
 try{
  await change({mode:'create',user,password,enabled:true})
  await change({mode:'allow',user,revision:(await detail()).revision,commands:['ping','get']})
  await change({mode:'addKey',user,revision:(await detail()).revision,pattern:'dbex:acl:*'})
  assert((await detail()).keys.includes('dbex:acl:*'))
  await auth(password)
  await change({mode:'password',user,revision:(await detail()).revision,password:next})
  await assert.rejects(auth(password));await auth(next)
  await change({mode:'disable',user,revision:(await detail()).revision});await assert.rejects(auth(next))
  await change({mode:'enable',user,revision:(await detail()).revision});await auth(next)
  await change({mode:'delete',user,revision:(await detail()).revision,typedIdentity:user})
  await assert.rejects(auth(next))
 }finally{await client.call('ACL','DELUSER',user).catch(()=>{});client.disconnect()}
})
