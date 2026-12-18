import type {DatabaseKind,ExplorerNode} from './types'
import {protectedDatabase,validateDatabaseName,validateManagedCollection} from './database-admin'
import {designIdentifier} from './table-designer'
export type ObjectBatchMode='drop'|'clear'|'truncate'|'copy-structure'|'copy-data'
export interface ObjectBatchTarget{entity:string;target?:string}
export interface ObjectBatchResult{total:number;completed:string[];created:string[];failed?:string;uncertain?:boolean;error?:string}
export const objectBatchError=(message='对象批量操作参数无效')=>Error('OBJECT_BATCH: '+message)
export function canBatchObject(kind:DatabaseKind,node:ExplorerNode,mode:ObjectBatchMode){
 if(!node.database||!node.entity||node.readOnly||node.maintenanceRestricted||node.objectType||protectedDatabase(kind,node.database))return false
 if(kind==='mysql'||kind==='mariadb')return node.kind==='table'
 if(kind==='mongodb'&&['drop','clear'].includes(mode)&&node.kind==='collection'&&!node.metrics?.some(m=>m.label==='已固定'&&m.value==='true')){try{validateManagedCollection(node.entity);return true}catch{return false}}
 return false
}
export function normalizeObjectBatch(kind:'mysql'|'mariadb'|'mongodb',database:unknown,mode:unknown,items:unknown){
 if(typeof mode!=='string'||!['drop','clear','truncate','copy-structure','copy-data'].includes(mode)||kind==='mongodb'&&!['drop','clear'].includes(String(mode)))throw objectBatchError()
 const db=validateDatabaseName(kind,database),copy=mode==='copy-structure'||mode==='copy-data'
 if(!Array.isArray(items)||!items.length||items.length>100)throw objectBatchError()
 const names=new Set<string>(),targets=new Set<string>()
 const checked:ObjectBatchTarget[]=items.map(item=>{
  if(!item||typeof item!=='object'||Array.isArray(item)||Object.keys(item).some(k=>!['entity','target'].includes(k)))throw objectBatchError()
  const entity=item.entity
  if(kind==='mongodb')validateManagedCollection(entity)
  else{designIdentifier(kind,entity);if(/[./\\]/.test(entity))throw objectBatchError()}
  const key=entity.toLowerCase()
  if(names.has(key))throw objectBatchError();names.add(key)
  if(copy){
   designIdentifier(kind as 'mysql'|'mariadb',item.target)
   if(/[./\\]/.test(item.target)||item.target.toLowerCase()===key||targets.has(item.target.toLowerCase()))throw objectBatchError()
   targets.add(item.target.toLowerCase());return {entity,target:item.target}
  }
  if(item.target!==undefined)throw objectBatchError()
  return {entity}
 })
 if([...targets].some(n=>names.has(n)))throw objectBatchError()
 return {database:db,mode:mode as ObjectBatchMode,items:checked}
}
export function objectBatchSql(kind:'mysql'|'mariadb',database:string,mode:ObjectBatchMode,items:ObjectBatchTarget[]){
 const checked=normalizeObjectBatch(kind,database,mode,items),q=(name:string)=>designIdentifier(kind,database)+'.'+designIdentifier(kind,name)
 return checked.items.flatMap(item=>{
  const source=q(item.entity)
  if(mode==='drop')return ['DROP TABLE '+source]
  if(mode==='clear')return ['DELETE FROM '+source]
  if(mode==='truncate')return ['TRUNCATE TABLE '+source]
  return ['CREATE TABLE '+q(item.target!)+' LIKE '+source,...(mode==='copy-data'?['INSERT INTO '+q(item.target!)+' SELECT * FROM '+source]:[])]
 })
}
