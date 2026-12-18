import Papa from 'papaparse'
import {prepareSqlInsert,type InsertField} from './sql-insert-draft'
import {newMongoInsertField,prepareMongoInsert,isMongoGridType,type MongoGridType} from './mongo-grid-draft'
import type {SqlRow} from './types'

const fail=(message='剪贴板数据或字段映射无效')=>new Error('INVALID_INPUT: '+message)
const MAX_BYTES=2*1024*1024
export interface ClipboardTable{headers?:string[];rows:string[][];width:number}
export interface ClipboardMapping{target:string;type?:MongoGridType}
export function parseClipboardTable(text:string,header:boolean):ClipboardTable{
 if(typeof text!=='string'||!text.length||new TextEncoder().encode(text).length>MAX_BYTES)throw fail()
 // Strip only one trailing line terminator emitted by spreadsheets.
 const result=Papa.parse<string[]>(text.replace(/^(?:\uFEFF)/,'').replace(/(?:\r\n|\n|\r)$/,''),{delimiter:'\t',skipEmptyLines:false})
 const rows=result.data
 if(result.errors.length||!rows.length||rows.length>(header?501:500)||!rows[0]?.length||rows[0]!.length>500)throw fail()
 const width=rows[0]!.length
 if(rows.some(row=>row.length!==width))throw fail('剪贴板每行的列数必须一致')
 const headers=header?rows.shift():undefined
 if(!rows.length)throw fail()
 return {headers,rows,width}
}
export function defaultClipboardMapping(table:ClipboardTable,fields:InsertField[],mongo:boolean,visibleFields?:readonly string[]):ClipboardMapping[]{
 const available=visibleFields?visibleFields.flatMap(name=>fields.filter(f=>f.name===name&&!f.generated&&!f.automatic)):fields.filter(f=>!f.generated&&!f.automatic)
 const selected=new Set<string>()
 return Array.from({length:table.width},(_,i)=>{
  const name=table.headers?.[i]
  const match=name!==undefined?fields.find(f=>!f.generated&&f.name===name):available[i]
  const target=match?.name||(mongo&&name!==undefined?name:'')
  if(!target||selected.has(target))return {target:'',...(mongo?{type:'String' as const}:{})}
  if(mongo){try{newMongoInsertField(target)}catch{return {target:'',type:'String' as const}}}
  selected.add(target)
  return {target,...(mongo?{type:match?.bsonType||'String' as const}:{})}
 })
}
export function prepareClipboardBatch(table:ClipboardTable,mapping:ClipboardMapping[],fields:InsertField[],mongo:boolean,markers:boolean):{sqlRows:SqlRow[];mongoDocuments:string[]}{
 if(!table.rows.length||table.rows.length>500||table.width!==mapping.length||mapping.length>500||table.rows.some(row=>row.length!==table.width))throw fail()
 const names=mapping.map(m=>m.target).filter(Boolean)
 if(!names.length||new Set(names).size!==names.length)throw fail()
 const sqlRows:SqlRow[]=[],mongoDocuments:string[]=[]
 for(const row of table.rows){
  const draft=mongo?[] as InsertField[]:fields.map(f=>({...f,mode:'default' as const,text:''}))
  for(let i=0;i<mapping.length;i++){
   const {target,type}=mapping[i]!,text=row[i]!
   if(!target)continue
   let field:InsertField|undefined
   if(mongo){if(!isMongoGridType(type))throw fail();field=newMongoInsertField(target,type);draft.push(field)}
   else field=draft.find(f=>f.name===target&&!f.generated)
   if(!field)throw fail()
   if(markers&&text==='\\D')continue
   if(markers&&text==='\\N'){if(!field.nullable)throw fail('字段不允许 NULL：'+target);field.mode='null';continue}
   field.mode='value';field.text=text
  }
  if(mongo)mongoDocuments.push(prepareMongoInsert(draft))
  else{const value=prepareSqlInsert(draft);if(!Object.keys(value).length)throw fail('批量新增至少需要一个字段');sqlRows.push(value)}
 }
 if(new TextEncoder().encode(JSON.stringify(mongo?mongoDocuments:sqlRows)).length>MAX_BYTES)throw fail('剪贴板批次超过 2 MiB')
 return {sqlRows,mongoDocuments}
}
