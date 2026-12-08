import type {SqlRow,SqlValue} from './types'
import {newBrowseFilter,type BrowseFilter} from './browse-filter'

export interface ForeignKeyReference {name:string;database:string;entity:string;columns:string[];parentColumns:string[]}
function validName(value:unknown):value is string{return typeof value==='string'&&value.length>0&&value.length<=200&&!/[\u0000-\u001f]/.test(value)}
export function foreignKeyReferences(rows:readonly Record<string,unknown>[]):ForeignKeyReference[]{
 const groups=new Map<string,Record<string,unknown>[]>()
 for(const row of rows){
  if(!validName(row.CONSTRAINT_NAME))continue
  const group=groups.get(row.CONSTRAINT_NAME)||[];group.push(row);groups.set(row.CONSTRAINT_NAME,group)
 }
 const refs:ForeignKeyReference[]=[]
 for(const [name,group] of groups){
  const first=group[0]!,database=first.REFERENCED_TABLE_SCHEMA,entity=first.REFERENCED_TABLE_NAME
  if(!validName(database)||!validName(entity)||group.length>32)continue
  const ordered=[...group].sort((a,b)=>Number(a.ORDINAL_POSITION)-Number(b.ORDINAL_POSITION))
  if(ordered.some((r,i)=>r.REFERENCED_TABLE_SCHEMA!==database||r.REFERENCED_TABLE_NAME!==entity||Number(r.ORDINAL_POSITION)!==i+1||!validName(r.COLUMN_NAME)||!validName(r.REFERENCED_COLUMN_NAME)))continue
  const columns=ordered.map(r=>String(r.COLUMN_NAME)),parentColumns=ordered.map(r=>String(r.REFERENCED_COLUMN_NAME))
  if(new Set(columns).size!==columns.length||new Set(parentColumns).size!==parentColumns.length||columns.some(c=>['__proto__','constructor','prototype'].includes(c)))continue
  refs.push({name,database,entity,columns,parentColumns})
 }
 return refs
}
/** Only complete exact scalar tuples may be staged. Never infer a key from a
 * rendered/truncated display value or copy NULL from a referenced row. */
export function foreignKeyTuple(ref:ForeignKeyReference,parent:SqlRow):SqlRow{
 if(!ref.columns.length||ref.columns.length!==ref.parentColumns.length)throw Error('INVALID_INPUT: 外键关联值不完整')
 const out:SqlRow=Object.create(null)
 for(const [i,field] of ref.columns.entries()){
  const key=ref.parentColumns[i]!,value:SqlValue|undefined=parent[key]
  if(!Object.hasOwn(parent,key)||value===null||value===undefined||!['string','number','boolean'].includes(typeof value)||typeof value==='number'&&(!Number.isFinite(value)||Number.isInteger(value)&&!Number.isSafeInteger(value)))throw Error('INVALID_INPUT: 外键关联值不完整')
  out[field]=value
 }
 return out
}
/** Bound, literal search; numeric/date identifiers use exact matching. */
export function foreignKeyFilter(ref:ForeignKeyReference,field:string,text:string,type:string,sortField:string,direction:1|-1):BrowseFilter{
 const result=newBrowseFilter()
 result.sort=[...new Set([sortField||ref.parentColumns[0]!,...ref.parentColumns])].map((f,i)=>({field:f,direction:i===0?direction:1}))
 if(text){
  const numeric=/^(?:TINYINT|SMALLINT|MEDIUMINT|INT|INTEGER|BIGINT|YEAR|DECIMAL|NUMERIC|FIXED|FLOAT|DOUBLE|REAL)\b/i.test(type)
  const string=/^(?:CHAR|VARCHAR|TINYTEXT|TEXT|MEDIUMTEXT|LONGTEXT|ENUM|SET)\b/i.test(type)
  // Numeric literals are restricted to grammar, preserving large exact values.
  if(numeric){
   if(!/^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(text)||text.length>128)throw Error('INVALID_INPUT: 外键搜索值无效')
   result.raw={text:'\x60'+field.replaceAll('\x60','\x60\x60')+'\x60 = '+text,parameters:[]}
  }else result.groups=[{join:'and',rules:[{field,operator:string?'contains':'eq',type:'String',value:text}]}]
 }
 return result
}
