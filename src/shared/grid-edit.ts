import {validateSqlEditValue} from './sql-edit-validation'
import {isExtendedSql} from './extended-sql'
import {nativeSqlCellValue,nativeSqlScalarType} from './extended-sql-values'
import {sqlMixedOriginal,sqlBinaryOriginal,parseSqlBinaryDraft,type SqlMixedEdit} from './sql-binary'
import {sqlChoiceSpec,validateSqlChoice,sqlEditorType} from './sql-choice'
import {sqlTemporalKind,validateSqlTemporal} from './sql-temporal'
import type {DatabaseKind,OperationResult,SqlValue,SqlRow,SqlGridEdit,MongoGridEdit} from './types'
import {parseBsonDocument} from './bson-display'
import {childType,typeName} from './bson-types'
import {parseMongoDocumentEditor,canSafelyEditMongoDocument} from './bson-editor'

export interface CellDraft {row:number;field:string;text:string;format?:'ejson'|'extended'|'null'|'empty'|'unset'|'binary'}
export interface CellSpec {type:string;text:string}
const own=(value:unknown,key:string):unknown=>value&&typeof value==='object'&&Object.hasOwn(value,key)?(value as Record<string,unknown>)[key]:undefined
const numericWrappers:Record<string,string>={Int32:'$numberInt',Int64:'$numberLong',Double:'$numberDouble',Decimal128:'$numberDecimal',ObjectId:'$oid'}
export const cellDraftKey=(row:number,field:string)=>JSON.stringify([row,field])
const safeField=(field:string)=>!!field&&field.length<=200&&!['__proto__','constructor','prototype'].includes(field)&&!field.includes('\0')
const inlineText=(text:string)=>text.length<=4096&&!/[\r\n\t\0]/.test(text)
function protectedSqlColumn(kind:DatabaseKind,column:Record<string,string>){
 const extra=column.extra||column.Extra||''
 return /\b(?:VIRTUAL|STORED|PERSISTENT) GENERATED\b|HIDDEN/i.test(extra)||isExtendedSql(kind)&&/\b(?:GENERATED|IDENTITY|COMPUTED)\b/i.test(extra)
}
function scalarOriginal(result:OperationResult,structure:OperationResult|null,kind:DatabaseKind,keys:string[],row:number){return result.rawRows?.[row]??(['mysql','mariadb'].includes(kind)&&result.binaryRowOriginals?sqlMixedOriginal(result,structure,keys,row)?.scalar:undefined)}
export function gridCellSpec(result:OperationResult,structure:OperationResult|null,kind:DatabaseKind,keys:string[],row:number,field:string):CellSpec|undefined{
 if(!safeField(field)||!result.columns.includes(field)||!result.rows[row]||!Object.hasOwn(result.rows[row]!,field))return
 if(kind==='mongodb'){
  if(field==='_id')return
  const original=result.documents?.[row],meta=result.bsonTypes?.[row]
  if(!original||!meta||!canSafelyEditMongoDocument(original,meta))return
  const doc=parseBsonDocument(original)
  if(!doc||!Object.hasOwn(doc,'_id')||!Object.hasOwn(doc,field))return
  const type=typeName(childType(meta,field)),value=doc[field]
  let text:unknown
  if(type==='String'||type==='Boolean')text=String(value)
  else if(type==='Date'){
   const ms=Number(own(own(value,'$date'),'$numberLong'))
   if(!Number.isSafeInteger(ms)||Math.abs(ms)>8.64e15)return
   text=new Date(ms).toISOString()
  }else if(Object.hasOwn(numericWrappers,type))text=own(value,numericWrappers[type]!)
  else return
  return typeof text==='string'&&inlineText(text)?{type,text}:undefined
 }
 if(!['mysql','mariadb','sqlite'].includes(kind)&&!isExtendedSql(kind)||!keys.length||keys.includes(field))return
 const original=scalarOriginal(result,structure,kind,keys,row),column=structure?.rows.find(item=>item.name===field||item.Field===field)
 if(!original||!column||keys.some(key=>!Object.hasOwn(original,key)||original[key]===null)||!Object.hasOwn(original,field)||original[field]===null||original[field]===undefined||protectedSqlColumn(kind,column))return
 const type=kind==='sqlite'?result.sqliteTypes?.[row]?.[result.columns.indexOf(field)]:sqlEditorType(column.type||column.Type||'')
 if(!type||!isExtendedSql(kind)&&!sqlChoiceSpec(type)&&/BLOB|BINARY|GEOMETRY|JSON|BIT|^NULL|UNKNOWN/.test(type))return
 if(isExtendedSql(kind)&&!nativeSqlScalarType(kind,type))return
 const text=String(original[field])
 return inlineText(text)?{type,text}:undefined
}
export function mongoCellValue(type:string,text:string):unknown{
 if(type==='String')return text
 if(type==='Boolean'){
  if(text==='true')return true
  if(text==='false')return false
  throw new Error('表格编辑值与原始字段类型不匹配。')
 }
 const ctor=type==='Int64'?'Long':type==='Date'?'ISODate':type
 if(!['Int32','Long','Double','Decimal128','ObjectId','ISODate'].includes(ctor))throw new Error('表格编辑值与原始字段类型不匹配。')
 return JSON.parse(parseMongoDocumentEditor('{"v":'+ctor+'('+JSON.stringify(text.trim())+')}')).v
}
export function sqlCellValue(kind:DatabaseKind,type:string,text:string,original:SqlValue):SqlValue{
 if(isExtendedSql(kind))return nativeSqlCellValue(kind,type,text)
 const value=text.trim()
 if(kind!=='sqlite'&&/^\s*(?:enum|set)\s*\(/i.test(type))return validateSqlChoice(type,text)
 if(kind==='sqlite'){
  if(type==='TEXT')return text
  if(type==='INTEGER'){
   if(!/^-?\d+$/.test(value)||!Number.isSafeInteger(Number(value)))throw new Error('表格编辑值与原始字段类型不匹配。')
   return Number(value)
  }
  if(type==='REAL'){
   if(!value||!Number.isFinite(Number(value))||Number.isSafeInteger(Number(value)))throw new Error('表格编辑值与原始字段类型不匹配。')
   return Number(value)
  }
  throw new Error('表格编辑值与原始字段类型不匹配。')
 }
 if(text!==String(original))validateSqlEditValue(type,text)
 if(sqlTemporalKind(type))return value===String(original)?value:validateSqlTemporal(type,value)
 if(/^(?:TINYINT|SMALLINT|MEDIUMINT|INT|INTEGER|BIGINT|YEAR)\b/i.test(type)){
  if(!/^-?\d+$/.test(value))throw new Error('表格编辑值与原始字段类型不匹配。')
  return typeof original==='number'&&Number.isSafeInteger(Number(value))?Number(value):value
 }
 if(/^(?:DECIMAL|NUMERIC|FIXED)\b/i.test(type)){
  if(!/^-?\d+(?:\.\d+)?$/.test(value))throw new Error('表格编辑值与原始字段类型不匹配。')
  return value
 }
 if(/^(?:FLOAT|DOUBLE|REAL)\b/i.test(type)){
  if(!value||!Number.isFinite(Number(value)))throw new Error('表格编辑值与原始字段类型不匹配。')
  return Number(value)
 }
 if(typeof original==='boolean'){
  if(value==='true'||value==='1')return true
  if(value==='false'||value==='0')return false
  throw new Error('表格编辑值与原始字段类型不匹配。')
 }
 return text
}
export function prepareGridEdits(result:OperationResult,structure:OperationResult|null,kind:DatabaseKind,keys:string[],drafts:CellDraft[]){
 const groups=new Map<number,CellDraft[]>()
 for(const draft of drafts){
  if(!groups.has(draft.row))groups.set(draft.row,[])
  groups.get(draft.row)!.push(draft)
 }
 const rows=[...groups.keys()].sort((a,b)=>a-b),mongoEdits:MongoGridEdit[]=[],sqlEdits:SqlGridEdit[]=[],mixedEdits:SqlMixedEdit[]=[]
 const mixed=['mysql','mariadb'].includes(kind)&&(!!result.binaryRowOriginals||drafts.some(d=>d.format==='binary'))
 for(const row of rows){
  const items=groups.get(row)!
  if(kind==='mongodb'){
   const original=result.documents?.[row]
   if(!original)throw new Error('表格编辑值与原始字段类型不匹配。')
   const doc=parseBsonDocument(original)!
   for(const draft of items){
    const spec=draft.format?fieldCellSpec(result,structure,kind,keys,row,draft.field):gridCellSpec(result,structure,kind,keys,row,draft.field)
    if(!spec)throw new Error('表格编辑值与原始字段类型不匹配。')
    if(draft.format==='unset'){if(!Object.hasOwn(doc,draft.field))throw new Error('INVALID_INPUT: 字段不存在');delete doc[draft.field]}
    else doc[draft.field]=fieldDraftValue(kind,spec,draft)
   }
   mongoEdits.push({original,document:JSON.stringify(doc)})
  }else{
   const complete=mixed?sqlMixedOriginal(result,structure,keys,row):undefined
   const original=complete?.scalar??(!mixed?result.rawRows?.[row]:undefined)
   if(!original)throw new Error('表格编辑值与原始字段类型不匹配。')
   const changes:SqlRow=Object.create(null),binaryChanges:Record<string,string|null>=Object.create(null)
   for(const draft of items){
    if(draft.format==='binary'){
     if(!mixed||!sqlBinaryOriginal(result,structure,keys,row,draft.field))throw new Error('INVALID_INPUT: 无法安全修改二进制字段')
     const c=structure?.rows.find(c=>(c.name??c.Field)===draft.field)
     const value=parseSqlBinaryDraft(draft.text,c?.type||c?.Type||'')
     if(value===null&&!sqlNullable(structure,draft.field))throw new Error('字段不允许 NULL：'+draft.field)
     binaryChanges[draft.field]=value;continue
    }
    const spec=draft.format?fieldCellSpec(result,structure,kind,keys,row,draft.field):gridCellSpec(result,structure,kind,keys,row,draft.field)
    if(!spec)throw new Error('表格编辑值与原始字段类型不匹配。')
    if(draft.format==='null'&&!sqlNullable(structure,draft.field))throw new Error('字段不允许 NULL：'+draft.field)
    changes[draft.field]=fieldDraftValue(kind,spec,draft,original[draft.field]!) as SqlValue
   }
   const key=Object.fromEntries(keys.map(key=>[key,original[key]!]))
   if(mixed&&complete)mixedEdits.push({original:{scalar:{...original},binary:{...complete.binary}},key,changes,binaryChanges})
   else sqlEdits.push({original:{...original},key,changes})
  }
 }
 if(mixedEdits.length&&new TextEncoder().encode(JSON.stringify(mixedEdits)).length>2*1024*1024)throw Error('LIMIT_EXCEEDED: 单批编辑最多 500 行和 2 MiB')
 return {rows,mongoEdits,sqlEdits,mixedEdits}
}

/** Extended editors stage the same optimistic-concurrency batch as inline
 * edits. Canonical BSON input is explicit; a typed value must not be inferred
 * from the appearance of a string. */
export function fieldCellSpec(result:OperationResult,structure:OperationResult|null,kind:DatabaseKind,keys:string[],row:number,field:string):CellSpec|undefined{
 const short=gridCellSpec(result,structure,kind,keys,row,field)
 if(short&&kind!=='mongodb')return short
 if(!safeField(field)||!result.columns.includes(field)||!result.rows[row])return
 if(kind==='mongodb'){
  const original=result.documents?.[row],meta=result.bsonTypes?.[row]
  if(field==='_id'||!original||!meta||!canSafelyEditMongoDocument(original,meta))return
  const doc=parseBsonDocument(original)
  if(!doc||!Object.hasOwn(doc,'_id'))return
  return {type:'EJSON',text:Object.hasOwn(doc,field)?JSON.stringify(doc[field],null,2):'null'}
 }
 if(!['mysql','mariadb','sqlite'].includes(kind)&&!isExtendedSql(kind)||!keys.length||keys.includes(field))return
 const original=scalarOriginal(result,structure,kind,keys,row),column=structure?.rows.find(item=>item.name===field||item.Field===field)
 if(!original||!column||keys.some(key=>!Object.hasOwn(original,key)||original[key]===null)||!Object.hasOwn(original,field)||protectedSqlColumn(kind,column))return
 const type=kind==='sqlite'?result.sqliteTypes?.[row]?.[result.columns.indexOf(field)]:sqlEditorType(column.type||column.Type||'')
 if(!type||!isExtendedSql(kind)&&!sqlChoiceSpec(type)&&/BLOB|BINARY|GEOMETRY|BIT|UNKNOWN/.test(type)||original[field]===undefined)return
 if(isExtendedSql(kind)&&!nativeSqlScalarType(kind,type))return
 return {type,text:original[field]===null?'':String(original[field])}
}
export function sqlNullable(structure:OperationResult|null,field:string){
 const col=structure?.rows.find(r=>(r.name??r.Field)===field)
 return !!col&&['true','yes','1'].includes(String(col.nullable??col.Null??'').toLowerCase())
}
export function sqlTextField(type:string){return /^(?:CHAR|CHARACTER|VARCHAR|VARCHAR2|NVARCHAR|NVARCHAR2|NCHAR|TINYTEXT|TEXT|NTEXT|NAME|BPCHAR|MEDIUMTEXT|LONGTEXT)\b/i.test(type)}
export function fieldDraftValue(kind:DatabaseKind,spec:CellSpec,draft:CellDraft,original?:SqlValue):unknown{
 if(draft.format==='null'){if(kind==='mongodb')return null;return null}
 if(draft.format==='empty'){if(kind!=='mongodb'&&!sqlTextField(spec.type))throw new Error('表格编辑值与原始字段类型不匹配。');return ''}
 if(draft.format==='unset')throw new Error('INVALID_INPUT: 不支持删除关系型字段值')
 if(draft.format==='ejson'){
  if(kind!=='mongodb')throw new Error('表格编辑值与原始字段类型不匹配。')
  return JSON.parse(draft.text)
 }
 if(kind==='mongodb')return mongoCellValue(spec.type,draft.text)
 if(/^JSON\b/i.test(spec.type))JSON.parse(draft.text)
 return sqlCellValue(kind,spec.type,draft.text,original!)
}
