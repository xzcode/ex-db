import assert from 'node:assert/strict'
import test from 'node:test'
import {generationOrder,validateGenerationOrder,previewGenerationTables,validateGenerationBatch} from '../src/shared/multi-generation'
import {generationSettings} from '../src/shared/data-tool-profile'
import {newSqlInsertFields} from '../src/shared/sql-insert-draft'
import type {OperationResult} from '../src/shared/types'
import type {ForeignKeyReference} from '../src/shared/foreign-key'
const capabilities={insert:true,update:true,delete:true,import:true,transactional:true}
const parent:OperationResult={columns:[],rows:[{name:'tenant',type:'BIGINT',nullable:'false'},{name:'code',type:'BIGINT',nullable:'false'},{name:'label',type:'VARCHAR(100)',nullable:'false'}],objectCapabilities:capabilities}
const child:OperationResult={columns:[],rows:[{name:'id',type:'BIGINT',nullable:'false',extra:'auto_increment'},{name:'name',type:'VARCHAR(100)',nullable:'false'},{name:'tenant_id',type:'BIGINT',nullable:'false'},{name:'owner_id',type:'BIGINT',nullable:'false'}],objectCapabilities:capabilities}
const f=(s:OperationResult)=>newSqlInsertFields(s,s.rows.map(r=>r.name!))
const ref:ForeignKeyReference={name:'fk_owner',database:'app',entity:'owners',columns:['tenant_id','owner_id'],parentColumns:['tenant','code']}
const p={entity:'owners',structure:parent,references:[],settings:generationSettings(f(parent),{tenant:{mode:'sequence',a:'42',b:'1'},code:{mode:'sequence',a:'9007199254740993',b:'1'},label:{mode:'text',a:'Parent ',b:''}},2,[])}
const c={entity:'users',structure:child,references:[ref],settings:generationSettings(f(child),{name:{mode:'name',a:'',b:''}},3,[{reference:ref.name,mode:'cycle'}])}
test('multi-table preview orders parent before child and references the reviewed generated composite tuple',async()=>{
 assert.deepEqual(generationOrder('app',[c,p]),['owners','users'])
 assert.throws(()=>validateGenerationOrder('app',[c,p],['users','owners']),/父表/)
 const preview=await previewGenerationTables('app',[c,p],async()=>{throw Error('should not fetch existing rows')})
 assert.deepEqual(preview.map(t=>t.entity),['owners','users'])
 assert.deepEqual(preview[1]!.rows.map(r=>[r.tenant_id,r.owner_id]),[['42','9007199254740993'],['43','9007199254740994'],['42','9007199254740993']])
 const cycle={...p,references:[{...ref,entity:'users'}]}
 assert.throws(()=>generationOrder('app',[c,cycle]),/循环/)
 assert.throws(()=>validateGenerationBatch([{entity:'users',rows:Array.from({length:501},()=>({id:1}))}]))
 const missing={...p,structure:{...parent,rows:parent.rows.map(r=>r.name==='code'?{...r,extra:'auto_increment'}:r)},settings:generationSettings(f({...parent,rows:parent.rows.map(r=>r.name==='code'?{...r,extra:'auto_increment'}:r)}),{tenant:{mode:'sequence',a:'42',b:'1'},label:{mode:'text',a:'Parent ',b:''}},2,[])}
 await assert.rejects(previewGenerationTables('app',[c,missing],async()=>({columns:[],rows:[]})),/明确提供/)
})
test('multi-table preview can use existing parent rows if that table is not in the batch',async()=>{
 const output=await previewGenerationTables('app',[c],async r=>{assert.equal(r.name,ref.name);return {columns:['tenant','code'],rows:[{tenant:'7',code:'8'}],rawRows:[{tenant:'7',code:'8'}]}})
 assert.equal(output[0]!.rows[0]!.owner_id,'8')
})
