import {test} from 'node:test'
import assert from 'node:assert/strict'
import {newSqlInsertFields,prepareSqlInsert,restoreSqlInsert} from '../src/shared/sql-insert-draft'
import type {OperationResult} from '../src/shared/types'
const rows=[
 {name:'id',type:'BIGINT UNSIGNED',nullable:'false',extra:'auto_increment',hasDefault:'false'},
 {name:'name',type:'VARCHAR(100)',nullable:'false',extra:'',hasDefault:'false'},
 {name:'note',type:'VARCHAR(100)',nullable:'true',extra:'',hasDefault:'true',default:''},
 {name:'amount',type:'DECIMAL(30,8)',nullable:'true',extra:'',hasDefault:'false'},
 {name:'time',type:'DATETIME(6)',nullable:'true',extra:'DEFAULT_GENERATED',hasDefault:'true',default:'CURRENT_TIMESTAMP(6)'},
 {name:'calculated',type:'INT',nullable:'true',extra:'VIRTUAL GENERATED',hasDefault:'false'}
]
const schema:OperationResult={columns:Object.keys(rows[0]!),rows}
const fields=()=>newSqlInsertFields(schema,rows.map(r=>r.name))
test('SQL insert separates omitted default, explicit NULL, and empty string; generated columns stay omitted',()=>{
 const f=fields()
 assert.equal(f[0]!.automatic,true);assert.equal(f[1]!.required,true);assert.equal(f[4]!.generated,false)
 assert.throws(()=>prepareSqlInsert(f),/name/)
 restoreSqlInsert(f,{name:'',note:null,amount:'12345678901234567890.12345678'})
 assert.deepEqual({...prepareSqlInsert(f)},{name:'',note:null,amount:'12345678901234567890.12345678'})
 f[5]!.mode='value';f[5]!.text='2';assert.throws(()=>prepareSqlInsert(f),/生成列/)
})
test('SQL insert preserves exact explicit primary key and temporal values, rejects invalid numbers and NULL',()=>{
 const f=restoreSqlInsert(fields(),{id:'18446744073709551615',name:'Ada',time:'2026-12-08 10:14:00.123456'})
 assert.deepEqual({...prepareSqlInsert(f)},{id:'18446744073709551615',name:'Ada',time:'2026-12-08 10:14:00.123456'})
 f[3]!.mode='value';f[3]!.text='abc';assert.throws(()=>prepareSqlInsert(f))
 f[3]!.mode='default';f[1]!.mode='null';assert.throws(()=>prepareSqlInsert(f),/NULL/)
})
test('all-default insert and invalid schema/recovery are explicit',()=>{
 const f=newSqlInsertFields({columns:['name'],rows:[{name:'id',type:'BIGINT',nullable:'false',extra:'auto_increment'}]},['id'])
 assert.deepEqual({...prepareSqlInsert(f)},{})
 assert.throws(()=>newSqlInsertFields(schema,['missing']),/无法读取/)
 assert.throws(()=>restoreSqlInsert(fields(),{missing:'x'}),/INVALID_RECOVERY/)
 assert.throws(()=>newSqlInsertFields({...schema,truncated:true},['id']),/LIMIT_EXCEEDED/)
})
