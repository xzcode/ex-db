import type {OperationResult} from './types'
import {childType,typeName,type BsonTypeTree} from './bson-types'
import {formatBsonValue,parseBsonDocument} from './bson-display'
export interface ValueFrequency{label:string;type:string;count:number}
export interface ColumnProfile{rows:number;known:number;unknown:number;nulls:number;missing:number;empty:number;nonNull:number;distinct:number;unique:number;min?:string;max?:string;frequencies:ValueFrequency[];other:number}
type Decimal={sign:number;digits:string;power:number}
function decimal(value:string):Decimal|undefined{
 const m=/^([+-]?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(value)
 if(!m||value.length>256)return
 const exp=Number(m[4]||0);if(!Number.isSafeInteger(exp)||Math.abs(exp)>100000)return
 const digits=(m[2]!+(m[3]||'')).replace(/^0+/,'')
 return digits?{sign:m[1]==='-'?-1:1,digits:digits.replace(/0+$/,''),power:exp-(m[3]||'').length+digits.length}:{sign:0,digits:'0',power:0}
}
export function compareExactDecimal(a:string,b:string):number|undefined{
 const x=decimal(a),y=decimal(b);if(!x||!y)return
 if(x.sign!==y.sign)return Math.sign(x.sign-y.sign)
 if(!x.sign)return 0
 if(x.power!==y.power)return Math.sign(x.power-y.power)*x.sign
 const n=Math.max(x.digits.length,y.digits.length),l=x.digits.padEnd(n,'0'),r=y.digits.padEnd(n,'0')
 return (l===r?0:l>r?1:-1)*x.sign
}
const numericBson=new Set(['Int32','Int64','Double','Decimal128','Number'])
const numericSql=/^(?:TINYINT|SMALLINT|MEDIUMINT|INT|INTEGER|BIGINT|YEAR|DECIMAL|NUMERIC|FIXED|FLOAT|DOUBLE|REAL)\b/i
const wrappers:Record<string,string>={Int32:'$numberInt',Int64:'$numberLong',Double:'$numberDouble',Decimal128:'$numberDecimal'}
/** Profiles exact loaded values only. Preview-only and unknown values never
 * become synthetic distinct values. BSON type identity is part of the key. */
export function profileColumn(result:OperationResult,field:string,mongo:boolean,sqlType?:string):ColumnProfile{
 if(!result.columns.includes(field))throw Error('INVALID_INPUT: 字段不存在')
 const p:ColumnProfile={rows:result.rows.length,known:0,unknown:0,nulls:0,missing:0,empty:0,nonNull:0,distinct:0,unique:0,frequencies:[],other:0}
 const frequencies=new Map<string,ValueFrequency>()
 let min:string|undefined,max:string|undefined,allNumeric=true
 const col=result.columns.indexOf(field)
 for(let i=0;i<result.rows.length;i++){
  let type='',value:unknown,label='',number:string|undefined,metadata:BsonTypeTree|undefined
  if(mongo){
   const raw=result.documents?.[i],doc=raw?parseBsonDocument(raw):undefined,meta=result.bsonTypes?.[i]
   if(!doc||!meta){p.unknown++;continue}
   if(!Object.hasOwn(doc,field)){p.known++;p.missing++;continue}
   metadata=childType(meta,field);type=typeName(metadata);value=doc[field]
   if(type==='Unknown'||type==='Missing'){p.unknown++;continue}
   label=['Document','Array','Binary'].includes(type)?JSON.stringify(value):formatBsonValue(type as import('./bson-types').BsonType,value)
   if(numericBson.has(type))number=type==='Number'?String(value):String((value as Record<string,unknown>)?.[wrappers[type]!]??'')
  }else{
   const raw=result.binaryRowOriginals?.[i]??result.rawRows?.[i],binary=result.binaryCells?.[i]?.[field]
   type=sqlType||result.columnTypes?.[col]||'SQL'
   if(typeof binary==='string'){value=binary;label='base64:'+binary.slice(0,80);type='Binary'}
   else if(raw&&Object.hasOwn(raw,field)){value=raw[field];label=String(value??'');if(value!==null&&numericSql.test(type))number=String(value)}
   else if(result.nullCells?.[i]?.includes(col)){value=null}
   else{p.unknown++;continue}
  }
  p.known++
  if(value===null){p.nulls++;continue}
  p.nonNull++
  if(value==='')p.empty++
  // Canonical JSON retains wrappers and scalar precision without Number conversion.
  const key=JSON.stringify([type,value,metadata])
  const found=frequencies.get(key)
  if(found)found.count++
  else frequencies.set(key,{label:label.slice(0,240),type,count:1})
  if(number===undefined||!decimal(number))allNumeric=false
  else {if(min===undefined||compareExactDecimal(number,min)!<0)min=number;if(max===undefined||compareExactDecimal(number,max)!>0)max=number}
 }
 p.distinct=frequencies.size;p.unique=[...frequencies.values()].filter(v=>v.count===1).length
 const sorted=[...frequencies.values()].sort((a,b)=>b.count-a.count)
 p.frequencies=sorted.slice(0,30);p.other=sorted.slice(30).reduce((n,v)=>n+v.count,0)
 if(allNumeric&&min!==undefined&&max!==undefined){p.min=min;p.max=max}
 return p
}
