import {test} from 'node:test'
import assert from 'node:assert/strict'
import {reviewNativeStructure} from '../src/main/operations/extended-sql-review'
import type {NativeMetadata} from '../src/main/operations/extended-sql-dialect'
import {adapterAllowsAction,adapterOperationWrites} from '../src/main/connections/adapters'
import {extendedSqlKinds} from '../src/shared/extended-sql'
import {validWorkbenchTab} from '../src/shared/workspace-recovery'
import {objectMenu} from '../src/shared/object-menu'
const meta:NativeMetadata={schema:"schema'1",entity:'items',tableType:'table',columns:[{name:'id',type:'BIGINT',nullable:false,generated:false,identity:false,comment:''}],primaryKeys:['id'],indexes:[{name:'idx',columns:['id'],definition:'',unique:true,primary:false}],writableMetadata:false}
test('B23 vendor summary explicitly leaves unverified constraint and generated metadata unavailable',async()=>{
 for(const kind of ['dm','gaussdb','yashandb'] as const){
  let queries=0
  const result=await reviewNativeStructure(kind,meta,async()=>{queries++;throw Error('unexpected detailed catalog')})
  assert.equal(queries,0);assert.equal(result.constraints.availability,'unavailable');assert.deepEqual(result.constraints.rows,[])
  assert.equal(result.indexes.availability,'summary');assert.deepEqual(result.fields.rows[0]?.slice(4),[null,null,null])
 }
})
test('B23 native review allowlist does not add write capabilities to any engine',()=>{
 for(const kind of extendedSqlKinds){
  const operation={action:'nativeSql.structureReview',database:'app',entity:'v'} as const
  assert(adapterAllowsAction(kind,operation.action));assert.equal(adapterOperationWrites(kind,operation,true),false)
  assert.equal(validWorkbenchTab(kind,'structure',true),'structure')
  assert(objectMenu(kind,{id:'v',label:'v',database:'app',entity:'v',kind:'view',readOnly:true},true).some(item=>item.action==='structure'))
 }
 for(const kind of ['mysql','mariadb','sqlite','clickhouse','mongodb','redis'] as const)assert.equal(adapterAllowsAction(kind,'nativeSql.structureReview'),false)
})
test('B23 Oracle and SQL Server metadata query plans bind the exact schema and preserve NULL values',async()=>{
 for(const kind of ['oracle','sqlserver'] as const){
  const plans:string[]=[]
  const result=await reviewNativeStructure(kind,meta,async(sql,parameters)=>{
   plans.push(sql);assert.deepEqual(parameters,[meta.schema,meta.entity]);assert(!sql.includes(meta.schema))
   const count=kind==='oracle'?(sql.includes('FROM all_indexes')?10:14):(sql.includes('FROM sys.indexes')?10:12)
   const columns=Array.from({length:count},(_,i)=>({name:String(i),type:'text'}))
   return {columns,rows:[Array.from({length:count},(_,i)=>i===0?'catalog value':null)]}
  })
  assert.equal(plans.length,2)
  assert.equal(result.indexes.availability,'native');assert.equal(result.constraints.availability,'native')
  assert.equal(result.indexes.rows[0]?.[1],null)
  assert.match(plans[0]!,kind==='oracle'?/all_indexes.*all_ind_columns/:/sys.indexes.*sys.index_columns/)
  assert.match(plans[1]!,kind==='oracle'?/all_constraints.*all_cons_columns/:/sys.key_constraints.*sys.foreign_key_columns/)
 }
})
