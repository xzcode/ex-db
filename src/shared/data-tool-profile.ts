import type {DatabaseKind} from './types'
import {generationModes,generationModesFor,newGenerationRule,type GenerationRule} from './data-generation'
import {maskModes,newMaskRule,type MaskRule} from './data-masking'
import {isMongoGridType,newMongoInsertField,safeMongoGridField,type MongoGridType} from './mongo-grid-draft'
import type {InsertField} from './sql-insert-draft'
import type {ForeignKeyReference} from './foreign-key'

export type DataTool='generation'|'masking'
export const foreignModes=['random','unique','cycle'] as const
export type ForeignMode=typeof foreignModes[number]
export interface ForeignRule{reference:string;mode:ForeignMode}
export interface GenerationSettings{count:number;fields:{name:string;type:string;bsonType?:MongoGridType;rule:GenerationRule}[];foreign:ForeignRule[]}
export interface MaskingSettings{fields:{name:string;rule:MaskRule}[]}
export type DataToolDraft={name:string;tool:'generation';settings:GenerationSettings}|{name:string;tool:'masking';settings:MaskingSettings}
export interface DataToolScope{connectionId:string;kind:DatabaseKind;database:string;entity:string;tool:DataTool}
export type DataToolProfile=DataToolDraft&DataToolScope&{id:string;updatedAt:string}
const invalid=(message='数据工具配置无效')=>Error('INVALID_PROFILE: '+message)
const object=(v:unknown):Record<string,unknown>=>{if(!v||typeof v!=='object'||Array.isArray(v))throw invalid();return v as Record<string,unknown>}
function name(v:unknown,max=200):string{if(typeof v!=='string'||!v.trim()||v.length>max||/[\u0000-\u001f]/.test(v)||['__proto__','prototype','constructor'].includes(v))throw invalid();return v}
function text(v:unknown,max:number):string{if(typeof v!=='string'||v.length>max)throw invalid();return v}
function unique<T>(v:T[],key:(v:T)=>string){if(new Set(v.map(key)).size!==v.length)throw invalid();return v}
export function normalizeDataTool(scope:DataToolScope,input:unknown):DataToolDraft{
 if(!['mysql','mariadb','mongodb'].includes(scope.kind)||!['generation','masking'].includes(scope.tool))throw invalid()
 if(new TextEncoder().encode(JSON.stringify(input)).length>256000)throw invalid('数据工具配置过大')
 const value=object(input),settings=object(value.settings),title=name(value.name).trim()
 if(value.tool!==scope.tool||!Array.isArray(settings.fields)||settings.fields.length>500)throw invalid()
 if(scope.tool==='generation'){
  if(!Number.isInteger(settings.count)||Number(settings.count)<1||Number(settings.count)>500||!Array.isArray(settings.foreign)||settings.foreign.length>100)throw invalid()
  const fields=unique(settings.fields.map(item=>{
   const f=object(item),field=name(f.name),type=name(f.type,16384),r=object(f.rule)
   if(!generationModes.includes(r.mode as GenerationRule['mode']))throw invalid()
   if(scope.kind==='mongodb'&&(!safeMongoGridField(field)||!isMongoGridType(f.bsonType)||f.type!==f.bsonType))throw invalid()
   return {name:field,type,...(scope.kind==='mongodb'?{bsonType:f.bsonType as MongoGridType}:{}),rule:{mode:r.mode as GenerationRule['mode'],a:text(r.a,16384),b:text(r.b,16384)}}
  }),f=>f.name)
  const foreign=unique(settings.foreign.map(item=>{
   const v=object(item);if(scope.kind==='mongodb'||!foreignModes.includes(v.mode as ForeignMode))throw invalid()
   return {reference:name(v.reference),mode:v.mode as ForeignMode}
  }),v=>v.reference)
  return {name:title,tool:'generation',settings:{count:Number(settings.count),fields,foreign}}
 }
 const fields=unique(settings.fields.map(item=>{
  const f=object(item),r=object(f.rule)
  if(!maskModes.includes(r.mode as MaskRule['mode']))throw invalid()
  return {name:name(f.name),rule:{mode:r.mode as MaskRule['mode'],option:text(r.option,200)}}
 }),f=>f.name)
 return {name:title,tool:'masking',settings:{fields}}
}
export function generationSettings(fields:InsertField[],rules:Record<string,GenerationRule>,count:number,foreign:ForeignRule[]):GenerationSettings{
 return {count,fields:fields.map(f=>({name:f.name,type:f.type,...(f.bsonType?{bsonType:f.bsonType}:{}),rule:{...(Object.hasOwn(rules,f.name)?rules[f.name]!:newGenerationRule())}})),foreign:foreign.map(r=>({...r}))}
}
/** SQL metadata remains authoritative; a saved recipe must not resurrect
 * deleted columns or overwrite freshly generated/default/nullability metadata. */
export function restoreGeneration(settings:GenerationSettings,current:InsertField[],mongo:boolean,references:ForeignKeyReference[]){
 const fields=current.map(f=>({...f})),rules:Record<string,GenerationRule>=Object.fromEntries(fields.map(f=>[f.name,newGenerationRule()]))
 for(const item of settings.fields){
  let f=fields.find(f=>f.name===item.name)
  if(mongo){if(!isMongoGridType(item.bsonType))throw invalid();if(!f){f=newMongoInsertField(item.name,item.bsonType);fields.push(f)}else{f.type=item.bsonType;f.bsonType=item.bsonType}}
  else if(!f||f.type!==item.type)throw invalid('字段结构已变化，请重新配置')
  if(!f||!generationModesFor(f,mongo).includes(item.rule.mode))throw invalid('字段结构已变化，请重新配置')
  rules[f.name]={...item.rule}
 }
 const foreign=settings.foreign.map(r=>{
  if(mongo||!references.some(f=>f.name===r.reference))throw invalid('字段结构已变化，请重新配置')
  return {...r}
 })
 if(fields.length>500)throw invalid()
 return {fields,rules,count:settings.count,foreign}
}
export function restoreMasking(settings:MaskingSettings,columns:string[]):Record<string,MaskRule>{
 const rules:Record<string,MaskRule>=Object.fromEntries(columns.map(f=>[f,newMaskRule()]))
 for(const f of settings.fields){
  if(!Object.hasOwn(rules,f.name)){if(f.rule.mode!=='omit')throw invalid('字段结构已变化，请重新配置');continue}
  rules[f.name]={...f.rule}
 }
 return rules
}
