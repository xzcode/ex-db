import {randomUUID} from 'node:crypto'
import {isAbsolute} from 'node:path'
import {backupFormats,backupServerObservation,type BackupRecord,type BackupDraft,type BackupState,type BackupIntegrity} from '../../shared/backup-history'
import {normalizeNativeBackup,type NativeInputReview} from '../../shared/native-backup'
export interface BackupHistoryIO{load:()=>Promise<unknown>;save:(rows:BackupRecord[])=>Promise<void>}
const fail=()=>Error('BACKUP_HISTORY: 备份历史不可用或格式无效')
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9-]{36}$/i.test(v)
const text=(v:unknown,max=4096)=>{if(typeof v!=='string'||!v||v.length>max||v.includes('\0'))throw fail();return v}
const opt=(v:unknown,max=4096)=>v===undefined?undefined:text(v,max)
const count=(v:unknown)=>{if(typeof v!=='number'||!Number.isSafeInteger(v)||v<0)throw fail();return v}
const time=(v:unknown)=>{if(typeof v!=='number'||!Number.isFinite(v)||v<0)throw fail();return v}
const maybeCount=(v:unknown)=>v===undefined?undefined:count(v)
const maybeTime=(v:unknown)=>v===undefined?undefined:time(v)
function path(v:unknown){const s=opt(v,32768);if(s&&!isAbsolute(s))throw fail();return s}
function review(v:unknown):NativeInputReview|undefined{
 if(v===undefined)return
 if(!v||typeof v!=='object'||Array.isArray(v))throw fail()
 const x=v as Record<string,unknown>
 if(typeof x.sha256!=='string'||!/^[a-f0-9]{64}$/.test(x.sha256)||typeof x.gzip!=='boolean')throw fail()
 return {bytes:count(x.bytes),sha256:x.sha256,gzip:x.gzip,modifiedMs:time(x.modifiedMs)}
}
export function normalizeBackupHistory(input:unknown):BackupRecord[]{
 if(!Array.isArray(input)||input.length>200)throw fail()
 const seen=new Set<string>()
 return input.map(raw=>{
  if(!raw||typeof raw!=='object'||Array.isArray(raw))throw fail()
  const v=raw as Record<string,unknown>,kind=v.kind as BackupRecord['kind']
  if(!uuid(v.id)||seen.has(v.id)||!uuid(v.sessionId)||v.connectionId!==undefined&&!uuid(v.connectionId)||!Object.hasOwn(backupFormats,kind)||v.format!==backupFormats[kind]||!['backup','restore'].includes(String(v.direction))||!['running','completed','failed','uncertain','submitted'].includes(String(v.state)))throw fail()
  seen.add(v.id)
  if(v.options!==undefined&&!['mysql','mariadb','mongodb'].includes(kind))throw fail()
  const options=v.options===undefined?undefined:normalizeNativeBackup(kind==='mysql'?'mysql-backup':kind==='mariadb'?'mariadb-backup':'mongo-backup',v.options)
  const integrity=v.integrity===undefined?undefined:String(v.integrity)
  if(integrity&&!['match','changed','missing','unavailable'].includes(integrity))throw fail()
  if(v.sourceId!==undefined&&!uuid(v.sourceId))throw fail()
  return {id:v.id,kind,connectionId:v.connectionId as string|undefined,sessionId:v.sessionId,connectionName:text(v.connectionName,500),host:text(v.host,1500),database:text(v.database,256),entity:opt(v.entity,256),sourceDatabase:opt(v.sourceDatabase,256),sourceEntity:opt(v.sourceEntity,256),direction:v.direction as BackupRecord['direction'],format:v.format as BackupRecord['format'],state:v.state as BackupState,startedAt:time(v.startedAt),endedAt:maybeTime(v.endedAt),file:path(v.file),outputFile:path(v.outputFile),review:review(v.review),options,sourceId:v.sourceId as string|undefined,disk:opt(v.disk,200),serverFile:opt(v.serverFile,200),serverJob:opt(v.serverJob,160),serverStatus:opt(v.serverStatus,100),targetEntity:opt(v.targetEntity,256),pattern:opt(v.pattern,1024),read:maybeCount(v.read),committed:maybeCount(v.committed),skipped:maybeCount(v.skipped),error:opt(v.error,512),integrity:integrity as BackupIntegrity|undefined,verifiedAt:maybeTime(v.verifiedAt)}
 })
}
/** Encrypted IO supplied by main. Persist running before any external work,
 * never replay on startup, and keep mutations serialized across windows. */
