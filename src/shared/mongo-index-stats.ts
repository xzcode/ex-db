import type {OperationResult} from './types'
const columns=['name','key','host','shard','ops','since','hidden']
function object(v:unknown):Record<string,unknown>|undefined{return v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:undefined}
function string(v:unknown){return typeof v==='string'?v:''}
function integer(v:unknown):string{
 const o=object(v)
 for(const name of ['$numberLong','$numberInt']){const text=o?.[name];if(typeof text==='string'&&/^-?\d+$/.test(text))return text}
 return typeof v==='number'&&Number.isSafeInteger(v)?String(v):''
}
function date(v:unknown):string{
 const value=object(v)?.$date
 if(typeof value==='string')return value
 const millis=integer(value),n=Number(millis)
 if(millis&&Number.isSafeInteger(n)&&Math.abs(n)<=8640000000000000)return new Date(n).toISOString()
 return millis
}
/** $indexStats is node-local. Retain each returned index/node row and exact
 * operation count; absent values are unknown rather than fabricated zeros. */
export function mongoIndexStatsTable(result:OperationResult){
 const rows:Record<string,string>[]=[]
 let incomplete=!!result.truncated||!result.documents
 for(const source of result.documents||[]){
  try{
   const doc=object(JSON.parse(source)),access=object(doc?.accesses),spec=object(doc?.spec)
   if(!doc||typeof doc.name!=='string'){incomplete=true;continue}
   rows.push({name:doc.name,key:doc.key===undefined?'':JSON.stringify(doc.key),host:string(doc.host),shard:string(doc.shard),ops:integer(access?.ops),since:date(access?.since),hidden:typeof spec?.hidden==='boolean'?String(spec.hidden):''})
  }catch{incomplete=true}
 }
 return {columns,rows,incomplete}
}
