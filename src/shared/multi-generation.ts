import type {ForeignKeyReference} from './foreign-key'
import type {OperationResult,SqlRow} from './types'
import type {GenerationSettings} from './data-tool-profile'
import {restoreGeneration} from './data-tool-profile'
import {newSqlInsertFields} from './sql-insert-draft'
import {foreignAssignments,foreignPool} from './foreign-generation'
import {generateData} from './data-generation'
import {foreignKeyTuple} from './foreign-key'
const invalid=(msg='多表生成配置无效')=>Error('INVALID_INPUT: '+msg)
export interface GenerationTable{entity:string;rows:SqlRow[]}
export interface GenerationTarget{entity:string;references:ForeignKeyReference[]}
export interface GenerationInput extends GenerationTarget{structure:OperationResult;settings:GenerationSettings}
export function generationOrder(database:string,targets:GenerationTarget[]):string[]{
 if(!database||!Array.isArray(targets)||!targets.length||targets.length>10||targets.some(t=>!t||typeof t.entity!=='string'||!t.entity||t.entity.length>200)||new Set(targets.map(t=>t.entity.toLowerCase())).size!==targets.length)throw invalid()
 const names=new Set(targets.map(t=>t.entity)),remaining=new Map(targets.map(t=>[t.entity,new Set(t.references.filter(r=>r.database===database&&names.has(r.entity)&&r.entity!==t.entity).map(r=>r.entity))]))
 const order:string[]=[]
 while(remaining.size){
  const ready=[...remaining].filter(([,refs])=>refs.size===0).map(([name])=>name)
  if(!ready.length)throw invalid('存在循环外键依赖，无法自动确定生成顺序')
  for(const name of ready){order.push(name);remaining.delete(name);for(const deps of remaining.values())deps.delete(name)}
 }
 return order
}
export function validateGenerationOrder(database:string,targets:GenerationTarget[],order:string[]){
 generationOrder(database,targets)
 if(order.length!==targets.length||new Set(order).size!==order.length||targets.some(t=>!order.includes(t.entity)))throw invalid()
 for(const target of targets)for(const ref of target.references)if(ref.database===database&&ref.entity!==target.entity&&order.includes(ref.entity)&&order.indexOf(ref.entity)>order.indexOf(target.entity))throw invalid('父表必须先于子表生成')
}
export function validateGenerationBatch(tables:GenerationTable[]){
 if(!Array.isArray(tables)||!tables.length||tables.length>10||tables.some(t=>!t||typeof t.entity!=='string'||!t.entity||t.entity.length>200||!Array.isArray(t.rows)||!t.rows.length)||new Set(tables.map(t=>t.entity.toLowerCase())).size!==tables.length||tables.reduce((n,t)=>n+t.rows.length,0)>500||new TextEncoder().encode(JSON.stringify(tables)).length>2*1024*1024)throw invalid('多表生成每批最多 10 张表、500 条记录及 2 MiB')
 return tables
}
export async function previewGenerationTables(database:string,inputs:GenerationInput[],loadExisting:(ref:ForeignKeyReference)=>Promise<OperationResult>):Promise<GenerationTable[]>{
 const order=generationOrder(database,inputs),output:GenerationTable[]=[]
 if(inputs.reduce((n,t)=>n+t.settings.count,0)>500)throw invalid('多表生成每批最多 10 张表、500 条记录及 2 MiB')
 for(const entity of order){
  const input=inputs.find(t=>t.entity===entity)!
  if(!input.structure.objectCapabilities?.import||input.structure.truncated)throw invalid('多表生成仅支持 InnoDB 数据表')
  const fields=newSqlInsertFields(input.structure,input.structure.rows.map(r=>r.name??r.Field??''))
  const loaded=restoreGeneration(input.settings,fields,false,input.references)
  const pools=new Map<string,SqlRow[]>()
  for(const rule of loaded.foreign){
   const ref=input.references.find(r=>r.name===rule.reference)!
   const parent=ref.database===database&&ref.entity!==entity?output.find(t=>t.entity===ref.entity):undefined
   if(parent){
    // Parent values must be explicit in the reviewed batch; auto-increment
    // keys cannot be predicted. Do not silently substitute unrelated existing rows.
    const rows=parent.rows.map(row=>{try{return foreignKeyTuple(ref,row)}catch{throw invalid('关联父表生成规则必须明确提供被引用字段的值')}})
    const seen=new Set<string>()
    pools.set(ref.name,rows.filter(row=>{const key=JSON.stringify(ref.columns.map(c=>String(row[c])));if(seen.has(key))return false;seen.add(key);return true}))
   }else pools.set(ref.name,foreignPool(ref,await loadExisting(ref)))
  }
  const assigned=foreignAssignments(loaded.fields,input.references,loaded.foreign,pools,loaded.count)
  const batch=generateData(loaded.fields,loaded.rules,loaded.count,false,assigned)
  output.push({entity,rows:batch.sqlRows})
 }
 return validateGenerationBatch(output)
}
