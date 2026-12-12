import type {OperationResult,SqlValue} from './types'
import {tsvCell} from './grid-layout'
import {parseBsonDocument} from './bson-display'
import {canSafelyEditMongoDocument} from './bson-editor'

export type GridSelection={rows:number[];fields:string[]}
export function checkedSelection(result:OperationResult,selection:GridSelection):GridSelection{
 const rows=[...new Set(selection.rows)],fields=[...new Set(selection.fields)]
 if(!rows.length||rows.length>500||!fields.length||fields.length>500||rows.length*fields.length>50000||rows.some(i=>!Number.isInteger(i)||i<0||i>=result.rows.length)||fields.some(f=>!result.columns.includes(f)))throw Error('INVALID_INPUT: 选区无效')
 return {rows,fields}
}
export function copyGridTsv(result:OperationResult,selection:GridSelection,mode:'names'|'data'|'both',value:(row:number,field:string)=>string|undefined):string{
 const {rows,fields}=checkedSelection(result,selection)
 const lines:string[]=[]
 if(mode!=='data')lines.push(fields.map(tsvCell).join('\t'))
 if(mode!=='names')for(const row of rows)lines.push(fields.map(field=>tsvCell(value(row,field)??'')).join('\t'))
 return lines.join('\n')
}
function quoteId(value:string){
 if(!value||value.includes('\0'))throw Error('INVALID_INPUT: 选区无效')
 return '\x60'+value.replaceAll('\x60','\x60\x60')+'\x60'
}
function hex(text:string){return Array.from(new TextEncoder().encode(text),byte=>byte.toString(16).padStart(2,'0')).join('')}
function sqlLiteral(value:SqlValue,kind:string,binary?:string):string{
 if(binary!==undefined){const raw=atob(binary);return "X'"+Array.from(raw,c=>c.charCodeAt(0).toString(16).padStart(2,'0')).join('')+"'"}
 if(value===null)return 'NULL'
 if(typeof value==='boolean')return value?'TRUE':'FALSE'
 if(typeof value==='number'){if(!Number.isFinite(value)||Number.isInteger(value)&&!Number.isSafeInteger(value))throw Error('INVALID_INPUT: 选区无效');return String(value)}
 if(typeof value!=='string')throw Error('INVALID_INPUT: 选区无效')
 if(/^(?:TINYINT|SMALLINT|MEDIUMINT|INT|INTEGER|BIGINT|YEAR|DECIMAL|NUMERIC|FIXED|FLOAT|DOUBLE|REAL)\b/i.test(kind)&&/^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(value))return value
 // A hex-encoded UTF-8 string is safe under either SQL backslash mode.
 if(/[\x00-\x1f\x7f\\]/.test(value))return "CONVERT(X'"+hex(value)+"' USING utf8mb4)"
 return "'"+value.replaceAll("'","''")+"'"
}
export function copySqlStatements(result:OperationResult,structure:OperationResult|null,selection:GridSelection,database:string,table:string,keys:string[],mode:'insert'|'update'):string{
 const {rows,fields}=checkedSelection(result,selection),target=quoteId(database)+'.'+quoteId(table)
 const metadata=(name:string)=>structure?.rows.find(r=>(r.name??r.Field)===name)
 const type=(name:string)=>String(metadata(name)?.type??metadata(name)?.Type??'')
 const writable=fields.filter(name=>!!metadata(name)&&!/\b(?:VIRTUAL|STORED|PERSISTENT) GENERATED\b|HIDDEN/i.test(String(metadata(name)?.extra??metadata(name)?.Extra??''))&&(mode==='insert'||!keys.includes(name)))
 if(!writable.length||!result.rawRows||mode==='update'&&!keys.length)throw Error('INVALID_INPUT: 当前选区无法安全生成 SQL')
 return rows.map(index=>{
  const row=result.rawRows![index]
  if(!row)throw Error('INVALID_INPUT: 当前选区无法安全生成 SQL')
  const literal=(name:string)=>{
   if(!Object.hasOwn(row,name))throw Error('INVALID_INPUT: 当前选区无法安全生成 SQL')
   return sqlLiteral(row[name]!,type(name),result.binaryCells?.[index]?.[name])
  }
  if(mode==='insert')return 'INSERT INTO '+target+' ('+writable.map(quoteId).join(', ')+') VALUES ('+writable.map(literal).join(', ')+');'
  if(keys.some(key=>!Object.hasOwn(row,key)||row[key]===null||row[key]===undefined))throw Error('INVALID_INPUT: 当前选区无法安全生成 SQL')
  return 'UPDATE '+target+' SET '+writable.map(name=>quoteId(name)+' = '+literal(name)).join(', ')+' WHERE '+keys.map(name=>quoteId(name)+' = '+literal(name)).join(' AND ')+';'
 }).join('\n')
}
export function copyGridJson(result:OperationResult,selection:GridSelection,mongo:boolean):string{
 const {rows,fields}=checkedSelection(result,selection)
 const records=rows.map(row=>{
  const document=result.documents?.[row]
  const source=mongo?document&&canSafelyEditMongoDocument(document,result.bsonTypes?.[row])?parseBsonDocument(document):undefined:result.rawRows?.[row]
  if(!source)throw Error('INVALID_INPUT: 当前选区无法安全复制')
  return Object.fromEntries(fields.filter(f=>Object.hasOwn(source,f)).map(f=>[f,source[f]]))
 })
 return JSON.stringify(records.length===1&&fields.length===1&&Object.hasOwn(records[0]!,fields[0]!)?records[0]![fields[0]!]:records,null,2)
}