export class BackupHistory{
 private rows:BackupRecord[]=[]
 private serial:Promise<unknown>=Promise.resolve()
 private ready=false
 constructor(private readonly io:BackupHistoryIO){}
 async init(){
  const rows=normalizeBackupHistory(await this.io.load()??[])
  let changed=false
  for(const r of rows)if(r.state==='running'){r.state='uncertain';r.endedAt=Date.now();r.error='BACKUP_INTERRUPTED';changed=true}
  if(changed)await this.io.save(rows)
  this.rows=rows;this.ready=true
 }
 private check(){if(!this.ready)throw fail()}
 list(){this.check();return structuredClone(this.rows).sort((a,b)=>b.startedAt-a.startedAt)}
 get(id:string){this.check();if(!uuid(id))throw fail();const row=this.rows.find(r=>r.id===id);if(!row)throw fail();return structuredClone(row)}
 private change<T>(fn:(rows:BackupRecord[])=>{rows:BackupRecord[];value:T}):Promise<T>{
  const p=this.serial.then(async()=>{this.check();const next=fn(structuredClone(this.rows));const rows=normalizeBackupHistory(next.rows);try{await this.io.save(rows)}catch{throw fail()}this.rows=rows;return next.value})
  this.serial=p.catch(()=>{});return p
 }
 begin(draft:BackupDraft){
  return this.change(rows=>{
   const r:BackupRecord={...draft,id:randomUUID(),state:'running',startedAt:Date.now()}
   rows.unshift(r)
   while(rows.length>200){let i=rows.length-1;while(i>=0&&(rows[i]!.state==='running'||rows[i]!.state==='submitted'))i--;if(i<0)throw fail();rows.splice(i,1)}
   return {rows,value:r.id}
  })
 }
 update(id:string,patch:Partial<Pick<BackupRecord,'state'|'endedAt'|'review'|'serverJob'|'serverStatus'|'read'|'committed'|'skipped'|'error'|'integrity'|'verifiedAt'>>){
  return this.change(rows=>{const r=rows.find(x=>x.id===id);if(!r)throw fail();Object.assign(r,patch);return {rows,value:structuredClone(r)}})
 }
 observeServer(id:string,status:string|undefined,at:number){
  return this.change(rows=>{const r=rows.find(x=>x.id===id);if(!r)throw fail();Object.assign(r,backupServerObservation(r,status,at));return {rows,value:structuredClone(r)}})
 }
 forget(id:string){
  return this.change(rows=>{const r=rows.find(x=>x.id===id);if(!r||r.state==='running'||r.state==='submitted')throw fail();return {rows:rows.filter(x=>x.id!==id),value:undefined}})
 }
}
export async function recordedBackup<T>(history:BackupHistory,draft:BackupDraft,work:()=>Promise<{value:T;patch?:Parameters<BackupHistory['update']>[1]}>,failurePatch?:(error:unknown)=>Parameters<BackupHistory['update']>[1]):Promise<T>{
 const id=await history.begin(draft)
 let result:{value:T;patch?:Parameters<BackupHistory['update']>[1]}
 try{result=await work()}catch(e){
  // A native restore can partially commit. Treat the result conservatively,
  // even when the exact native failure point is unavailable.
  try{await history.update(id,{state:draft.direction==='restore'||draft.kind==='clickhouse'?'uncertain':'failed',endedAt:Date.now(),error:'BACKUP_OPERATION_FAILED',...failurePatch?.(e)})}catch{}
  throw e
 }
 try{await history.update(id,{state:'completed',endedAt:Date.now(),...result.patch})}
 catch{throw Error('BACKUP_HISTORY: 操作已完成但历史保存失败，请核对结果，不要直接重试')}
 return result.value
}
