import {checkedBinary} from './cell-binary'
import type {OperationResult,SqlRow} from './types'
import {prepareSqlInsert,type InsertField} from './sql-insert-draft'

export type SqlBinaryValues=Record<string,string>
export interface SqlBinaryOriginal {scalar:SqlRow;binary:SqlBinaryValues}
export interface SqlBinaryEdit {key:SqlRow;original:SqlBinaryOriginal;field:string;value:string|null}
export interface SqlMixedEdit {key:SqlRow;original:SqlBinaryOriginal;changes:SqlRow;binaryChanges:Record<string,string|null>}
const bad=()=>Error('INVALID_INPUT: 无法安全修改二进制字段')
export function sqlBinarySpec(type:string):{max:number;fixed?:number}|undefined{
 const m=/^\s*(BINARY|VARBINARY)\s*\(\s*(\d+)\s*\)\s*$/i.exec(type)
 if(m){const size=Number(m[2]);if(!Number.isSafeInteger(size)||size<0||size>65535)return;return {max:size,...(m[1]!.toUpperCase()==='BINARY'?{fixed:size}:{})}}
 const sizes:Record<string,number>={TINYBLOB:255,BLOB:65535,MEDIUMBLOB:16777215,LONGBLOB:4294967295}
 const blob=/^\s*(TINYBLOB|BLOB|MEDIUMBLOB|LONGBLOB)\s*$/i.exec(type)
 return blob?{max:Math.min(512*1024,sizes[blob[1]!.toUpperCase()]!)}:undefined
}
export function validateSqlBinary(type:string,value:string):string{
 const spec=sqlBinarySpec(type);if(!spec)throw bad()
 const binary=checkedBinary(value,'00',spec.max)
 if(spec.fixed!==undefined&&atob(binary.base64).length!==spec.fixed)throw Error('INVALID_INPUT: 固定长度二进制字段需要匹配字节数')
 return binary.base64
}
export function parseSqlBinaryDraft(text:string,type:string):string|null{
 const value=JSON.parse(text)
 if(value===null)return null
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==1||typeof value.$dbexBinary!=='string')throw bad()
 return validateSqlBinary(type,value.$dbexBinary)
}
export const sqlBinaryDraftText=(value:string|null)=>value===null?'null':JSON.stringify({$dbexBinary:value})
export function prepareSqlBinaryInsert(fields:InsertField[]):{values:SqlRow;binaryValues:SqlBinaryValues}{
 const binaryValues:SqlBinaryValues=Object.create(null)
 const mapped=fields.map(f=>{
  if(!sqlBinarySpec(f.type)||f.mode!=='value')return f
  if(f.generated||Object.hasOwn(binaryValues,f.name))throw bad()
  const value=parseSqlBinaryDraft(f.text,f.type)
  if(value===null){if(!f.nullable)throw bad();return {...f,mode:'null' as const,text:''}}
  binaryValues[f.name]=value
  return {...f,mode:'default' as const,required:false}
 })
 const values=prepareSqlInsert(mapped)
 if(new TextEncoder().encode(JSON.stringify({values,binaryValues})).length>2*1024*1024)throw bad()
 return {values,binaryValues}
}
function column(structure:OperationResult|null,field:string){return structure?.rows.find(r=>(r.name??r.Field)===field)}
function generated(c:Record<string,string>){return /\b(?:VIRTUAL|STORED|PERSISTENT) GENERATED\b|HIDDEN/i.test(c.extra||c.Extra||'')}
export function sqlMixedOriginal(result:OperationResult,structure:OperationResult|null,keys:string[],row:number):SqlBinaryOriginal|undefined{
 if(!structure||structure.truncated||!structure.objectCapabilities?.update||!keys.length||!result.rows[row])return
 const scalar=result.binaryRowOriginals?.[row]??result.rawRows?.[row],binary=result.binaryCells?.[row]||{}
 if(!scalar||!keys.every(k=>Object.hasOwn(scalar,k)&&scalar[k]!==null&&scalar[k]!==undefined))return
 const columns=structure.rows.map(c=>c.name??c.Field)
 if(columns.length!==result.columns.length||columns.some(k=>!k||!result.columns.includes(k)||Object.hasOwn(scalar,k)===Object.hasOwn(binary,k))||Object.keys(scalar).some(k=>!columns.includes(k)||scalar[k]===undefined||!!sqlBinarySpec(column(structure,k)?.type||column(structure,k)?.Type||'')&&scalar[k]!==null))return
 for(const name of Object.keys(binary)){
  const definition=column(structure,name)
  if(!definition||!sqlBinarySpec(definition.type||definition.Type||''))return
  try{validateSqlBinary(definition.type||definition.Type||'',binary[name]!)}catch{return}
 }
 return {scalar,binary}
}
export function sqlBinaryOriginal(result:OperationResult,structure:OperationResult|null,keys:string[],row:number,field:string):SqlBinaryOriginal|undefined{
 if(keys.includes(field))return
 const c=column(structure,field)
 if(!c||generated(c)||!sqlBinarySpec(c.type||c.Type||''))return
 const original=sqlMixedOriginal(result,structure,keys,row)
 if(!original||!Object.hasOwn(original.binary,field)&&original.scalar[field]!==null)return
 return original
}
export function prepareSqlBinaryEdit(result:OperationResult,structure:OperationResult|null,keys:string[],row:number,field:string,value:string|null):SqlBinaryEdit{
 const original=sqlBinaryOriginal(result,structure,keys,row,field),c=column(structure,field)
 if(!original||!c)throw bad()
 if(value===null){if(!['true','yes','1'].includes(String(c.nullable??c.Null).toLowerCase()))throw bad()}
 else validateSqlBinary(c.type||c.Type||'',value)
 const edit={key:Object.fromEntries(keys.map(k=>[k,original.scalar[k]!])),original,field,value}
 if(new TextEncoder().encode(JSON.stringify(edit)).length>2*1024*1024)throw bad()
 return edit
}
