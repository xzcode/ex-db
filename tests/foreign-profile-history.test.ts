import test from 'node:test'
import assert from 'node:assert/strict'
import {foreignKeyReferences,foreignKeyTuple,foreignKeyFilter} from '../src/shared/foreign-key'
import {compileMysqlFilter} from '../src/shared/browse-filter'
import {profileColumn,compareExactDecimal} from '../src/shared/data-profile'
import {appendGridHistory} from '../src/shared/grid-history'
import type {OperationResult} from '../src/shared/types'
test('foreign key metadata groups complete composite keys in declared order, not display order',()=>{
 const rows=[{CONSTRAINT_NAME:'fk',COLUMN_NAME:'owner_id',REFERENCED_TABLE_SCHEMA:'app',REFERENCED_TABLE_NAME:'owners',REFERENCED_COLUMN_NAME:'code',ORDINAL_POSITION:2},{CONSTRAINT_NAME:'fk',COLUMN_NAME:'tenant_id',REFERENCED_TABLE_SCHEMA:'app',REFERENCED_TABLE_NAME:'owners',REFERENCED_COLUMN_NAME:'tenant',ORDINAL_POSITION:1}]
 const [ref]=foreignKeyReferences(rows)
 assert.deepEqual(ref,{name:'fk',database:'app',entity:'owners',columns:['tenant_id','owner_id'],parentColumns:['tenant','code']})
 assert.deepEqual({...foreignKeyTuple(ref!,{tenant:'4',code:'9007199254740993'})},{tenant_id:'4',owner_id:'9007199254740993'})
 assert.throws(()=>foreignKeyTuple(ref!,{tenant:'4',code:null}))
 assert.throws(()=>foreignKeyTuple(ref!,{tenant:'4'}))
 assert.deepEqual(foreignKeyReferences([rows[0]!]),[])
 const filter=foreignKeyFilter(ref!,'label',"x%' OR 1=1",'VARCHAR','label',-1)
 const compiled=compileMysqlFilter('app','owners',filter)
 assert.deepEqual(compiled.parameters,["%x!%' OR 1=1%"])
 assert.match(compiled.sql,/ORDER BY \x60label\x60 DESC, \x60tenant\x60 ASC, \x60code\x60 ASC/)
 assert.throws(()=>foreignKeyFilter(ref!,'code','1 OR 1=1','BIGINT','code',1))
 assert.match(compileMysqlFilter('app','owners',foreignKeyFilter(ref!,'code','9007199254740993','BIGINT','code',1)).sql,/9007199254740993/)
})
test('column profile distinguishes true null, missing, unknown and BSON type identity',()=>{
 const result:OperationResult={columns:['v'],rows:[{v:'7'},{v:'7'},{v:'NULL'},{},{v:''},{v:'7'},{}],documents:['{"v":{"$numberInt":"7"}}','{"v":"7"}','{"v":null}','{}','{"v":""}','{"v":{"$numberInt":"7"}}','{}'],bsonTypes:[{type:'Document',children:{v:'Int32'}},{type:'Document',children:{v:'String'}},{type:'Document',children:{v:'Null'}},{type:'Document',children:{}},{type:'Document',children:{v:'String'}},{type:'Document',children:{v:'Int32'}}]}
 const p=profileColumn(result,'v',true)
 assert.deepEqual([p.rows,p.nonNull,p.nulls,p.missing,p.unknown,p.empty,p.distinct,p.unique],[7,4,1,1,1,1,3,2])
 assert.equal(p.frequencies[0]?.count,2)
 assert.equal(p.min,undefined)
})
test('column profile retains exact decimal bounds and does not count truncated previews',()=>{
 const result:OperationResult={columns:['amount'],rows:[{amount:'1'},{amount:'2'},{amount:'NULL'}],rawRows:[{amount:'9007199254740993.00000001'},{amount:'9007199254740993.00000002'},{amount:null}]}
 const p=profileColumn(result,'amount',false,'DECIMAL(30,8)')
 assert.equal(p.min,'9007199254740993.00000001');assert.equal(p.max,'9007199254740993.00000002')
 assert.equal(compareExactDecimal('-1e20','-2e19'),-1)
 assert.equal(compareExactDecimal('10.00','1e1'),0)
 assert.equal(compareExactDecimal('0.0001','0.001'),-1)
 const unknown=profileColumn({columns:['a'],rows:[{a:'x'}]},'a',false)
 assert.equal(unknown.unknown,1);assert.equal(unknown.distinct,0)
})
test('data editor history is bounded and distinguishes success, failure and partial writes',()=>{
 const result:OperationResult={columns:[],rows:[],sqlTrace:[{sql:'UPDATE t SET v=?',parameterCount:1,status:'success',durationMs:2}]}
 let entries=appendGridHistory([],'mysql.updateBatch','db.t',0,result)
 assert.equal(entries[0]?.statements[0]?.parameterCount,1)
 entries=appendGridHistory(entries,'mongo.insert','db.c',0,undefined,'PARTIAL_WRITE: fixture')
 assert.equal(entries[0]?.status,'partial')
 for(let i=0;i<210;i++)entries=appendGridHistory(entries,'mysql.browse','db.t',0,result)
 assert.equal(entries.length,200)
 assert.equal(appendGridHistory(entries,'mysql.query','db',0,result),entries)
})
