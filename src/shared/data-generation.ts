import type {InsertField} from './sql-insert-draft'
import {prepareSqlInsert} from './sql-insert-draft'
import {prepareMongoInsert,isMongoGridType,mongoGridValue} from './mongo-grid-draft'
import {sqlChoiceSpec} from './sql-choice'
import {sqlTemporalKind,validateSqlTemporal} from './sql-temporal'
import type {SqlRow} from './types'

export const generationModes=['default','null','constant','sequence','integer','decimal','choice','text','uuid','name','email','date','boolean','objectId'] as const
export type GenerationMode=typeof generationModes[number]
export interface GenerationRule{mode:GenerationMode;a:string;b:string}
export interface GeneratedBatch{sqlRows:SqlRow[];mongoDocuments:string[]}
export const newGenerationRule=():GenerationRule=>({mode:'default',a:'',b:''})
const fail=(message='生成规则或字段值无效')=>Error('INVALID_INPUT: '+message)
const size=(v:unknown)=>new TextEncoder().encode(JSON.stringify(v)).length
function integer(text:string){if(!/^-?\d{1,80}$/.test(text))throw fail();return BigInt(text)}
/** Uniform selection avoids Number coercion for 64-bit IDs and decimals. */
export function randomInteger(lo:bigint,hi:bigint):bigint{
 if(lo>hi)throw fail()
 const span=hi-lo+1n
 if(span===1n)return lo
 const bits=(span-1n).toString(2).length
 if(bits>272)throw fail()
 const bytes=new Uint8Array(Math.ceil(bits/8)),mask=(1n<<BigInt(bits))-1n
 for(let i=0;i<256;i++){
  crypto.getRandomValues(bytes)
  let n=0n;for(const b of bytes)n=(n<<8n)|BigInt(b)
  n&=mask;if(n<span)return lo+n
 }
 throw fail()
}
export function fixedDecimal(value:string):{value:bigint;scale:number}{
 const m=/^([+-]?)(\d{1,80})(?:\.(\d{1,80}))?$/.exec(value)
 if(!m||value.length>162)throw fail()
 const scale=(m[3]||'').length
 return {value:BigInt((m[1]==='-'?'-':'')+m[2]+(m[3]||'')),scale}
}
export function decimalText(value:bigint,scale:number):string{
 if(!Number.isInteger(scale)||scale<0||scale>80)throw fail()
 const abs=(value<0n?-value:value).toString().padStart(scale+1,'0')
 return (value<0n?'-':'')+(scale?abs.slice(0,-scale)+'.'+abs.slice(-scale):abs)
}
export function validateSqlGenerated(type:string,text:string):string{
 const t=type.trim(),m=/^(TINYINT|SMALLINT|MEDIUMINT|INT|INTEGER|BIGINT|YEAR)\b/i.exec(t)
 if(m){
  const n=integer(text)
  const bits:Record<string,number>={TINYINT:8,SMALLINT:16,MEDIUMINT:24,INT:32,INTEGER:32,BIGINT:64,YEAR:16}
  const b=BigInt(bits[m[1]!.toUpperCase()]!)
  const unsigned=/\bUNSIGNED\b/i.test(t)
  if(m[1]!.toUpperCase()==='YEAR'){if(n!==0n&&(n<1901n||n>2155n))throw fail()}
  else if(n<(unsigned?0n:-(1n<<(b-1n)))||n>(unsigned?(1n<<b)-1n:(1n<<(b-1n))-1n))throw fail()
 }
 const dec=/^(?:DECIMAL|NUMERIC|FIXED)(?:\((\d+)(?:,\s*(\d+))?\))?/i.exec(t)
 if(dec){
  const d=fixedDecimal(text),p=Number(dec[1]||10),scale=Number(dec[2]||0)
  const abs=d.value<0n?-d.value:d.value
  if(d.scale>scale||p<scale||p>65||abs*10n**BigInt(scale-d.scale)>=10n**BigInt(p)||/\bUNSIGNED\b/i.test(t)&&d.value<0n)throw fail()
 }
 const char=/^(?:CHAR|VARCHAR)\((\d+)\)/i.exec(t)
 if(char&&Array.from(text).length>Number(char[1]))throw fail()
 const textMax=/^(TINYTEXT|TEXT|MEDIUMTEXT|LONGTEXT)\b/i.exec(t)
 if(textMax&&new TextEncoder().encode(text).length>({TINYTEXT:255,TEXT:65535,MEDIUMTEXT:16777215,LONGTEXT:4294967295}[textMax[1]!.toUpperCase()]!))throw fail()
 return text
}
function choose(values:string[]){return values[Number(randomInteger(0n,BigInt(values.length-1)))]!}
function day(text:string):number{
 validateSqlTemporal('DATE',text)
 const n=Date.parse(text+'T00:00:00.000Z')
 if(!Number.isFinite(n)||new Date(n).toISOString().slice(0,10)!==text)throw fail()
 return n/86400000
}
export function generationModesFor(field:InsertField,mongo:boolean):GenerationMode[]{
 const base:GenerationMode[]=['default',...(field.nullable?['null' as const]:[])]
 if(field.generated)return ['default']
 const type=field.type
 if(mongo){
  switch(field.bsonType){
   case 'Int32':case 'Int64':return [...base,'constant','choice','sequence','integer']
   case 'Decimal128':case 'Double':return [...base,'constant','choice','sequence','integer','decimal']
   case 'String':return [...base,'constant','choice','text','uuid','name','email','sequence']
   case 'Boolean':return [...base,'constant','choice','boolean']
   case 'DateTime':return [...base,'constant','choice','date']
   case 'Object ID':return [...base,'constant','choice','objectId']
   case 'UUID':return [...base,'constant','choice','uuid']
   case 'Null':return base
   default:return [...base,'constant','choice']
  }
 }
 if(/^(?:BINARY|VARBINARY|TINYBLOB|BLOB|MEDIUMBLOB|LONGBLOB|BIT|GEOMETRY|POINT|LINESTRING|POLYGON|MULTI|GEOMETRYCOLLECTION)\b/i.test(type)||/^MULTI/i.test(type))return base
 if(sqlChoiceSpec(type))return [...base,'constant','choice']
 if(/^(?:TINYINT|SMALLINT|MEDIUMINT|INT|INTEGER|BIGINT|YEAR)\b/i.test(type))return [...base,'constant','choice','sequence','integer',...(/^TINYINT\b/i.test(type)?['boolean' as const]:[])]
 if(/^(?:DECIMAL|NUMERIC|FIXED|FLOAT|DOUBLE|REAL)\b/i.test(type))return [...base,'constant','choice','sequence','integer','decimal']
 if(/^(?:CHAR|VARCHAR|TINYTEXT|TEXT|MEDIUMTEXT|LONGTEXT)\b/i.test(type))return [...base,'constant','choice','text','uuid','name','email','sequence']
 if(sqlTemporalKind(type))return [...base,'constant','choice',...(sqlTemporalKind(type)!=='time'?['date' as const]:[])]
 return [...base,'constant','choice']
}
function generatedText(rule:GenerationRule,field:InsertField,index:number,mongo:boolean):string{
 const a=rule.a,b=rule.b
 switch(rule.mode){
  case 'constant':return a
  case 'sequence':return (integer(a||'1')+integer(b||'1')*BigInt(index)).toString()
  case 'integer':return randomInteger(integer(a),integer(b)).toString()
  case 'decimal':{
   const low=fixedDecimal(a),high=fixedDecimal(b),scale=Math.max(low.scale,high.scale)
   return decimalText(randomInteger(low.value*10n**BigInt(scale-low.scale),high.value*10n**BigInt(scale-high.scale)),scale)
  }
  case 'choice':{
   const values=JSON.parse(a);if(!Array.isArray(values)||!values.length||values.length>1000||values.some(v=>typeof v!=='string'))throw fail()
   return choose(values)
  }
  case 'text':return (a||'test-')+String(index+1)
  case 'uuid':return b==='32'?crypto.randomUUID().replace(/-/g,''):crypto.randomUUID()
  case 'name':return (a||'Test Person ')+String(index+1)
  case 'email':return (a||'test')+String(index+1)+'@example.invalid'
  case 'boolean':return mongo?choose(['true','false']):choose(['0','1'])
  case 'objectId':return Array.from(crypto.getRandomValues(new Uint8Array(12)),v=>v.toString(16).padStart(2,'0')).join('')
  case 'date':{
   const n=Number(randomInteger(BigInt(day(a)),BigInt(day(b))))
   const iso=new Date(n*86400000).toISOString()
   if(mongo)return iso
   return sqlTemporalKind(field.type)==='datetime'?iso.slice(0,10)+' 00:00:00':iso.slice(0,10)
  }
  default:throw fail()
 }
}
/** Build and validate the entire batch; the exact preview is the write payload. */
export function generateData(fields:InsertField[],rules:Record<string,GenerationRule>,count:number,mongo:boolean,foreign?:Record<string,string>[]):GeneratedBatch{
 if(!Number.isInteger(count)||count<1||count>500||!fields.length||fields.length>500||new Set(fields.map(f=>f.name)).size!==fields.length)throw fail()
 if(foreign&&(mongo||foreign.length!==count))throw fail()
 const sqlRows:SqlRow[]=[],mongoDocuments:string[]=[]
 let bytes=2
 for(let i=0;i<count;i++){
  const draft=fields.map(f=>{
   const overrides=foreign?.[i]
   const rule=overrides&&Object.hasOwn(overrides,f.name)?{mode:'constant' as const,a:overrides[f.name]!,b:''}:Object.hasOwn(rules,f.name)?rules[f.name]!:newGenerationRule()
   if(!generationModesFor(f,mongo).includes(rule.mode)||typeof rule.a!=='string'||typeof rule.b!=='string'||rule.a.length>16384||rule.b.length>16384)throw fail()
   if(f.generated&&rule.mode!=='default'||rule.mode==='null'&&!f.nullable)throw fail()
   if(mongo&&!isMongoGridType(f.bsonType))throw fail()
   if(rule.mode==='default'||rule.mode==='null')return {...f,mode:rule.mode,text:''}
   const text=generatedText(rule,f,i,mongo)
   // No driver coercion of known SQL integer/decimal/text bounds.
   if(!mongo)validateSqlGenerated(f.type,text)
   else mongoGridValue(f.bsonType!,text)
   return {...f,mode:'value' as const,text}
  })
  if(mongo){const doc=prepareMongoInsert(draft);if(new TextEncoder().encode(doc).length>512*1024)throw fail();bytes+=size(doc)+1;mongoDocuments.push(doc)}
  else{const row=prepareSqlInsert(draft);if(!Object.keys(row).length)throw fail('批量新增至少需要一个字段');bytes+=size(row)+1;sqlRows.push(row)}
  if(bytes>2*1024*1024)throw Error('LIMIT_EXCEEDED: 生成批次超过 2 MiB')
 }
 return {sqlRows,mongoDocuments}
}
export function generatedRecords(batch:GeneratedBatch,mongo:boolean):Record<string,unknown>[]{
 return mongo?batch.mongoDocuments.map(s=>JSON.parse(s)):batch.sqlRows
}
