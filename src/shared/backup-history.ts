import type {DatabaseKind} from './types'
import type {NativeBackupOptions,NativeInputReview} from './native-backup'
export type BackupFormat='sql'|'archive'|'sqlite'|'redis'|'clickhouse'
export type BackupState='running'|'completed'|'failed'|'uncertain'|'submitted'
export type BackupIntegrity='match'|'changed'|'missing'|'unavailable'
export interface BackupRecord{
 id:string;kind:DatabaseKind;connectionId?:string;sessionId:string;connectionName:string;host:string;database:string;entity?:string
 direction:'backup'|'restore';format:BackupFormat;state:BackupState;startedAt:number;endedAt?:number;sourceDatabase?:string;sourceEntity?:string
 file?:string;review?:NativeInputReview;options?:NativeBackupOptions;sourceId?:string;outputFile?:string
 disk?:string;serverFile?:string;serverJob?:string;serverStatus?:string;targetEntity?:string
 pattern?:string;read?:number;committed?:number;skipped?:number;error?:string;integrity?:BackupIntegrity;verifiedAt?:number
}
export type BackupDraft=Omit<BackupRecord,'id'|'state'|'startedAt'|'endedAt'>
export interface MongoHistoryTarget{database:string;entity?:string;checkOnly?:boolean}
export interface RedisBackupRequest{direction:'backup'|'restore';database:string;pattern?:string;replace?:boolean}
export interface RedisArchiveSummary{records:number;expires:number;types:Record<string,number>}
export function normalizeRedisBackupRequest(input:unknown):RedisBackupRequest{
 if(!input||typeof input!=='object'||Array.isArray(input))throw Error('BACKUP_RECOVERY: Redis 存档参数无效')
 const x=input as Record<string,unknown>
 if(typeof x.database!=='string'||!/^\d{1,9}$/.test(x.database))throw Error('BACKUP_RECOVERY: Redis 存档参数无效')
 if(x.direction==='backup'&&typeof x.pattern==='string'&&x.pattern.length>0&&x.pattern.length<=1024&&!x.pattern.includes('\0'))return {direction:x.direction,database:x.database,pattern:x.pattern}
 if(x.direction==='restore'&&typeof x.replace==='boolean')return {direction:x.direction,database:x.database,replace:x.replace}
 throw Error('BACKUP_RECOVERY: Redis 存档参数无效')
}
export const backupFormats:Partial<Record<DatabaseKind,BackupFormat>>={mysql:'sql',mariadb:'sql',mongodb:'archive',sqlite:'sqlite',redis:'redis',clickhouse:'clickhouse'}
export function backupFormat(kind:DatabaseKind):BackupFormat{const format=backupFormats[kind];if(!format)throw Error('BACKUP_RECOVERY: 此数据库尚未接入原生备份工具');return format}
export function restorableBackup(r:BackupRecord){return r.direction==='backup'&&r.state==='completed'&&!!r.file&&!!r.review&&r.format!=='clickhouse'}
export function sameBackupServer(r:BackupRecord,session:{id:string;connectionId?:string;kind:DatabaseKind;displayHost:string}){return r.kind===session.kind&&r.host===session.displayHost&&(r.connectionId?session.connectionId===r.connectionId:r.sessionId===session.id)}


// A server job is not a local file. In particular, an absent row can mean
// that the server has purged its job log, not that the backup file is gone.
export function backupServerObservation(record:BackupRecord,status:string|undefined,at:number):Partial<Pick<BackupRecord,'serverStatus'|'verifiedAt'|'state'|'endedAt'|'error'>>{
 if(record.kind!=='clickhouse'||!record.serverJob||!Number.isFinite(at))throw Error('BACKUP_HISTORY: 备份历史不可用或格式无效')
 if(record.verifiedAt!==undefined&&at<record.verifiedAt)return {}
 const observed=status||'NOT_VISIBLE'
 const success=record.direction==='backup'?'BACKUP_CREATED':'RESTORED'
 const failures=record.direction==='backup'?['BACKUP_FAILED','BACKUP_CANCELLED']:['RESTORE_FAILED','RESTORE_CANCELLED']
 const terminal=['BACKUP_CREATED','RESTORED','BACKUP_FAILED','RESTORE_FAILED','BACKUP_CANCELLED','RESTORE_CANCELLED']
 if(terminal.includes(observed)&&observed!==success&&!failures.includes(observed))throw Error('BACKUP_RECOVERY: 服务端返回的任务类型与备份记录不一致')
 const state=observed===success?'completed':failures.includes(observed)?'failed':undefined
 // Keep the first terminal observation and do not reinterpret an old task as
 // a new one. A missing/nonterminal observation cannot undo known completion.
 if((record.state==='completed'||record.state==='failed')&&state&&record.state!==state)throw Error('BACKUP_RECOVERY: 服务端任务终态与备份记录不一致')
 if((record.state==='completed'||record.state==='failed')&&!state&&observed!=='NOT_VISIBLE')return {}
 return {serverStatus:observed,verifiedAt:at,...(state?{state,endedAt:record.state==='completed'||record.state==='failed'?record.endedAt??at:at,error:state==='failed'?'BACKUP_SERVER_FAILED':undefined}:{})}
}
