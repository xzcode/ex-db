import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {MongoClient,BSON} from 'mongodb'
import {MongoOperations} from '../src/main/operations/mongodb'
import {buildIndexDraft,parseIndexDraft,indexObjectEntries,indexAlterChanges,readIndexBaseline,patchIndexObject} from '../src/shared/mongo-index-design'

test('B5 index visual draft keeps composite key order and exact partial-filter EJSON',()=>{
 const keys='{"z":-1,"a":1,"2":1}'
 const options='{"name":"compound","unique":false,"hidden":true,"partialFilterExpression":{"score":{"$gte":{"$numberLong":"9007199254740993"}}},"collation":{"locale":"en","strength":2}}'
 const draft=parseIndexDraft(keys,options)
 assert.deepEqual(draft.fields.map(f=>f.name),['z','a','2'])
 const compiled=buildIndexDraft(draft)
 assert.deepEqual(indexObjectEntries(compiled.keys).map(([k])=>k),['z','a','2'])
 assert.equal(JSON.parse(compiled.options).partialFilterExpression.score.$gte.$numberLong,'9007199254740993')
 assert.equal(JSON.parse(compiled.options).unique,false)
 assert.equal(JSON.parse(compiled.options).hidden,true)
 assert.equal(JSON.parse(compiled.options).collation.strength,2)
 assert.equal(patchIndexObject('{"locale":"en","numericOrdering":true}','strength','2'),'{"locale":"en","numericOrdering":true,"strength":2}')
})
test('B5 index draft rejects duplicate fields, unsafe filters, invalid TTL and incompatible options',()=>{
 const cases=[
 ['{"a":1,"a":-1}','{}'],['{"a":1}','{"sparse":true,"partialFilterExpression":{"active":true}}'],
 ['{"a":1,"b":1}','{"expireAfterSeconds":0}'],['{"_id":1}','{"expireAfterSeconds":60}'],
 ['{"a":"hashed"}','{"unique":true}'],['{"a":1}','{"expireAfterSeconds":2147483648}'],
 ['{"a":1}','{"partialFilterExpression":{"score":9007199254740993}}'],
 ['{"a":1}','{"partialFilterExpression":{"x":{"$where":"evil"}}}'],
 ['{"a":1}','{"unique":false,"unique":true}'],
 ['{"a":1}','{"partialFilterExpression":{"v":{"$code":"evil"}}}'],
 ]
 for(const [keys,options] of cases)assert.throws(()=>parseIndexDraft(keys!,options!),/INVALID_INDEX/)
 const ttl=parseIndexDraft('{"expires":1}','{"expireAfterSeconds":0}')
 assert.equal(ttl.ttl,'0')
 assert.equal(JSON.parse(buildIndexDraft(ttl).options).expireAfterSeconds,0)
 assert.throws(()=>parseIndexDraft('{"a":1}','{"unique":null}'),/INVALID_INDEX/)
})
test('B5 existing index modification accepts only changed hidden and existing TTL settings',()=>{
 const baseline='{"v":{"$numberInt":"2"},"key":{"expires":{"$numberInt":"1"}},"name":"expires_ttl","expireAfterSeconds":{"$numberLong":"3600"}}'
 assert.deepEqual(readIndexBaseline(baseline),{name:'expires_ttl',hidden:false,ttl:3600})
 assert.deepEqual(indexAlterChanges(baseline,{hidden:true,expireAfterSeconds:3600}),{hidden:true})
 assert.deepEqual(indexAlterChanges(baseline,{expireAfterSeconds:7200}),{expireAfterSeconds:7200})
 assert.throws(()=>indexAlterChanges(baseline,{hidden:false,expireAfterSeconds:3600}),/INVALID_INDEX/)
 assert.throws(()=>indexAlterChanges('{"key":{"_id":1},"name":"_id_"}',{hidden:true}),/INVALID_INDEX/)
 assert.throws(()=>indexAlterChanges('{"key":{"a":1},"name":"a_1"}',{expireAfterSeconds:1}),/INVALID_INDEX/)
 assert.throws(()=>indexAlterChanges(baseline,{unique:true} as any),/INVALID_INDEX/)
})
test('B5 real MongoDB composite, collation, partial, sparse and native collMod preserve existing documents',{skip:process.env.DB_EX_INTEGRATION!=='1',timeout:90000},async()=>{
 const uri=process.env.MONGODB_URI||'mongodb://127.0.0.1:27017'
 const authority=uri.replace(/^mongodb:\/\//,'').split('/')[0]?.split('@').at(-1)||''
 assert(authority.split(',').every(host=>/^127\.0\.0\.1:\d+$/.test(host)))
 const client=await new MongoClient(uri,{serverSelectionTimeoutMS:10000}).connect()
 const database='dbex_b5index_'+randomUUID().replace(/-/g,'')
 const collection=client.db(database).collection('items'),ops=new MongoOperations(client)
 const target={database,entity:'items'},write={writable:true,confirmed:true},read={writable:false,confirmed:false}
 const run=(keys:string,options:string)=>ops.execute({action:'mongo.createIndex',...target,keys,options},write)
 const snapshot=async(name:string)=>{
  const data=await ops.execute({action:'mongo.indexes',...target},read)
  const row=data.documents?.find(d=>JSON.parse(d).name===name)
  assert(row);return row
 }
 try{
  await collection.insertMany([{name:'Ada',tenant:'t',score:BSON.Long.fromString('9007199254740993'),expires:new Date('2099-01-01T00:00:00Z')},{name:'Grace',tenant:'t',score:BSON.Long.fromString('9007199254740994'),expires:new Date('2099-01-02T00:00:00Z')}])
  await run('{"tenant":1,"name":-1}','{"name":"tenant_name","collation":{"locale":"en","strength":2},"partialFilterExpression":{"score":{"$gte":{"$numberLong":"9007199254740993"}}}}')
  const compound=JSON.parse(await snapshot('tenant_name'))
  assert.deepEqual(Object.keys(compound.key),['tenant','name'])
  assert.equal(compound.collation.locale,'en')
  assert.equal(compound.collation.strength.$numberInt,'2')
  assert.equal(compound.partialFilterExpression.score.$gte.$numberLong,'9007199254740993')
  await run('{"optional":1}','{"name":"optional_sparse","sparse":true}')
  assert.equal(JSON.parse(await snapshot('optional_sparse')).sparse,true)
  await run('{"expires":1}','{"name":"expires_ttl","expireAfterSeconds":3600}')
  const baseline=await snapshot('expires_ttl')
  const alter={action:'mongo.alterIndex' as const,...target,baseline,changes:{hidden:true,expireAfterSeconds:7200}}
  await assert.rejects(ops.execute(alter,read),/READ_ONLY/)
  await assert.rejects(ops.execute(alter,{writable:true,confirmed:false}),/CONFIRMATION_REQUIRED/)
  await ops.execute(alter,write)
  const updated=await snapshot('expires_ttl')
  assert.deepEqual(readIndexBaseline(updated),{name:'expires_ttl',hidden:true,ttl:7200})
  assert.deepEqual(JSON.parse(updated).key,JSON.parse(baseline).key)
  await assert.rejects(ops.execute({...alter,changes:{hidden:true,expireAfterSeconds:8000}},write),/EDIT_CONFLICT/)
  await ops.execute({...alter,baseline:updated,changes:{hidden:false}},write)
  assert.equal(readIndexBaseline(await snapshot('expires_ttl')).hidden,false)
  assert.equal(await collection.countDocuments(),2)
  assert.equal((await collection.listIndexes().toArray()).length,4)
 }finally{await client.db(database).dropDatabase();await client.close()}
})
