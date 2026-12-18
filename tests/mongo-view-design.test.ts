import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {MongoClient,BSON} from 'mongodb'
import {MongoOperations} from '../src/main/operations/mongodb'
import {normalizeMongoView,mongoViewChanged,mongoViewCommand,type MongoViewSnapshot,type MongoViewDraft} from '../src/shared/mongo-view-design'
import {objectMenu} from '../src/shared/object-menu'
const draft:MongoViewDraft={source:'items',pipeline:'[{"$match":{"score":{"$gte":{"$numberLong":"9007199254740993"}}}}]',collation:'{"locale":"simple"}'}
test('B5 MongoDB view definition preserves exact pipeline BSON and native command preview',()=>{
 const value=normalizeMongoView('filtered',draft)
 assert.equal(JSON.parse(value.pipeline)[0].$match.score.$gte.$numberLong,'9007199254740993')
 const create=JSON.parse(mongoViewCommand('filtered',value,false))
 assert.equal(create.create,'filtered');assert.equal(create.viewOn,'items');assert.deepEqual(create.collation,{locale:'simple'})
 const alter=JSON.parse(mongoViewCommand('filtered',value,true))
 assert.equal(alter.collMod,'filtered');assert(!('collation'in alter))
})
test('B5 MongoDB view policy rejects writing stages, JavaScript, metadata stages and self-dependencies',()=>{
 for(const pipeline of ['[{"$out":"other"}]','[{"$lookup":{"from":"other","pipeline":[{"$merge":"target"}],"as":"rows"}}]','[{"$match":{"$where":"return true"}}]','[{"$indexStats":{}}]','[{"$facet":{"a":[{"$collStats":{"count":{}}}]}}]','[{"$match":{"score":9007199254740993}}]']){
  assert.throws(()=>normalizeMongoView('filtered',{...draft,pipeline}))
 }
 assert.throws(()=>normalizeMongoView('items',draft),/MONGO_VIEW/)
 assert.throws(()=>normalizeMongoView('filtered',{...draft,source:'system.views'}))
 assert.throws(()=>normalizeMongoView('filtered',{...draft,collation:'{}'}))
})
test('B5 MongoDB view changes ignore formatting, preserve collation and expose native DDL separately from data writes',()=>{
 const baseline:MongoViewSnapshot={database:'app',entity:'filtered',definition:draft,revision:'fixture',editable:true,raw:'{}'}
 assert.equal(mongoViewChanged(baseline,{...draft,pipeline:'[ { "$match": { "score": { "$gte": { "$numberLong": "9007199254740993" } } } } ]'}),false)
 assert.equal(mongoViewChanged(baseline,{...draft,pipeline:'[]'}),true)
 assert.throws(()=>mongoViewChanged(baseline,{...draft,collation:'{"locale":"en"}'}),/MONGO_VIEW/)
 const node={id:'v',label:'filtered',entity:'filtered',database:'app',kind:'view' as const,readOnly:true}
 const menu=objectMenu('mongodb',node,true)
 assert(menu.some(x=>x.action==='design-view'&&!x.disabled))
 assert(menu.some(x=>x.action==='drop-view'&&!x.disabled))
 assert(!menu.some(x=>x.action==='clear-collection'||x.action==='drop-collection'||x.action==='import'))
 assert(objectMenu('mongodb',{...node,database:'admin'},true).find(x=>x.action==='drop-view')?.disabled)
})
test('B5 isolated MongoDB view create preview alter and guarded drop retain source documents',{skip:process.env.DB_EX_INTEGRATION!=='1',timeout:90000},async()=>{
 const uri=process.env.MONGODB_URI||'mongodb://127.0.0.1:27017'
 const authority=uri.replace(/^mongodb:\/\//,'').split('/')[0]?.split('@').at(-1)||''
 assert(authority.split(',').every(host=>/^127\.0\.0\.1:\d+$/.test(host)))
 const client=await new MongoClient(uri,{serverSelectionTimeoutMS:10000}).connect()
 const database='dbex_b5view_'+randomUUID().replace(/-/g,'')
 const db=client.db(database),source=db.collection('items'),ops=new MongoOperations(client)
 const target={database,entity:'filtered'},write={writable:true,confirmed:true},read={writable:false,confirmed:false}
 const inspect=async()=>(await ops.execute({action:'mongo.viewDesign',...target},read)).mongoView!
 try{
  await source.insertMany([{score:BSON.Long.fromString('9007199254740992'),name:'alpha'},{score:BSON.Long.fromString('9007199254740993'),name:'Beta'}])
  const create={action:'mongo.createView' as const,...target,definition:draft}
  const preview=await ops.execute({action:'mongo.previewView',...target,definition:draft},read)
  assert.equal(preview.rows.length,1);assert.equal(preview.rows[0]!.name,'Beta');assert.equal(preview.queryReadOnly,true)
  assert.equal(await db.listCollections({name:'filtered'}).hasNext(),false)
  await assert.rejects(ops.execute(create,read),/READ_ONLY/)
  await assert.rejects(ops.execute(create,{writable:true,confirmed:false}),/CONFIRMATION_REQUIRED/)
  await ops.execute(create,write)
  const baseline=await inspect();assert(baseline.editable)
  assert.equal(baseline.definition.source,'items')
  assert.equal(JSON.parse(baseline.definition.pipeline)[0].$match.score.$gte.$numberLong,'9007199254740993')
  assert.equal(await db.collection('filtered').countDocuments(),1)
  const newDefinition={...baseline.definition,pipeline:'[]'}
  await ops.execute({action:'mongo.alterView',...target,definition:newDefinition,baseline},write)
  assert.equal(await db.collection('filtered').countDocuments(),2)
  const updated=await inspect()
  assert.notEqual(updated.revision,baseline.revision)
  await assert.rejects(ops.execute({action:'mongo.dropView',...target,baseline},write),/EDIT_CONFLICT/)
  await assert.rejects(ops.execute({action:'mongo.dropView',database,entity:'items',baseline:updated},write),/MONGO_VIEW/)
  await db.createCollection('dependent',{viewOn:'filtered',pipeline:[]})
  await assert.rejects(ops.execute({action:'mongo.dropView',...target,baseline:updated},write),/MONGO_VIEW: 其他视图依赖此视图/)
  await db.collection('dependent').drop()
  await ops.execute({action:'mongo.dropView',...target,baseline:updated},write)
  assert.equal(await db.listCollections({name:'filtered'}).hasNext(),false)
  assert.equal(await source.countDocuments(),2)
 }finally{await db.dropDatabase();await client.close()}
})
