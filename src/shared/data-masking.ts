import type {OperationResult} from './types'
import {childType,typeName} from './bson-types'
import {parseBsonDocument} from './bson-display'
import {canSafelyEditMongoDocument} from './bson-editor'
import {mongoGridValue} from './mongo-grid-draft'
import {decimalText,fixedDecimal,randomInteger,validateSqlGenerated} from './data-generation'
import {validateSqlTemporal} from './sql-temporal'

export const maskModes=['omit','keep','substitute','variance','hash','null','empty','shuffle'] as const
export type MaskMode=typeof maskModes[number]
export interface MaskRule{mode:MaskMode;option:string}
export const newMaskRule=():MaskRule=>({mode:'omit',option:''})
const missing=Symbol('missing')
type ExactValue={type:string;value:unknown}
const fail=(message='脱敏规则或原始数据无效')=>Error('INVALID_INPUT: '+message)
const wrappers:Record<string,string>={Int32:'$numberInt',Int64:'$numberLong',Double:'$numberDouble',Decimal128:'$numberDecimal'}
function exact(result:OperationResult,row:number,field:string,mongo:boolean,type?:string):ExactValue{
 if(mongo){
  const raw=result.documents?.[row],meta=result.bsonTypes?.[row],doc=raw?parseBsonDocument(raw):undefined
  if(!raw||!doc||!meta||!canSafelyEditMongoDocument(raw,meta))throw fail()
  if(!Object.hasOwn(doc,field))return {type:'Missing',value:missing}
  const t=typeName(childType(meta,field))
  if(t==='Unknown'||t==='Missing')throw fail()
  return {type:t,value:doc[field]}
 }
 const scalar=result.binaryRowOriginals?.[row]??result.rawRows?.[row],binary=result.binaryCells?.[row]?.[field]
 if(typeof binary==='string')return {type:'Binary',value:{$dbexBinary:binary}}
 if(scalar&&Object.hasOwn(scalar,field))return {type:type||result.columnTypes?.[result.columns.indexOf(field)]||'SQL',value:scalar[field]}
 if(result.nullCells?.[row]?.includes(result.columns.indexOf(field)))return {type:'Null',value:null}
 throw fail()
}
function variance(input:ExactValue,option:string,mongo:boolean):unknown{
 if(input.value===null||input.value===missing)return input.value
 if(!/^\d{1,4}$/.test(option))throw fail()
 const amount=Number(option)
 if(mongo&&input.type==='Date'){
  if(amount>3650)throw fail()
  const value=(input.value as {$date?:{$numberLong?:string}})?.$date?.$numberLong
  if(!value||!/^[-]?\d+$/.test(value))throw fail()
  const next=BigInt(value)+randomInteger(-BigInt(amount),BigInt(amount))*86400000n
  if(next<-(1n<<63n)||next>(1n<<63n)-1n)throw fail()
  return {$date:{$numberLong:next.toString()}}
 }
 if(!mongo&&/^(DATE|DATETIME|TIMESTAMP)\b/i.test(input.type)){
  if(amount>3650||typeof input.value!=='string')throw fail()
  validateSqlTemporal(input.type,input.value)
  const start=Date.parse(input.value.slice(0,10)+'T00:00:00.000Z')
  const n=start+Number(randomInteger(-BigInt(amount),BigInt(amount)))*86400000
  const date=new Date(n).toISOString().slice(0,10),next=date+input.value.slice(10)
  return validateSqlTemporal(input.type,next)
 }
 if(amount>100)throw fail()
 const mongoType=Object.hasOwn(wrappers,input.type)?input.type:undefined
 if(mongo&&!mongoType||!mongo&&!/^(?:TINYINT|SMALLINT|MEDIUMINT|INT|INTEGER|BIGINT|YEAR|DECIMAL|NUMERIC|FIXED|FLOAT|DOUBLE|REAL)\b/i.test(input.type))throw fail()
 const raw=mongo?String((input.value as Record<string,unknown>)[wrappers[mongoType!]!]):String(input.value)
 const d=fixedDecimal(raw),change=randomInteger(-BigInt(amount)*100n,BigInt(amount)*100n)
 const next=decimalText(d.value*(10000n+change)/10000n,d.scale)
 if(!mongo)return validateSqlGenerated(input.type,next)
 return mongoGridValue(mongoType==='Int64'?'Int64':mongoType as 'Int32'|'Double'|'Decimal128',next)
}
function key(v:ExactValue){return JSON.stringify([v.type,v.value])}
export async function maskData(result:OperationResult,mongo:boolean,rules:Record<string,MaskRule>,types:Record<string,{type?:string}>={}):Promise<Record<string,unknown>[]>{
 if(!result.rows.length||result.rows.length>500)throw fail()
 const selected=result.columns.filter(field=>Object.hasOwn(rules,field)&&rules[field]!.mode!=='omit')
 if(!selected.length||selected.some(f=>['__proto__','constructor','prototype'].includes(f)))throw fail('至少选择一个输出字段')
 const output:Record<string,unknown>[]=Array.from({length:result.rows.length},()=>Object.create(null))
 // Random per-preview secret never leaves the process or exported data.
 const hashKey=selected.some(f=>rules[f]!.mode==='hash')?await crypto.subtle.generateKey({name:'HMAC',hash:'SHA-256'},false,['sign']):undefined
 for(const field of selected){
  const rule=rules[field]!
  if(!maskModes.includes(rule.mode)||typeof rule.option!=='string'||rule.option.length>200)throw fail()
  const values=result.rows.map((_,row)=>exact(result,row,field,mongo,types[field]?.type))
  const mapped=new Map<string,unknown>()
  const shuffled=values.filter(v=>v.value!==missing&&v.value!==null).map(v=>v.value)
  if(rule.mode==='shuffle')for(let i=shuffled.length-1;i>0;i--){const j=Number(randomInteger(0n,BigInt(i)));[shuffled[i],shuffled[j]]=[shuffled[j],shuffled[i]]}
  let shuffleAt=0
  for(const [row,original] of values.entries()){
   if(original.value===missing)continue
   let next:unknown=original.value
   if(rule.mode==='null')next=null
   else if(rule.mode==='empty')next=''
   else if(original.value!==null){
    switch(rule.mode){
     case 'substitute':{const k=key(original);if(!mapped.has(k))mapped.set(k,(rule.option||'masked-')+(mapped.size+1));next=mapped.get(k);break}
     case 'variance':next=variance(original,rule.option,mongo);break
     case 'hash':{
      const k=key(original)
      if(!mapped.has(k)){
       const signature=await crypto.subtle.sign('HMAC',hashKey!,new TextEncoder().encode(k))
       mapped.set(k,Array.from(new Uint8Array(signature),b=>b.toString(16).padStart(2,'0')).join(''))
      }
      next=mapped.get(k);break
     }
     case 'shuffle':next=shuffled[shuffleAt++];break
    }
   }
   output[row]![field]=next
  }
 }
 if(new TextEncoder().encode(JSON.stringify(output)).length>2*1024*1024)throw Error('LIMIT_EXCEEDED: 脱敏批次超过 2 MiB')
 return output
}
