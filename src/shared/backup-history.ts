import type {DatabaseKind} from './types'
import type {NativeBackupOptions,NativeInputReview} from './native-backup'
export type BackupFormat='sql'|'archive'|'sqlite'|'redis'|'clickhouse'
export type BackupState='running'|'completed'|'failed'|'uncertain'|'submitted'
export type BackupIntegrity='match'|'changed'|'missing'|'unavailable'
export interface BackupRecord{
 id:string;kind:DatabaseKind;connectionId?:string;sessionId:string;connectionName:string;host:string;database:string;entity?:string
 direction:'backup'|'restore';format:BackupFormat;state:BackupState;startedAt:number;endedAt?:number
 file?:string;review?:NativeInputReview;options?:NativeBackupOptions;sourceId?:string;outputFile?:string
 disk?:string;serverFile?:string;serverJob?:string;serverStatus?:string;targetEntity?:string
 pattern?:string;read?:number;committed?:number;skipped?:number;error?:string;integrity?:BackupIntegrity;verifiedAt?:number
}
export type BackupDraft=Omit<BackupRecord,'id'|'state'|'startedAt'|'endedAt'>
export const backupFormats:Record<DatabaseKind,BackupFormat>={mysql:'sql',mariadb:'sql',mongodb:'archive',sqlite:'sqlite',redis:'redis',clickhouse:'clickhouse'}
export function restorableBackup(r:BackupRecord){return r.direction==='backup'&&r.state==='completed'&&!!r.file&&!!r.review&&r.format!=='clickhouse'}
export function sameBackupServer(r:BackupRecord,session:{id:string;connectionId?:string;kind:DatabaseKind;displayHost:string}){return r.kind===session.kind&&r.host===session.displayHost&&(r.connectionId?session.connectionId===r.connectionId:r.sessionId===session.id)}
