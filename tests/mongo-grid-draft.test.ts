import {test} from 'node:test'
import assert from 'node:assert/strict'
import {newMongoInsertFields,newMongoInsertField,prepareMongoInsert,restoreMongoInsert,mongoGridValue,restoreMongoGridDraft} from '../src/shared/mongo-grid-draft'
import {prepareGridEdits} from '../src/shared/grid-edit'
import type {OperationResult} from '../src/shared/types'
const metadata={type:'Document' as const,children:{_id:'ObjectId' as const,name:'String' as const,score:'Int64' as const}}
const original='{"_id":{"$oid":"64b000000000000000000001"},"name":"Ada","score":{"$numberLong":"9007199254740993"}}'
const result:OperationResult={columns:['_id','name','score','optional'],rows:[{_id:'id',name:'Ada',score:'9007199254740993'}],documents:[original],bsonTypes:[metadata]}
test('Mongo inline insert omits unset fields and generated _id, preserves explicit null, empty, Int64 and arbitrary fields',()=>{
 const fields=newMongoInsertFields(result)
 assert.equal(fields.find(f=>f.name==='score')?.bsonType,'Int64')
 Object.assign(fields.find(f=>f.name==='name')!,{mode:'value',text:''})
 Object.assign(fields.find(f=>f.name==='score')!,{mode:'value',text:'9223372036854775807'})
 Object.assign(fields.find(f=>f.name==='optional')!,{mode:'null'})
 fields.push({...newMongoInsertField('extra','Array'),mode:'value',text:'[Long("9007199254740993"), null]'})
 assert.deepEqual(JSON.parse(prepareMongoInsert(fields)),{name:'',score:{$numberLong:'9223372036854775807'},optional:null,extra:[{$numberLong:'9007199254740993'},null]})
 assert.equal(prepareMongoInsert(newMongoInsertFields({columns:[],rows:[]})),'{}')
 assert.throws(()=>newMongoInsertField('__proto__'))
 assert.throws(()=>mongoGridValue('EJSON','9007199254740993'))
})
test('Mongo type conversions use exact BSON values and never execute code',()=>{
 assert.deepEqual(mongoGridValue('Object ID','64b000000000000000000001'),{$oid:'64b000000000000000000001'})
 assert.deepEqual(mongoGridValue('Int32','2147483647'),{$numberInt:'2147483647'})
 assert.throws(()=>mongoGridValue('Int32','2147483648'))
 assert.deepEqual(mongoGridValue('Decimal128','12345678901234567890.12345678'),{$numberDecimal:'12345678901234567890.12345678'})
 assert.deepEqual(mongoGridValue('UUID','00000000-0000-0000-0000-000000000000'),{$binary:{base64:'AAAAAAAAAAAAAAAAAAAAAA==',subType:'04'}})
 assert.deepEqual(mongoGridValue('Function','AA=='),{$binary:{base64:'AA==',subType:'01'}})
 assert.deepEqual(mongoGridValue('User','AA=='),{$binary:{base64:'AA==',subType:'80'}})
 assert.deepEqual(mongoGridValue('Code','return 1'),{$code:'return 1'})
 assert.throws(()=>mongoGridValue('Array','{}'))
 assert.throws(()=>mongoGridValue('Document','[]'))
})
test('Mongo duplicate and draft recovery preserve exact values; duplicate omits identity',()=>{
 const fields=restoreMongoInsert(result,original,true)
 assert.deepEqual(JSON.parse(prepareMongoInsert(fields)),{name:'Ada',score:{$numberLong:'9007199254740993'}})
 assert.equal(prepareMongoInsert(restoreMongoGridDraft(JSON.parse(JSON.stringify(fields)))),prepareMongoInsert(fields))
 assert.throws(()=>restoreMongoGridDraft([{name:'x',bsonType:'Bogus',mode:'value',text:'a'}]))
})
test('Mongo context actions stage unset, explicit null and typed values using optimistic document replacement',()=>{
 const edits=prepareGridEdits(result,null,'mongodb',[],[{row:0,field:'name',text:'MISSING',format:'unset'},{row:0,field:'score',text:'"string"',format:'ejson'},{row:0,field:'optional',text:'NULL',format:'null'}])
 assert.equal(edits.mongoEdits[0]?.original,original)
 assert.deepEqual(JSON.parse(edits.mongoEdits[0]!.document),{_id:{$oid:'64b000000000000000000001'},score:'string',optional:null})
 assert.throws(()=>prepareGridEdits(result,null,'mongodb',[],[{row:0,field:'_id',text:'NULL',format:'null'}]))
})
test('SQL context actions honor nullability and only use empty-string on text columns',()=>{
 const r:OperationResult={columns:['id','name','count'],rows:[{id:'1',name:'NULL',count:'7'}],rawRows:[{id:'1',name:null,count:'7'}]}
 const structure:OperationResult={columns:['name'],rows:[{name:'id',type:'BIGINT',nullable:'false'},{name:'name',type:'VARCHAR(100)',nullable:'true'},{name:'count',type:'INT',nullable:'false'}]}
 assert.deepEqual({...prepareGridEdits(r,structure,'mysql',['id'],[{row:0,field:'name',text:'',format:'empty'}]).sqlEdits[0]?.changes},{name:''})
 assert.throws(()=>prepareGridEdits(r,structure,'mysql',['id'],[{row:0,field:'count',text:'NULL',format:'null'}]))
 assert.throws(()=>prepareGridEdits(r,structure,'mysql',['id'],[{row:0,field:'count',text:'',format:'empty'}]))
})
