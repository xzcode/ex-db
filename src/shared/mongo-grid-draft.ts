import type {InsertField} from './sql-insert-draft'
import type {OperationResult} from './types'
import {childType,typeName} from './bson-types'
import {parseMongoDocumentEditor} from './bson-editor'

export const mongoGridTypes=['Array','Binary','Boolean','DateTime','Document','Double','Int32','Int64','Null','Object ID','String','Code','Code With Scope','Decimal128','Function','MaxKey','MD5','MinKey','Regular Expression','Timestamp','User','UUID','EJSON'] as const
export type MongoGridType=typeof mongoGridTypes[number]
export function isMongoGridType(type:unknown):type is MongoGridType{return mongoGridTypes.some(t=>t===type)}
export function safeMongoGridField(name:string){return !!name&&name.length<=200&&!name.startsWith('$')&&!/[\u0000-\u001f.]/.test(name)&&!['__proto__','prototype','constructor'].includes(name)}
const invalid=()=>new Error('INVALID_INPUT: 字段名称或 BSON 值无效')
const parseTyped=(text:string):unknown=>{
 const result=JSON.parse(parseMongoDocumentEditor('{"v":'+text+'}'))
 if(Object.keys(result).length!==1||!Object.hasOwn(result,'v'))throw invalid()
 return result.v
}
function hexBinary(text:string,subType:string){
 const hex=text.replace(/-/g,'')
 if(!/^[0-9a-f]{32}$/i.test(hex))throw invalid()
 return {$binary:{base64:btoa((hex.match(/../g)||[]).map(x=>String.fromCharCode(parseInt(x,16))).join('')),subType}}
}
export function mongoGridValue(type:MongoGridType,text:string):unknown{
 const input=text.trim()
 switch(type){
  case 'String':return text
  case 'Null':return null
  case 'MinKey':return {$minKey:1}
  case 'MaxKey':return {$maxKey:1}
  case 'Boolean':if(input==='true'||input==='false')return input==='true';throw invalid()
  case 'Object ID':return parseTyped('ObjectId('+JSON.stringify(input)+')')
  case 'DateTime':return parseTyped('ISODate('+JSON.stringify(input)+')')
  case 'Int32':case 'Int64':case 'Double':case 'Decimal128':
   return parseTyped((type==='Int64'?'Long':type)+'('+JSON.stringify(input)+')')
  case 'Array':case 'Document':{
   const value=parseTyped(input)
   if(type==='Array'?!Array.isArray(value):!value||typeof value!=='object'||Array.isArray(value)||!input.startsWith('{'))throw invalid()
   return value
  }
  case 'Binary':{
   if(!input.startsWith('BinData('))throw invalid()
   const value=parseTyped(input)
   if(!value||typeof value!=='object'||!Object.hasOwn(value,'$binary'))throw invalid()
   return value
  }
  case 'Regular Expression':{
   if(!input.startsWith('Regex('))throw invalid()
   const value=parseTyped(input)
   if(!value||typeof value!=='object'||!Object.hasOwn(value,'$regularExpression'))throw invalid()
   return value
  }
  case 'Timestamp':{
   if(!input.startsWith('Timestamp('))throw invalid()
   const value=parseTyped(input)
   if(!value||typeof value!=='object'||!Object.hasOwn(value,'$timestamp'))throw invalid()
   return value
  }
  case 'UUID':if(!/^(?:[0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.test(input))throw invalid();return hexBinary(input,'04')
  case 'MD5':if(!/^[0-9a-f]{32}$/i.test(input))throw invalid();return hexBinary(input,'05')
  case 'Function':case 'User':return parseTyped('BinData('+(type==='Function'?1:128)+','+JSON.stringify(input)+')')
  case 'Code':return {$code:text}
  case 'Code With Scope':{
   const value=JSON.parse(input)
   if(!value||typeof value.code!=='string'||typeof value.scope!=='string'||!value.scope.trim().startsWith('{'))throw invalid()
   return {$code:value.code,$scope:parseTyped(value.scope)}
  }
  case 'EJSON':return JSON.parse(text,(_key,value)=>{if(typeof value==='number'&&Number.isInteger(value)&&!Number.isSafeInteger(value))throw invalid();return value})
 }
}
export function mongoGridDefault(type:MongoGridType):string{
 switch(type){
  case 'Array':return '[]'
  case 'Document':return '{}'
  case 'Binary':return 'BinData(0, "")'
  case 'Boolean':return 'false'
  case 'DateTime':return new Date().toISOString()
  case 'Double':case 'Int32':case 'Int64':case 'Decimal128':return '0'
  case 'Regular Expression':return 'Regex("", "")'
  case 'Timestamp':return 'Timestamp(0, 0)'
  case 'Object ID':return ''
  case 'Code With Scope':return '{"code":"","scope":"{}"}'
  case 'MD5':return '00000000000000000000000000000000'
  case 'UUID':return crypto.randomUUID()
  case 'EJSON':return 'null'
  default:return ''
 }
}
const aliases:Record<string,MongoGridType>={ObjectId:'Object ID',Date:'DateTime',Regex:'Regular Expression',JavaScript:'Code',JavaScriptWithScope:'Code With Scope'}
export function newMongoInsertField(name:string,type:MongoGridType=name==='_id'?'Object ID':'String'):InsertField{
 if(!safeMongoGridField(name))throw invalid()
 return {name,type,nullable:true,generated:false,automatic:name==='_id',required:false,mode:'default',text:'',bsonType:type}
}
export function newMongoInsertFields(result:OperationResult):InsertField[]{
 const names=[...new Set(['_id',...result.columns])].filter(safeMongoGridField)
 if(names.length>500)throw invalid()
 return names.map(name=>{
  const types=[...new Set((result.bsonTypes||[]).map(meta=>typeName(childType(meta,name))).filter(type=>!['Unknown','Missing','Null','Undefined'].includes(type)))]
  const observed=types.length===1?(aliases[types[0]!]||types[0]):undefined
  return newMongoInsertField(name,isMongoGridType(observed)?observed:undefined)
 })
}
export function prepareMongoInsert(fields:InsertField[]):string{
 if(fields.length>500)throw invalid()
 const out:Record<string,unknown>=Object.create(null),seen=new Set<string>()
 for(const field of fields){
  if(!safeMongoGridField(field.name)||seen.has(field.name)||!isMongoGridType(field.bsonType)||!['default','null','value'].includes(field.mode))throw invalid()
  seen.add(field.name)
  if(field.mode==='default')continue
  out[field.name]=field.mode==='null'?null:mongoGridValue(field.bsonType,field.text)
 }
 const document=JSON.stringify(out)
 if(document.length>2*1024*1024)throw invalid()
 return document
}
export function restoreMongoInsert(result:OperationResult,document:string,duplicate=false):InsertField[]{
 const value=JSON.parse(document)
 if(!value||typeof value!=='object'||Array.isArray(value))throw invalid()
 const fields=newMongoInsertFields(result)
 for(const [name,v] of Object.entries(value)){
  if(duplicate&&name==='_id')continue
  let f=fields.find(item=>item.name===name)
  if(!f){f=newMongoInsertField(name);fields.push(f)}
  f.mode=v===null?'null':'value'
  f.bsonType=typeof v==='string'?'String':'EJSON'
  f.type=f.bsonType;f.text=typeof v==='string'?v:JSON.stringify(v)
 }
 if(fields.length>500)throw invalid()
 return fields
}
export function restoreMongoGridDraft(items:unknown):InsertField[]{
 if(!Array.isArray(items)||items.length>500)throw invalid()
 const seen=new Set<string>()
 return items.map(item=>{
  if(!item||typeof item.name!=='string'||seen.has(item.name)||!isMongoGridType(item.bsonType)||!['default','null','value'].includes(item.mode)||typeof item.text!=='string')throw invalid()
  seen.add(item.name)
  return {...newMongoInsertField(item.name,item.bsonType),mode:item.mode,text:item.text}
 })
}
