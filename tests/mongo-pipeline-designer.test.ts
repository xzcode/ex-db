import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {MongoClient,BSON} from 'mongodb'
import {parsePipeline,MongoOperations} from '../src/main/operations/mongodb'
import {compileMongoScript} from '../src/shared/mongo-query-script'
import {buildPipeline,newPipelineStage,openPipelineScript,pipelineScript,splitPipeline,pipelineStageName,mongoReadStages} from '../src/shared/mongo-pipeline-designer'

test('B5 pipeline stage split/reorder preserves canonical EJSON and exact numeric tokens',()=>{
 const source='[ { "$match": {"a":{"$numberLong":"9223372036854775807"},"d":{"$numberDecimal":"1.000000000000000000001"},"n":1e-7} }, {"$limit": 10} ]'
 const stages=splitPipeline(source)
 assert.equal(stages[0]!.text,'{ "$match": {"a":{"$numberLong":"9223372036854775807"},"d":{"$numberDecimal":"1.000000000000000000001"},"n":1e-7} }')
 const rebuilt=buildPipeline([stages[1]!,stages[0]!])
 assert(rebuilt.includes('1e-7'));assert(rebuilt.includes('9223372036854775807'))
 const parsed=parsePipeline(rebuilt)
 assert.equal(parsed[1]!.$match.a.toString(),'9223372036854775807')
 assert.equal(parsed[1]!.$match.d.toString(),'1.000000000000000000001')
})
test('B5 disabled stages remain in the local draft; prefix preview and final output are independent',()=>{
 const stages=splitPipeline('[{"$match":{"x":1}},{"$limit":2},{"$project":{"x":1}}]')
 stages[1]!.enabled=false
 const prefix=JSON.parse(buildPipeline(stages,1)),full=JSON.parse(buildPipeline(stages))
 assert.deepEqual(prefix,[{$match:{x:1}}])
 assert.deepEqual(full,[{$match:{x:1}},{$project:{x:1}}])
 assert.equal(stages.length,3);assert.equal(stages[1]!.enabled,false)
 assert.equal(pipelineStageName(stages[2]!.text),'$project')
 assert.deepEqual(JSON.parse(buildPipeline([])),[])
})
test('B5 pipeline rejects unsupported stages, nested writes, code, duplicate keys and lossy raw integers',()=>{
 for(const source of ['[{"$out":"x"}]','[{"$lookup":{"from":"x","pipeline":[{"$merge":"y"}],"as":"x"}}]','[{"$match":{"$where":"return true"}}]','[{"$project":{"x":{"$code":"return 1"}}}]','[{"$match":{"x":1,"x":2}}]','[{"$match":{"x":9223372036854775807}}]','[{"$limit":1,"$match":{}}]','[{"$unsupported":{}}]'])assert.throws(()=>splitPipeline(source),/MONGO_PIPELINE/)
 assert.throws(()=>buildPipeline([{text:'{"$limit":1},{"$limit":2}',enabled:true}]),/MONGO_PIPELINE/)
 assert.throws(()=>newPipelineStage('$out'),/MONGO_PIPELINE/)
 assert.throws(()=>buildPipeline(Array(101).fill(newPipelineStage('$match'))),/MONGO_PIPELINE/)
 assert(mongoReadStages.includes('$group'))
})
test('B5 native script conversion preserves selected collection and BSON constructors semantically',()=>{
 const input='db.getCollection("a.b").aggregate([{$match:{x:NumberLong("9007199254740993"),d:NumberDecimal("123.4500")}},{$limit:4}])'
 const parsed=openPipelineScript(input,'app')
 assert.equal(parsed.entity,'a.b')
 const output=pipelineScript(parsed.entity,buildPipeline(parsed.stages))
 const original=compileMongoScript(input,'app').operation,rebuilt=compileMongoScript(output,'app').operation
 assert.deepEqual(rebuilt,original)
 assert.throws(()=>openPipelineScript('db.users.find({})','app'),/MONGO_PIPELINE/)
})
test('B5 isolated real MongoDB stage-prefix and full pipeline previews preserve source data',{skip:process.env.DB_EX_INTEGRATION!=='1',timeout:90000},async()=>{
 const uri=process.env.MONGODB_URI||'mongodb://127.0.0.1:27017'
 const authority=uri.replace(/^mongodb:\/\//,'').split('/')[0]?.split('@').at(-1)||''
 assert(authority.split(',').every(host=>/^127\.0\.0\.1:\d+$/.test(host)))
 const client=await new MongoClient(uri,{serverSelectionTimeoutMS:10000}).connect()
 const database='dbex_b5pipe_'+randomUUID().replace(/-/g,'')
 const collection=client.db(database).collection('items'),ops=new MongoOperations(client)
 const ctx={writable:false,confirmed:false},target={database,entity:'items'}
 try{
  await collection.insertMany([{x:BSON.Long.fromString('9007199254740993'),name:'one'},{x:BSON.Long.fromString('9007199254740993'),name:'two'},{x:BSON.Long.fromString('9007199254740994'),name:'three'}])
  const stages=openPipelineScript('db.items.aggregate([{$match:{x:NumberLong("9007199254740993")}},{$group:{_id:null,count:{$sum:1}}},{$limit:1}])',database).stages
  stages[2]!.enabled=false
  const prefix=await ops.execute({action:'mongo.aggregate',...target,pipeline:buildPipeline(stages,0),limit:50},ctx)
  assert.equal(prefix.documents?.length,2)
  const full=await ops.execute({action:'mongo.aggregate',...target,pipeline:buildPipeline(stages),limit:50},ctx)
  assert.equal(full.documents?.length,1)
  assert.equal(BSON.EJSON.parse(full.documents![0]!,{relaxed:true}).count,2)
  assert.equal(await collection.countDocuments(),3)
 }finally{await client.db(database).dropDatabase();await client.close()}
})
