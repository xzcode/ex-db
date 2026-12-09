import test from 'node:test'
import assert from 'node:assert/strict'
import type {MongoClient} from 'mongodb'
import type {OperationResult,SqlRow} from '../src/shared/types'
import {DataToolProfileStore} from '../src/main/storage/data-tool-profiles'
import {generationSettings,restoreGeneration,restoreMasking,normalizeDataTool,type DataToolDraft,type DataToolScope,type DataToolProfile} from '../src/shared/data-tool-profile'
import {generateData,type GenerationRule} from '../src/shared/data-generation'
import {newSqlInsertFields} from '../src/shared/sql-insert-draft'
import {newMongoInsertField} from '../src/shared/mongo-grid-draft'
import {foreignPool,foreignAssignments} from '../src/shared/foreign-generation'
import type {ForeignKeyReference} from '../src/shared/foreign-key'
import {validateMaskTarget,prepareMaskedSqlRows,maskedMongoPayload,maskedSqlPayload} from '../src/shared/masked-append'
import {MongoOperations} from '../src/main/operations/mongodb'
import {mongoAdapter} from '../src/main/connections/adapters/mongodb'
const caps={insert:true,update:true,delete:true,import:true,transactional:true}
const schema:OperationResult={columns:[],rows:[
 {name:'id',type:'BIGINT UNSIGNED',nullable:'false',extra:'auto_increment'},
 {name:'tenant_id',type:'BIGINT',nullable:'false'},
 {name:'owner_id',type:'BIGINT',nullable:'false'},
 {name:'name',type:'VARCHAR(50)',nullable:'false'},
 {name:'computed',type:'INT',extra:'VIRTUAL GENERATED',nullable:'true'}
],objectCapabilities:caps}
const fields=newSqlInsertFields(schema,schema.rows.map(r=>r.name))
const ref:ForeignKeyReference={name:'fk_owner',database:'app',entity:'owners',columns:['tenant_id','owner_id'],parentColumns:['tenant','code']}
const rule=(mode:GenerationRule['mode'],a='',b=''):GenerationRule=>({mode,a,b})
const scope:DataToolScope={connectionId:'sql-1',kind:'mysql',database:'app',entity:'users',tool:'generation'}
test('data tool profiles are isolated by connection, engine, object and kind, with safe schema restoration',async()=>{
 let persisted:DataToolProfile[]=[]
 const store=new DataToolProfileStore({async read(){return structuredClone(persisted)},async write(v){persisted=structuredClone(v)}})
 const draft:DataToolDraft={name:'Test seed',tool:'generation',settings:generationSettings(fields,{name:rule('name')},3,[{reference:'fk_owner',mode:'cycle'}])}
 const saved=await store.save(scope,{...draft,preview:[{secret:'source data'}],hashKey:'must-not-persist'})
 assert.equal(saved.settings.fields.length,fields.length)
 assert(!JSON.stringify(persisted).includes('source data'))
 assert(!JSON.stringify(persisted).includes('must-not-persist'))
 assert.equal((await store.list(scope)).length,1)
 assert.equal((await store.list({...scope,connectionId:'sql-2'})).length,0)
 assert.equal((await store.list({...scope,tool:'masking'})).length,0)
 await assert.rejects(store.save(scope,{...draft,name:'test SEED'}),/名称已存在/)
 await assert.rejects(store.save({...scope,entity:'other'},draft,saved.id),/不存在/)
 const updated=await store.save(scope,{...draft,name:'Renamed'},saved.id)
 assert.equal(updated.id,saved.id)
 if(updated.tool!=='generation')assert.fail()
 const loaded=restoreGeneration(updated.settings,fields,false,[ref])
 assert.equal(loaded.count,3)
 assert.deepEqual(loaded.foreign,[{reference:'fk_owner',mode:'cycle'}])
 assert.equal(loaded.rules.name?.mode,'name')
 assert.throws(()=>restoreGeneration(updated.settings,fields.map(f=>f.name==='name'?{...f,type:'INT'}:f),false,[ref]),/结构已变化/)
 assert.throws(()=>restoreGeneration(updated.settings,fields,false,[]),/结构已变化/)
 await store.remove({...scope,entity:'other'},saved.id)
 assert.equal((await store.list(scope)).length,1)
 await store.remove(scope,saved.id)
 assert.equal((await store.list(scope)).length,0)
 const masking=normalizeDataTool({...scope,tool:'masking'},{name:'Safe',tool:'masking',settings:{fields:[{name:'name',rule:{mode:'hash',option:''},sourceValue:'secret'}]}})
 assert.equal(masking.tool,'masking')
 if(masking.tool!=='masking')assert.fail()
 assert.equal(restoreMasking(masking.settings,['name','newPrivateField']).newPrivateField?.mode,'omit')
 assert(!JSON.stringify(masking).includes('secret'))
 assert.throws(()=>restoreMasking(masking.settings,['other']),/结构已变化/)
 const mongoFields=[newMongoInsertField('_id'),newMongoInsertField('extra','Int64')]
 const settings=generationSettings(mongoFields,{extra:rule('sequence','9007199254740993')},2,[])
 const restored=restoreGeneration(settings,[newMongoInsertField('_id')],true,[])
 assert.equal(restored.fields.find(f=>f.name==='extra')?.bsonType,'Int64')
})
test('foreign generator stages complete exact composite tuples and rejects overlaps and undersized unique pools',()=>{
 const result:OperationResult={columns:['tenant','code'],rows:[{tenant:'42',code:'9007199254740993'},{tenant:'43',code:'9007199254740994'},{tenant:'42',code:'9007199254740993'},{tenant:'44',code:'NULL'}],rawRows:[{tenant:'42',code:'9007199254740993'},{tenant:'43',code:'9007199254740994'},{tenant:'42',code:'9007199254740993'},{tenant:'44',code:null}]}
 const pool=foreignPool(ref,result)
 assert.deepEqual(pool.map(r=>({...r})),[{tenant_id:'42',owner_id:'9007199254740993'},{tenant_id:'43',owner_id:'9007199254740994'}])
 assert.equal(foreignPool(ref,{...result,rawRows:undefined}).length,0)
 const pools=new Map([[ref.name,pool]])
 const assigned=foreignAssignments(fields,[ref],[{reference:ref.name,mode:'cycle'}],pools,3)
 const batch=generateData(fields,{name:rule('name')},3,false,assigned)
 assert.deepEqual(batch.sqlRows.map(r=>[r.tenant_id,r.owner_id]),[['42','9007199254740993'],['43','9007199254740994'],['42','9007199254740993']])
 const unique=foreignAssignments(fields,[ref],[{reference:ref.name,mode:'unique'}],pools,2)
 assert.equal(new Set(unique.map(r=>r.owner_id)).size,2)
 assert.throws(()=>foreignAssignments(fields,[ref],[{reference:ref.name,mode:'unique'}],pools,3),/数量不足/)
 const duplicate={...ref,name:'overlap'}
 assert.throws(()=>foreignAssignments(fields,[ref,duplicate],[{reference:ref.name,mode:'cycle'},{reference:duplicate.name,mode:'cycle'}],new Map([...pools,[duplicate.name,pool]]),2))
})
test('masked destination rejects source/system databases, unknown/generated fields, binary wrappers and incompatible schemas',()=>{
 assert.deepEqual(validateMaskTarget('mysql','app','test_db','users'),{database:'test_db',entity:'users'})
 assert.throws(()=>validateMaskTarget('mysql','app','APP','users'),/不同/)
 assert.throws(()=>validateMaskTarget('mysql','app','mysql','users'),/PROTECTED_DATABASE/)
 assert.throws(()=>validateMaskTarget('mongodb','app','test_db','system.users'))
 const rows=prepareMaskedSqlRows([{tenant_id:'42',owner_id:'9007199254740993',name:'masked-1'}],schema)
 assert.deepEqual({...rows[0]},{tenant_id:'42',owner_id:'9007199254740993',name:'masked-1'})
 assert.throws(()=>prepareMaskedSqlRows([{tenant_id:'42',owner_id:'9007199254740993',name:'x'.repeat(51)}],schema))
 assert.throws(()=>prepareMaskedSqlRows([{tenant_id:'42',owner_id:'9007199254740993'}],schema))
 assert.throws(()=>prepareMaskedSqlRows([{tenant_id:'42',owner_id:'9007199254740993',name:'safe',computed:'1'}],schema))
 assert.throws(()=>prepareMaskedSqlRows([{tenant_id:'42',owner_id:'9007199254740993',name:'safe',secret:'hidden'}],schema))
 assert.throws(()=>prepareMaskedSqlRows([{name:'safe'}],{...schema,objectCapabilities:{...caps,import:false}}))
 assert.throws(()=>maskedSqlPayload([{payload:{$dbexBinary:'AA=='}}]))
 assert.deepEqual(maskedMongoPayload([{v:{$numberLong:'9007199254740993'}}]),['{"v":{"$numberLong":"9007199254740993"}}'])
})
test('Mongo masking append validates existing writable target and does not access the source collection',async()=>{
 const calls:{database:string;action:string;data?:unknown}[]=[]
 const fake={db(database:string){return {
  listCollections(filter:unknown){calls.push({database,action:'listCollections',data:filter});return {async toArray(){return [{name:'masked',type:'collection',options:{},info:{}}]}}},
  collection(entity:string){return {
   listIndexes(){return {async toArray(){return []}}},
   async insertMany(documents:unknown){calls.push({database,action:'insertMany',data:documents});return {insertedCount:1}}
  }}
 }}} as unknown as MongoClient
 const ops=new MongoOperations(fake)
 const operation={action:'mongo.maskedAppend' as const,sourceDatabase:'app',database:'test_db',entity:'masked',documents:['{"name":"masked-1"}'],confirmed:true as const}
 assert(mongoAdapter.writes(operation,true))
 await assert.rejects(ops.execute(operation,{writable:false,confirmed:false}),/READ_ONLY/)
 assert.equal(calls.length,0)
 await assert.rejects(ops.execute({...operation,database:'app'},{writable:true,confirmed:true}),/不同/)
 assert.equal(calls.length,0)
 const result=await ops.execute(operation,{writable:true,confirmed:true})
 assert.equal(result.affectedRows,1)
 assert(calls.every(c=>c.database==='test_db'))
 assert.deepEqual(calls.find(c=>c.action==='insertMany')?.data,[{name:'masked-1'}])
})
