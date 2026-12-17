import type {DatabaseKind,OperationResult,SqlGridDelete,SqlRow} from './types'
import {isExtendedSql} from './extended-sql'
import {parseBsonDocument} from './bson-display'
import {canSafelyEditMongoDocument} from './bson-editor'

export const GRID_DELETE_LIMIT=100
export const GRID_DELETE_BYTES=2*1024*1024
export type GridDeleteSelection={kind:'sql';edits:SqlGridDelete[];identities:string[]}|{kind:'mongo';originals:string[];identities:string[]}
const invalid=()=>Error('GRID_DELETE: 仅可删除具备完整原始值及唯一标识的记录')
const scalar=(value:unknown)=>value===null||typeof value==='string'||typeof value==='boolean'||typeof value==='number'&&Number.isFinite(value)&&(!Number.isInteger(value)||Number.isSafeInteger(value))
export function gridDeleteRow(result:OperationResult,structure:OperationResult|null,kind:DatabaseKind,keys:string[],row:number):{identity:string;original:string|SqlGridDelete}|undefined{
 if(!Number.isInteger(row)||row<0||!result.rows[row])return
 if(kind==='mongodb'){
  const original=result.documents?.[row],meta=result.bsonTypes?.[row]
  if(!original||!meta||!canSafelyEditMongoDocument(original,meta))return
  const doc=parseBsonDocument(original)
  if(!doc||!Object.hasOwn(doc,'_id'))return
  return {identity:JSON.stringify(doc._id),original}
 }
 if(result.queryReadOnly===true||!['mysql','mariadb','sqlite'].includes(kind)&&!isExtendedSql(kind)||!keys.length||!structure||structure.truncated||structure.objectCapabilities?.delete===false)return
 const original=result.rawRows?.[row],columns=structure.rows.map(c=>c.name||c.Field)
 if(!original||columns.length!==Object.keys(original).length||columns.some(c=>!c||!Object.hasOwn(original,c))||Object.values(original).some(v=>!scalar(v))||keys.some(k=>!Object.hasOwn(original,k)||original[k]===null||original[k]===undefined))return
 const key=Object.fromEntries(keys.map(k=>[k,original[k]!])) as SqlRow
 return {identity:JSON.stringify(key),original:{key,original:{...original}}}
}
export function prepareGridDelete(result:OperationResult,structure:OperationResult|null,kind:DatabaseKind,keys:string[],indices:number[]):GridDeleteSelection{
 if(!Array.isArray(indices)||!indices.length||indices.length>GRID_DELETE_LIMIT||new Set(indices).size!==indices.length)throw invalid()
 const selected=[...indices].sort((a,b)=>a-b).map(row=>{const record=gridDeleteRow(result,structure,kind,keys,row);if(!record)throw invalid();return record})
 const identities=selected.map(row=>row.identity)
 if(new Set(identities).size!==identities.length)throw invalid()
 const originals=selected.map(row=>row.original)
 if(new TextEncoder().encode(JSON.stringify(originals)).length>GRID_DELETE_BYTES)throw Error('GRID_DELETE: 单批删除最多 100 条记录及 2 MiB 原始值')
 return kind==='mongodb'?{kind:'mongo',originals:originals as string[],identities}:{kind:'sql',edits:originals as SqlGridDelete[],identities}
}
export function gridDeleteOutcomes(total:number,report:OperationResult['gridBatch']|undefined){
 if(!report||report.total!==total||!Number.isInteger(report.completed)||report.completed<0||report.completed>total||(!report.failed&&report.completed!==total||report.failed&&report.completed===total))return Array.from({length:total},()=> 'unknown' as const)
 return Array.from({length:total},(_,i)=>i<report.completed?'deleted' as const:i===report.completed?(report.uncertain?'unknown' as const:'conflict' as const):'not-run' as const)
}
