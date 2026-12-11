import assert from 'node:assert/strict'
import test from 'node:test'
import {randomUUID} from 'node:crypto'
import {MongoClient,BSON} from 'mongodb'
import {MongoOperations,mongoExplainCommand} from '../src/main/operations/mongodb'
import {compileMongoScript} from '../src/shared/mongo-query-script'
import {mongoExplainOperation,parseMongoQueryPlan} from '../src/shared/mongo-query-plan'
import {mongoIndexStatsTable} from '../src/shared/mongo-index-stats'

const target={database:'fixture',entity:'items'}
test('B5 planner uses the guarded native read operation and queryPlanner only',()=>{
 const compiled=compileMongoScript('db.items.find({id:NumberLong("9223372036854775807")}).hint("id_1").sort({id:-1}).skip(2).limit(5)','fixture')
 const op=mongoExplainOperation(compiled.operation)
 const command=mongoExplainCommand(op.entity,op.query)
 assert.equal(command.verbosity,'queryPlanner')
 assert.equal(command.explain.filter.id.toString(),'9223372036854775807')
 assert.equal(command.explain.hint,'id_1')
 assert.deepEqual(command.explain.sort,{id:-1})
 assert.equal(command.explain.skip,2)
 assert.equal(command.explain.limit,6)
 const agg=mongoExplainCommand('items',{mode:'aggregate',pipeline:'[{"$match":{"id":1}}]',limit:10})
 assert.equal(agg.explain.aggregate,'items');assert.equal(agg.explain.allowDiskUse,false)
 assert.deepEqual(agg.explain.pipeline.at(-1),{$limit:11})
 assert.throws(()=>mongoExplainOperation({...target,action:'mongo.delete',original:'{}'}),/MONGO_POLICY/)
 assert.throws(()=>mongoExplainCommand('items',{mode:'aggregate',pipeline:'[{"$out":"other"}]'}),/MONGO_POLICY/)
 assert.throws(()=>mongoExplainCommand('items',{mode:'aggregate',pipeline:'[{"$lookup":{"from":"other","pipeline":[{"$merge":"target"}],"as":"items"}}]'}),/MONGO_POLICY/)
 assert.throws(()=>mongoExplainCommand('items',{mode:'find',filter:'{"$where":"return true"}'}),/MONGO_POLICY/)
})
test('B5 plan visual tree labels winning/rejected plans and native index names',()=>{
 const text=JSON.stringify({queryPlanner:{winningPlan:{stage:'FETCH',inputStage:{stage:'IXSCAN',indexName:'id_1'}},rejectedPlans:[{stage:'COLLSCAN'}]}})
 const plan=parseMongoQueryPlan({columns:[],rows:[],mongoPlan:text})
 assert.equal(plan.native,text);assert(!plan.truncated)
 assert(plan.nodes.some(n=>n.label.includes('IXSCAN')&&n.details.some(d=>d.name==='indexName'&&d.value==='id_1')))
 assert(plan.nodes.some(n=>n.label.includes('rejectedPlans')&&n.warning==='scan'))
 assert(parseMongoQueryPlan({columns:[],rows:[],mongoPlan:'not json'}).truncated)
})
test('B5 index statistics retain per-node and exact Int64 count',()=>{
 const doc=(host:string,ops?:string)=>JSON.stringify({name:'id_1',host,key:{id:{$numberInt:'1'}},accesses:{...(ops?{ops:{$numberLong:ops}}:{}),since:{$date:{$numberLong:'1700000000000'}}}})
 const table=mongoIndexStatsTable({columns:[],rows:[],documents:[doc('one','9223372036854775807'),doc('two')]})
 assert(!table.incomplete);assert.deepEqual(table.rows.map(r=>[r.host,r.ops]),[['one','9223372036854775807'],['two','']])
 assert.equal(table.rows[0]?.since,'2023-11-14T22:13:20.000Z')
 assert(mongoIndexStatsTable({columns:[],rows:[],documents:['invalid']}).incomplete)
 assert(mongoIndexStatsTable({columns:[],rows:[],documents:[],truncated:true}).incomplete)
})
test('B5 real MongoDB optimizer plans and index usage are read-only',{skip:process.env.DB_EX_INTEGRATION!=='1',timeout:90000},async()=>{
 const uri=process.env.MONGODB_URI||'mongodb://127.0.0.1:27017'
 // Use loopback-only isolated fixture, never a configured production database.
 const authority=uri.replace(/^mongodb:\/\//,'').split('/')[0]?.split('@').at(-1)||''
 assert(authority.split(',').every(host=>/^127\.0\.0\.1:\d+$/.test(host)))
 const client=await new MongoClient(uri,{serverSelectionTimeoutMS:10000}).connect()
 const database='dbex_b5_'+randomUUID().replace(/-/g,'')
 const collection=client.db(database).collection('items'),ops=new MongoOperations(client)
 const ctx={writable:false,confirmed:false}
 try{
  await collection.insertMany([{id:BSON.Long.fromString('9223372036854775807'),name:'one'},{id:BSON.Long.fromString('9223372036854775806'),name:'two'}])
  await collection.createIndex({id:1},{name:'id_1'})
  const find=mongoExplainOperation(compileMongoScript('db.items.find({id:NumberLong("9223372036854775807")}).hint("id_1")',database).operation)
  const plan=parseMongoQueryPlan(await ops.execute(find,ctx))
  assert(!plan.truncated);assert(plan.nodes.some(n=>n.details.some(d=>d.name==='indexName'&&d.value==='id_1')))
  const agg=mongoExplainOperation(compileMongoScript('db.items.aggregate([{$match:{name:"one"}},{$project:{name:1}}])',database).operation)
  const pipelinePlan=parseMongoQueryPlan(await ops.execute(agg,ctx))
  assert(!pipelinePlan.truncated);assert(pipelinePlan.native.includes('queryPlanner'))
  const stats=await ops.execute({action:'mongo.aggregate',database,entity:'items',pipeline:'[{"$indexStats":{}}]',limit:500},ctx)
  const table=mongoIndexStatsTable(stats)
  assert(!table.incomplete);assert(table.rows.some(r=>r.name==='id_1'&&/^\d+$/.test(r.ops)&&r.host&&r.since))
  await assert.rejects(ops.execute({action:'mongo.explain',database,entity:'items',query:{mode:'aggregate',pipeline:'[{"$out":"forbidden"}]'}},ctx),/MONGO_POLICY/)
  assert.equal(await collection.countDocuments(),2)
  assert.equal(await client.db(database).listCollections({name:'forbidden'}).hasNext(),false)
 }finally{await client.db(database).dropDatabase();await client.close()}
})
