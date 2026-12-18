import {validateSqlEditValue} from './sql-edit-validation'
import type {MongoGridType} from './mongo-grid-draft'
import type {DatabaseKind,OperationResult,SqlRow,SqlValue} from './types'
import {isExtendedSql} from './extended-sql'
import {nativeSqlCellValue} from './extended-sql-values'
import {sqlEditorType,validateSqlChoice} from './sql-choice'
import {sqlCellValue} from './grid-edit'
import {validateSqlTemporal,sqlTemporalKind} from './sql-temporal'

export type InsertMode='default'|'value'|'null'
export interface InsertField {name:string;type:string;nullable:boolean;generated:boolean;automatic:boolean;required:boolean;defaultValue?:string;mode:InsertMode;text:string;bsonType?:MongoGridType;databaseKind?:DatabaseKind}
export function newSqlInsertFields(structure:OperationResult,columns:string[],kind:DatabaseKind='mysql'):InsertField[]{
 if(structure.truncated)throw Error('LIMIT_EXCEEDED: 表字段过多，不能安全编辑')
 if(!structure.rows.length)throw Error('INVALID_INPUT: 无法读取目标字段')
 const rows=structure.rows
 const fields=columns.map(name=>{
  const row=rows.find(r=>(r.name??r.Field)===name)
  if(!row)throw Error('INVALID_INPUT: 无法读取目标字段')
  const type=sqlEditorType(String(row.type??row.Type??''))
  if(!type)throw Error('INVALID_INPUT: 无法读取目标字段')
  const extra=String(row.extra??row.Extra??'')
  const nullable=!['false','no','0'].includes(String(row.nullable??row.Null??'').toLowerCase())
  const automatic=/\bAUTO_INCREMENT\b|\bIDENTITY\b|\bSERIAL\b/i.test(extra)
  const generated=/\b(?:VIRTUAL|STORED|PERSISTENT) GENERATED\b|GENERATED\/HIDDEN|\bHIDDEN\b/i.test(extra)||isExtendedSql(kind)&&/\b(?:GENERATED|IDENTITY|COMPUTED)\b/i.test(extra)
  const hasDefault=String(row.hasDefault)==='true'
  const defaultValue=hasDefault?String(row.default??''):undefined
  const required=!nullable&&!automatic&&!generated&&!hasDefault
  return {name,type,nullable,generated,automatic,required,defaultValue,mode:'default' as const,text:'',...(isExtendedSql(kind)?{databaseKind:kind}:{})}
 })
 if(!fields.length||fields.length>500||new Set(fields.map(f=>f.name)).size!==fields.length)throw Error('INVALID_INPUT: 无法读取目标字段')
 return fields
}
export function prepareSqlInsert(fields:InsertField[]):SqlRow{
 const out:SqlRow=Object.create(null),seen=new Set<string>()
 for(const field of fields){
  const {name,type,mode,text,generated,nullable,required}=field
  if(!name||['__proto__','constructor','prototype'].includes(name)||seen.has(name))throw Error('INVALID_INPUT: 数据包含不属于该表的字段')
  seen.add(name)
  if(!['default','value','null'].includes(mode))throw Error('INVALID_INPUT: 数据包含不属于该表的字段')
  if(generated){if(mode!=='default')throw Error('INVALID_INPUT: 不可手动修改生成列');continue}
  if(mode==='default'){if(required)throw Error('请填写必填字段：'+name);continue}
  if(mode==='null'){if(!nullable)throw Error('字段不允许 NULL：'+name);out[name]=null;continue}
  if(isExtendedSql(field.databaseKind)){out[name]=nativeSqlCellValue(field.databaseKind,type,text);continue}
  validateSqlEditValue(type,text)
  let value:SqlValue
  if(/^\s*(?:enum|set)\s*\(/i.test(type))value=validateSqlChoice(type,text)
  else if(sqlTemporalKind(type))value=validateSqlTemporal(type,text.trim())
  else if(/^(?:TINYINT|SMALLINT|MEDIUMINT|INT|INTEGER|BIGINT|YEAR|DECIMAL|NUMERIC|FIXED|FLOAT|DOUBLE|REAL)\b/i.test(type))value=sqlCellValue('mysql',type,text,'')
  else if(/^JSON\b/i.test(type)){JSON.parse(text);value=text}
  else if(/^(?:BINARY|VARBINARY|TINYBLOB|BLOB|MEDIUMBLOB|LONGBLOB|BIT|GEOMETRY|POINT|LINESTRING|POLYGON|MULTI|GEOMETRYCOLLECTION)\b/i.test(type))throw Error('此字段类型请使用 SQL 编辑器：'+name)
  else value=text
  out[name]=value
 }
 return out
}
/** Older recovery records stored a JSON object. Restore only its explicit
 * values into the current schema, preserving omitted/default/null distinctions. */
export function restoreSqlInsert(fields:InsertField[],values:SqlRow){
 for(const [name,value] of Object.entries(values)){
  const field=fields.find(f=>f.name===name&&!f.generated)
  if(!field)throw Error('INVALID_RECOVERY: 查询草稿参数无效')
  field.mode=value===null?'null':'value'
  field.text=value===null?'':String(value)
 }
 return fields
}
