import {validateDatabaseName,validateManagedCollection} from './database-admin'
import {newSqlInsertFields,prepareSqlInsert} from './sql-insert-draft'
import {validateSqlGenerated} from './data-generation'
import {sqlBinarySpec} from './sql-binary'
import type {OperationResult,SqlRow,SqlValue} from './types'
const invalid=(message='脱敏传输目标或数据无效')=>Error('INVALID_INPUT: '+message)
export function validateMaskTarget(kind:'mysql'|'mariadb'|'mongodb',sourceDatabase:string,database:string,entity:string){
 if(typeof sourceDatabase!=='string'||!sourceDatabase||sourceDatabase.length>200||/[\u0000-\u001f]/.test(sourceDatabase))throw invalid()
 const db=validateDatabaseName(kind,database)
 if(sourceDatabase.toLowerCase()===db.toLowerCase())throw invalid('脱敏传输必须使用不同的目标数据库')
 if(kind==='mongodb')validateManagedCollection(entity)
 else if(typeof entity!=='string'||!entity||entity!==entity.trim()||[...entity].length>64||/[\u0000-\u001f\u007f./\\]/.test(entity))throw invalid()
 return {database:db,entity}
}
const checkRecords=(rows:unknown):Record<string,unknown>[]=>{
 if(!Array.isArray(rows)||!rows.length||rows.length>500||new TextEncoder().encode(JSON.stringify(rows)).length>2*1024*1024)throw invalid()
 for(const row of rows){
  if(!row||typeof row!=='object'||Array.isArray(row)||!Object.keys(row).length||Object.keys(row).length>500||Object.keys(row).some(k=>!k||k.length>200||/[\u0000-\u001f]/.test(k)||['__proto__','constructor','prototype'].includes(k)))throw invalid()
 }
 return rows
}
export function maskedSqlPayload(rows:unknown):SqlRow[]{
 return checkRecords(rows).map(row=>{
  const output:SqlRow=Object.create(null)
  for(const [field,value] of Object.entries(row)){
   if(value!==null&&!['string','number','boolean'].includes(typeof value)||typeof value==='number'&&(!Number.isFinite(value)||Number.isInteger(value)&&!Number.isSafeInteger(value)))throw invalid('目标 SQL 表只接受可无损转换的标量字段')
   output[field]=value as SqlValue
  }
  return output
 })
}
export function maskedMongoPayload(rows:unknown):string[]{
 return checkRecords(rows).map(row=>{
  const text=JSON.stringify(row)
  if(new TextEncoder().encode(text).length>512*1024)throw invalid()
  return text
 })
}
/** Check the destination's freshly read column metadata. Never silently drop
 * an output field, overwrite existing records, or coerce a binary wrapper. */
export function prepareMaskedSqlRows(input:unknown,structure:OperationResult):SqlRow[]{
 if(!structure.objectCapabilities?.import||structure.truncated)throw invalid('目标必须是现有的 InnoDB 数据表')
 const fields=newSqlInsertFields(structure,structure.rows.map(r=>r.name??r.Field??''))
 const rows=maskedSqlPayload(input)
 return rows.map(row=>{
  const draft=fields.map(f=>({...f,mode:'default' as const,text:''}))
  for(const [name,value] of Object.entries(row)){
   const field=draft.find(f=>f.name===name&&!f.generated)
   if(!field)throw invalid('目标字段不存在或不可写：'+name)
   if(value===null){if(!field.nullable)throw invalid('字段不允许 NULL：'+name);Object.assign(field,{mode:'null',text:''});continue}
   if(sqlBinarySpec(field.type))throw invalid('目标 SQL 表只接受可无损转换的标量字段')
   const numeric=/^(?:TINYINT|SMALLINT|MEDIUMINT|INT|INTEGER|BIGINT|YEAR|DECIMAL|NUMERIC|FIXED|FLOAT|DOUBLE|REAL)\b/i.test(field.type)
   const text=typeof value==='boolean'&&numeric?(value?'1':'0'):String(value)
   validateSqlGenerated(field.type,text)
   Object.assign(field,{mode:'value',text})
  }
  return prepareSqlInsert(draft)
 })
}
