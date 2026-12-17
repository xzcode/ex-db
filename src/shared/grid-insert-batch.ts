import type {DatabaseKind,OperationResult,SqlRow,SqlInsertBatchRow} from './types'
import {isExtendedSql} from './extended-sql'
import {nativeSqlScalarType} from './extended-sql-values'
import {newSqlInsertFields,prepareSqlInsert,type InsertField} from './sql-insert-draft'
import {newMongoInsertFields,prepareMongoInsert,restoreMongoInsert} from './mongo-grid-draft'
import {prepareSqlBinaryInsert,sqlBinarySpec,sqlBinaryDraftText,validateSqlBinary} from './sql-binary'
import {canSafelyEditMongoDocument} from './bson-editor'
export const INSERT_BATCH_LIMIT=100
const bad=()=>Error('GRID_INSERT: 新增草稿或原始记录不完整')
export const cloneInsertFields=(fields:InsertField[])=>fields.map(f=>({...f}))
export function duplicateInsertDraft(result:OperationResult,structure:OperationResult|null,kind:DatabaseKind,keys:string[],row:number):InsertField[]{
 if(!Number.isInteger(row)||row<0||!result.rows[row])throw bad()
 if(kind==='mongodb'){
  const doc=result.documents?.[row]
  if(!doc||!result.bsonTypes?.[row]||!canSafelyEditMongoDocument(doc,result.bsonTypes[row]))throw bad()
  return restoreMongoInsert(result,doc,true)
 }
 if(!['mysql','mariadb','sqlite'].includes(kind)&&!isExtendedSql(kind)||!structure||structure.truncated)throw bad()
 const fields=newSqlInsertFields(structure,structure.rows.map(c=>c.name||c.Field),kind)
 const scalar=result.binaryRowOriginals?.[row]??result.rawRows?.[row],binary=result.binaryCells?.[row]||{}
 if(!scalar)throw bad()
 for(const f of fields){
  if(f.generated||f.automatic||keys.includes(f.name))continue
  if(isExtendedSql(kind)&&(!nativeSqlScalarType(kind,f.type)||Object.hasOwn(binary,f.name)))throw bad()
  if(Object.hasOwn(binary,f.name)){
   if(!sqlBinarySpec(f.type)||Object.hasOwn(scalar,f.name))throw bad()
   f.mode='value';f.text=sqlBinaryDraftText(validateSqlBinary(f.type,binary[f.name]!))
  }else{
   if(!Object.hasOwn(scalar,f.name)||scalar[f.name]===undefined)throw bad()
   const value=scalar[f.name]
   if(value===null){if(!f.nullable)throw bad();f.mode='null'}
   else if(sqlBinarySpec(f.type))throw bad()
   else{f.mode='value';f.text=String(value)}
  }
 }
 return fields
}
export function duplicateNewDraft(fields:InsertField[],kind:DatabaseKind,keys:string[]):InsertField[]{
 return cloneInsertFields(fields).map(f=>f.generated||f.automatic||keys.includes(f.name)||kind==='mongodb'&&f.name==='_id'?{...f,mode:'default',text:''}:f)
}
export type PreparedInsertBatch={kind:'sql';rows:SqlInsertBatchRow[]}|{kind:'mongo';documents:string[]}
export function prepareInsertBatch(drafts:InsertField[][],kind:DatabaseKind):PreparedInsertBatch{
 if(!Array.isArray(drafts)||!drafts.length||drafts.length>INSERT_BATCH_LIMIT)throw bad()
 const result:PreparedInsertBatch=kind==='mongodb'?{kind:'mongo',documents:[]}:['mysql','mariadb','sqlite'].includes(kind)||isExtendedSql(kind)?{kind:'sql',rows:[]}:neverKind()
 for(let i=0;i<drafts.length;i++){
  try{
   const fields=drafts[i]!
   if(!Array.isArray(fields)||fields.length>500)throw bad()
   if(result.kind==='mongo')result.documents.push(prepareMongoInsert(fields))
   else result.rows.push(kind==='sqlite'||isExtendedSql(kind)?{values:prepareSqlInsert(fields.map(f=>isExtendedSql(kind)?{...f,databaseKind:kind}:f)),binaryValues:{}}:prepareSqlBinaryInsert(fields))
  }catch(e){throw Error('GRID_INSERT: #'+(i+1)+' · '+(e instanceof Error?e.message:'Invalid row'))}
 }
 if(new TextEncoder().encode(JSON.stringify(result)).length>2*1024*1024)throw Error('GRID_INSERT: 新增批次超过 2 MiB')
 return result
}
function neverKind():never{throw bad()}
