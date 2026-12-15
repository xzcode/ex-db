import type {NativeToolTask} from './preferences'
export interface SqlBackupOptions{kind:'sql';mode:'full'|'schema'|'data';tables:string[];triggers:boolean;routines:boolean;events:boolean;dropTable:boolean;gzip:boolean}
export interface MongoBackupOptions{kind:'mongo';gzip:boolean}
export type NativeBackupOptions=SqlBackupOptions|MongoBackupOptions
export interface NativeInputReview{bytes:number;sha256:string;gzip:boolean;modifiedMs:number}
export const sqlBackupTask=(task:NativeToolTask)=>task==='mysql-backup'||task==='mariadb-backup'
export const nativeBackupTask=(task:NativeToolTask)=>sqlBackupTask(task)||task==='mongo-backup'
const invalid=()=>Error('NATIVE_BACKUP: 备份范围或选项无效')
export function normalizeNativeBackup(task:NativeToolTask,input:unknown):NativeBackupOptions|undefined{
 // Undefined preserves the existing native-tool interface and dump defaults.
 if(input===undefined)return undefined
 if(!input||typeof input!=='object'||Array.isArray(input)||!nativeBackupTask(task))throw invalid()
 const x=input as Record<string,unknown>
 if(task==='mongo-backup'){
  if(x.kind!=='mongo'||typeof x.gzip!=='boolean'||Object.keys(x).some(k=>!['kind','gzip'].includes(k)))throw invalid()
  return {kind:'mongo',gzip:x.gzip}
 }
 if(x.kind!=='sql'||!['full','schema','data'].includes(String(x.mode))||!Array.isArray(x.tables)||Object.keys(x).some(k=>!['kind','mode','tables','triggers','routines','events','dropTable','gzip'].includes(k)))throw invalid()
 const mode=x.mode as SqlBackupOptions['mode']
 const tables=x.tables.map(v=>{
  // Exact native argv names after the explicit -- separator. Reject options,
  // glob-like special names and controls; allow normal quoted SQL identifiers.
  if(typeof v!=='string'||!v||v!==v.trim()||v.startsWith('-')||new TextEncoder().encode(v).length>256||/[\u0000-\u001f\u007f*?]/.test(v))throw invalid()
  return v
 })
 if(new Set(tables).size!==tables.length||new TextEncoder().encode(JSON.stringify(tables)).length>128*1024)throw invalid()
 const {triggers,routines,events,dropTable,gzip}=x
 if(typeof triggers!=='boolean'||typeof routines!=='boolean'||typeof events!=='boolean'||typeof dropTable!=='boolean'||typeof gzip!=='boolean')throw invalid()
 if(mode==='data'&&(triggers||routines||events||dropTable)||tables.length&&(routines||events))throw invalid()
 return {kind:'sql',mode,tables,triggers,routines,events,dropTable,gzip}
}
export function sqlBackupArgs(options:SqlBackupOptions):string[]{
 return [...(options.mode==='schema'?['--no-data']:options.mode==='data'?['--no-create-info','--skip-add-locks']:[]),
  options.triggers?'--triggers':'--skip-triggers',options.dropTable?'--add-drop-table':'--skip-add-drop-table',
  ...(options.routines?['--routines']:[]),...(options.events?['--events']:[])]
}
