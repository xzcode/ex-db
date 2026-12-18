import {foreignKeyTuple,type ForeignKeyReference} from './foreign-key'
import {randomInteger,generationModesFor,validateSqlGenerated} from './data-generation'
import type {ForeignRule} from './data-tool-profile'
import type {InsertField} from './sql-insert-draft'
import type {OperationResult,SqlRow} from './types'
const invalid=(message='外键生成规则或关联记录无效')=>Error('INVALID_INPUT: '+message)
export function eligibleForeignReferences(fields:InsertField[],refs:ForeignKeyReference[]){
 return refs.filter(r=>r.columns.length&&r.columns.length===r.parentColumns.length&&r.columns.every(name=>{
  const f=fields.find(f=>f.name===name)
  return !!f&&!f.generated&&generationModesFor(f,false).includes('constant')
 }))
}
/** Preserve a full composite tuple from a single parent row. Only bounded
 * exact originals are used; a rendered preview or binary key is never used. */
export function foreignPool(reference:ForeignKeyReference,result:OperationResult):SqlRow[]{
 const seen=new Set<string>(),pool:SqlRow[]=[]
 for(let i=0;i<result.rows.length;i++){
  const source=result.binaryRowOriginals?.[i]??result.rawRows?.[i]
  if(!source||reference.parentColumns.some(key=>result.binaryCells?.[i]?.[key]!==undefined))continue
  let row:SqlRow
  try{row=foreignKeyTuple(reference,source)}catch{continue}
  const key=JSON.stringify(reference.columns.map(c=>String(row[c])))
  if(!seen.has(key)){seen.add(key);pool.push(row)}
 }
 return pool
}
export function foreignAssignments(fields:InsertField[],refs:ForeignKeyReference[],rules:ForeignRule[],pools:ReadonlyMap<string,SqlRow[]>,count:number):Record<string,string>[]{
 if(!Number.isInteger(count)||count<1||count>500)throw invalid()
 const eligible=eligibleForeignReferences(fields,refs),used=new Set<string>()
 const output:Record<string,string>[]=Array.from({length:count},()=>Object.create(null))
 for(const rule of rules){
  const ref=eligible.find(r=>r.name===rule.reference),pool=pools.get(rule.reference)
  if(!ref||!pool?.length||pool.length>500||!['random','unique','cycle'].includes(rule.mode)||ref.columns.some(c=>used.has(c)))throw invalid()
  if(rule.mode==='unique'&&count>pool.length)throw invalid('关联记录数量不足，无法无重复生成')
  const candidates=[...pool]
  if(rule.mode==='unique')for(let i=candidates.length-1;i>0;i--){const j=Number(randomInteger(0n,BigInt(i)));[candidates[i],candidates[j]]=[candidates[j]!,candidates[i]!]}
  for(let i=0;i<count;i++){
   const row=candidates[rule.mode==='random'?Number(randomInteger(0n,BigInt(candidates.length-1))):i%candidates.length]!
   for(const name of ref.columns){
    const field=fields.find(f=>f.name===name)!,v=row[name]
    if(!Object.hasOwn(row,name)||v===null||v===undefined)throw invalid()
    output[i]![name]=validateSqlGenerated(field.type,String(v))
   }
  }
  ref.columns.forEach(c=>used.add(c))
 }
 return output
}
