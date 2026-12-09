import assert from 'node:assert/strict'
import test from 'node:test'
import {BSON,type MongoClient} from 'mongodb'
import {generateData,generatedRecords,generationModesFor,validateSqlGenerated,type GenerationRule} from '../src/shared/data-generation'
import {maskData,type MaskRule} from '../src/shared/data-masking'
import {newMongoInsertField} from '../src/shared/mongo-grid-draft'
import {newSqlInsertFields} from '../src/shared/sql-insert-draft'
import {mongoProfilePipeline,readMongoServerProfile} from '../src/shared/mongo-profile'
import {MongoOperations} from '../src/main/operations/mongodb'
import {mongoAdapter} from '../src/main/connections/adapters/mongodb'
import type {OperationResult} from '../src/shared/types'
const rule=(mode:GenerationRule['mode'],a='',b=''):GenerationRule=>({mode,a,b})
const mask=(mode:MaskRule['mode'],option=''):MaskRule=>({mode,option})
const schema:OperationResult={columns:[],rows:[
 {name:'id',type:'BIGINT UNSIGNED',nullable:'false',extra:'auto_increment'},
 {name:'name',type:'VARCHAR(50)',nullable:'false'},
 {name:'amount',type:'DECIMAL(30,8)',nullable:'true'},
 {name:'status',type:"enum('Active','Disabled')",nullable:'false',hasDefault:'true',default:'Active'},
 {name:'created',type:'DATETIME(6)',nullable:'true'},
 {name:'computed',type:'INT',extra:'VIRTUAL GENERATED',nullable:'true'}
]}
const fields=newSqlInsertFields(schema,schema.rows.map(r=>r.name))
test('generator uses exact scalar values and server defaults; entire batch is validated',()=>{
 const rules={id:rule('sequence','18446744073709551614','1'),name:rule('name'),amount:rule('decimal','9007199254740993.12345678','9007199254740993.12345678'),created:rule('date','2025-01-01','2025-01-01')}
 const batch=generateData(fields,rules,2,false)
 assert.deepEqual(JSON.parse(JSON.stringify(batch.sqlRows)),[
  {id:'18446744073709551614',name:'Test Person 1',amount:'9007199254740993.12345678',created:'2025-01-01 00:00:00'},
  {id:'18446744073709551615',name:'Test Person 2',amount:'9007199254740993.12345678',created:'2025-01-01 00:00:00'}
 ])
 assert.throws(()=>generateData(fields,rules,3,false))
 assert.throws(()=>generateData(fields,{...rules,computed:rule('constant','1')},2,false))
 assert.throws(()=>generateData(fields,{},1,false),/必填/)
 assert.throws(()=>generateData(fields,{...rules,status:rule('constant','ACTIVE')},1,false))
 assert.throws(()=>generateData(fields,rules,501,false))
 assert.throws(()=>validateSqlGenerated('DECIMAL(3,2)','10.00'))
 assert(!generationModesFor(fields[3]!,false).includes('sequence'))
})
test('Mongo generator preserves typed integer, decimal, ObjectId, date and explicit null',()=>{
 const fields=[newMongoInsertField('_id'),newMongoInsertField('score','Int64'),newMongoInsertField('amount','Decimal128'),newMongoInsertField('when','DateTime'),newMongoInsertField('email','String'),newMongoInsertField('nullable','String'),newMongoInsertField('missing','String')]
 const batch=generateData(fields,{_id:rule('objectId'),score:rule('sequence','9007199254740993'),amount:rule('constant','123456789.123456789'),when:rule('date','2025-01-01','2025-01-01'),email:rule('email'),nullable:rule('null')},2,true)
 const rows=generatedRecords(batch,true)
 assert.notDeepEqual(rows[0]!._id,rows[1]!._id)
 assert.deepEqual(rows[1]!.score,{$numberLong:'9007199254740994'})
 assert.deepEqual(rows[0]!.amount,{$numberDecimal:'123456789.123456789'})
 assert.deepEqual(rows[0]!.when,{$date:{$numberLong:'1735689600000'}})
 assert.equal(rows[1]!.email,'test2@example.invalid')
 assert.equal(rows[0]!.nullable,null)
 assert(!Object.hasOwn(rows[0]!,'missing'))
 assert.throws(()=>generateData(fields,{score:rule('uuid')},1,true))
})
const raw=[{id:'1',name:'Private Ada',email:'private@example.test',amount:'9007199254740993.00000001',note:'first'},{id:'2',name:'Private Ada',email:'private@example.test',amount:'9007199254740993.00000002',note:'second'},{id:'3',name:'Private Grace',email:'another@example.test',amount:null,note:'third'}]
const source:OperationResult={columns:['id','name','email','amount','note'],rows:raw.map(r=>Object.fromEntries(Object.entries(r).map(([k,v])=>[k,String(v)]))),rawRows:raw}
test('mask output is opt-in, HMAC is consistent within a batch, and source remains unchanged',async()=>{
 const before=JSON.stringify(source)
 const rules={name:mask('substitute','person-'),email:mask('hash'),amount:mask('variance','0'),note:mask('shuffle')}
 const masked=await maskData(source,false,rules,{amount:{type:'DECIMAL(30,8)'}})
 assert.equal(JSON.stringify(source),before)
 assert.deepEqual(masked.map(r=>r.name),['person-1','person-1','person-2'])
 assert.equal(masked[0]!.email,masked[1]!.email)
 assert.notEqual(masked[0]!.email,masked[2]!.email)
 assert.match(String(masked[0]!.email),/^[0-9a-f]{64}$/)
 assert.deepEqual(masked.map(r=>r.amount),raw.map(r=>r.amount))
 assert.deepEqual(masked.map(r=>r.note).sort(),raw.map(r=>r.note).sort())
 assert(!JSON.stringify(masked).includes('private@example.test'))
 assert(masked.every(r=>!Object.hasOwn(r,'id')))
 const again=await maskData(source,false,{email:mask('hash')})
 assert.notEqual(again[0]!.email,masked[0]!.email)
 await assert.rejects(maskData(source,false,{}),/至少选择/)
 await assert.rejects(maskData({...source,rawRows:undefined},false,{name:mask('keep')}))
})
test('Mongo masking distinguishes missing and null, preserves precise BSON variance',async()=>{
 const result:OperationResult={columns:['v','score','secret'],rows:[{v:'x',score:'7',secret:'a'},{v:'NULL',score:'8'},{score:'9'}],documents:['{"v":"x","score":{"$numberLong":"9007199254740993"},"secret":"a"}','{"v":null,"score":{"$numberLong":"9007199254740994"}}','{"score":{"$numberLong":"9007199254740995"}}'],bsonTypes:[{type:'Document',children:{v:'String',score:'Int64',secret:'String'}},{type:'Document',children:{v:'Null',score:'Int64'}},{type:'Document',children:{score:'Int64'}}]}
 const masked=await maskData(result,true,{v:mask('null'),score:mask('variance','0')})
 assert.equal(masked[0]!.v,null);assert.equal(masked[1]!.v,null);assert(!Object.hasOwn(masked[2]!,'v'))
 assert.deepEqual(masked[2]!.score,{$numberLong:'9007199254740995'})
 assert(!Object.hasOwn(masked[0]!,'secret'))
 await assert.rejects(maskData(result,true,{v:mask('variance','10')}))
})
test('Mongo server profiling uses one bounded read-only typed facet and exact counts',async()=>{
 const filter={tenant:{$eq:new BSON.Int32(7)}}
 const pipeline=mongoProfilePipeline('value',filter)
 assert.deepEqual(pipeline[0],{$match:filter})
 assert.throws(()=>mongoProfilePipeline('$where',{}))
 assert.throws(()=>mongoProfilePipeline('a.b',{}))
 assert.match(JSON.stringify(pipeline),/"\$facet"/)
 assert.match(JSON.stringify(pipeline),/"\$limit":30/)
 assert.doesNotMatch(JSON.stringify(pipeline),/"\$out"|"[$]merge"/)
 const doc={quality:[{total:7,nulls:1,missing:1,empty:1,eligible:4}],types:[{_id:'long',count:2},{_id:'string',count:2},{_id:'null',count:1},{_id:'missing',count:1},{_id:'object',count:1}],distinct:[{distinct:3,unique:2}],frequencies:[{_id:{type:'long',value:BSON.Long.fromString('9007199254740993')},count:2},{_id:{type:'string',value:'9007199254740993'},count:1},{_id:{type:'string',value:''},count:1}],numeric:[{count:2,min:BSON.Long.fromString('9007199254740993'),max:BSON.Long.fromString('9007199254740993'),average:BSON.Decimal128.fromString('9007199254740993'),stddev:0}]}
 const text=BSON.EJSON.stringify(doc,{relaxed:false})
 const profile=readMongoServerProfile('value',text)
 assert.deepEqual([profile.rows,profile.nonNull,profile.nulls,profile.missing,profile.excluded,profile.distinct,profile.unique,profile.other],['7','5','1','1','1','3','2','0'])
 assert.equal(profile.max,'9007199254740993')
 assert.equal(profile.frequencies[0]?.type,'long')
 const calls:unknown[]=[]
 const client={db:()=>({collection:()=>({aggregate:(pipe:unknown,opts:unknown)=>{calls.push({pipe,opts});return {async *[Symbol.asyncIterator](){yield BSON.serialize(doc)},async close(){}}}})})} as unknown as MongoClient
 const ops=new MongoOperations(client)
 const operation={action:'mongo.profile' as const,database:'app',entity:'records',field:'value',filter:'{"tenant":{"$numberInt":"7"}}'}
 assert.equal(mongoAdapter.writes(operation,false),false)
 const result=await ops.execute(operation,{writable:false,confirmed:false})
 assert.deepEqual(result.serverProfile,profile)
 assert.equal(calls.length,1)
 await assert.rejects(ops.execute({...operation,filter:'{"$where":"return true"}'},{writable:false,confirmed:false}),/MONGO_POLICY/)
 assert.equal(calls.length,1)
 const empty=readMongoServerProfile('value','{"quality":[],"types":[],"distinct":[],"frequencies":[],"numeric":[]}')
 assert.equal(empty.rows,'0')
})
