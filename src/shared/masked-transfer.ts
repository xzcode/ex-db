import type {DatabaseKind} from './types'
import {migrationConversions,type MigrationConversion} from './migration'
import {validateDatabaseName,validateManagedCollection} from './database-admin'
import {dataFileName} from './file-transfer'
export type MaskTransferKind='mysql'|'mariadb'|'mongodb'
export function maskTransferKind(kind:DatabaseKind):kind is MaskTransferKind{return ['mysql','mariadb','mongodb'].includes(kind)}
export interface MaskTransferField{source:string;target:string;sourceType:string;conversion:MigrationConversion}
export interface MaskTransferRequest{sourceDatabase:string;sourceEntity:string;targetConnectionId:string;targetDatabase:string;targetEntity:string;fields:MaskTransferField[];rows:Record<string,unknown>[]}
export interface MaskTransferPlan{id:string;sourceLabel:string;targetLabel:string;targetKind:MaskTransferKind;expiresAt:number;count:number;fields:string[];sample:Record<string,unknown>[]}
export const maskTransferError=(message='脱敏传输映射无效')=>Error('MASK_TRANSFER: '+message)
function plain(v:unknown):v is Record<string,unknown>{return !!v&&typeof v==='object'&&!Array.isArray(v)}
export function normalizeMaskTransfer(input:unknown,kind:MaskTransferKind):MaskTransferRequest{
 if(!plain(input)||new TextEncoder().encode(JSON.stringify(input)).length>2*1024*1024)throw maskTransferError()
 const sourceDatabase=dataFileName(input.sourceDatabase),sourceEntity=dataFileName(input.sourceEntity),targetConnectionId=dataFileName(input.targetConnectionId)
 if(!/^[a-zA-Z0-9_-]{1,128}$/.test(targetConnectionId))throw maskTransferError()
 const targetDatabase=validateDatabaseName(kind,input.targetDatabase),targetEntity=dataFileName(input.targetEntity)
 if(kind==='mongodb')validateManagedCollection(targetEntity)
 else if([...targetEntity].length>64||/[./\\]/.test(targetEntity)||targetEntity!==targetEntity.trim())throw maskTransferError()
 if(!Array.isArray(input.fields)||!input.fields.length||input.fields.length>500||!Array.isArray(input.rows)||!input.rows.length||input.rows.length>500)throw maskTransferError()
 const fields=input.fields.map(f=>{
  if(!plain(f)||typeof f.sourceType!=='string'||f.sourceType.length>16384||!migrationConversions.includes(f.conversion as MigrationConversion))throw maskTransferError()
  const source=dataFileName(f.source),target=dataFileName(f.target)
  if(kind==='mongodb'&&(target.startsWith('$')||target.includes('.')))throw maskTransferError()
  return {source,target,sourceType:f.sourceType,conversion:f.conversion as MigrationConversion}
 })
 if(new Set(fields.map(f=>f.target.toLowerCase())).size!==fields.length||new Set(fields.map(f=>f.source)).size!==fields.length)throw maskTransferError()
 const sources=new Set(fields.map(f=>f.source))
 const rows=input.rows.map(row=>{
  if(!plain(row)||!Object.keys(row).length||Object.keys(row).some(k=>!sources.has(k)))throw maskTransferError('脱敏输出字段与映射不一致')
  return row
 })
 return {sourceDatabase,sourceEntity,targetConnectionId,targetDatabase,targetEntity,fields,rows}
}
