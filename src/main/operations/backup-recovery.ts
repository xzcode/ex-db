import {open,stat,mkdtemp,rm,realpath} from 'node:fs/promises'
import {join,dirname} from 'node:path'
import {tmpdir} from 'node:os'
import type {BackupRecord,BackupIntegrity} from '../../shared/backup-history'
import {checkAborted} from './common'
import {reviewNativeInput} from './native-tools'
import {publishNewFile} from './publish-file'
import type {NativeInputReview} from '../../shared/native-backup'
const invalid=()=>Error('BACKUP_RECOVERY: 请选择独立且完整的 SQLite 备份文件')
export const matchingReview=(a:NativeInputReview,b:NativeInputReview)=>a.bytes===b.bytes&&a.sha256===b.sha256&&a.gzip===b.gzip
export async function assertSqliteSnapshot(path:string){
 const resolved=await realpath(path)
 for(const suffix of ['-wal','-journal']){
  try{const s=await stat(resolved+suffix);if(s.size>0)throw invalid()}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e}
 }
 const file=await open(resolved,'r')
 try{const header=Buffer.alloc(100),r=await file.read(header,0,100,0);if(r.bytesRead!==100||header.subarray(0,16).toString('ascii')!=='SQLite format 3\0')throw invalid()}finally{await file.close()}
 return resolved
}
/** Check a private, exact copy. The validation never opens the live source as
 * a database and never publishes a destination during a check-only operation. */
async function withVerifiedSqliteSnapshot<T>(source:string,base:string,expected:NativeInputReview,signal:AbortSignal,validate:(path:string,signal:AbortSignal)=>Promise<void>,use:(path:string,actual:NativeInputReview)=>Promise<T>){
 const path=await assertSqliteSnapshot(source),dir=await mkdtemp(join(base,'.dbex-restore-'))
 try{
  const staged=join(dir,'restored.sqlite'),actual=await reviewNativeInput(path,signal,staged)
  await assertSqliteSnapshot(path)
  if(!matchingReview(expected,actual)||actual.gzip)throw Error('NATIVE_BACKUP: 文件在审阅后发生变化')
  await validate(staged,signal)
  await assertSqliteSnapshot(staged)
  if(!matchingReview(actual,await reviewNativeInput(staged,signal)))throw Error('BACKUP_RECOVERY: SQLite 验证期间文件发生变化')
  checkAborted(signal)
  return await use(staged,actual)
 }finally{await rm(dir,{recursive:true,force:true})}
}
export function checkSqliteBackupSnapshot(source:string,expected:NativeInputReview,signal:AbortSignal,validate:(path:string,signal:AbortSignal)=>Promise<void>){
 return withVerifiedSqliteSnapshot(source,tmpdir(),expected,signal,validate,async(_staged,actual)=>actual)
}
/** Never restore over a running database or an existing file. */
export function restoreSqliteSnapshot(source:string,destination:string,expected:NativeInputReview,signal:AbortSignal,validate:(path:string,signal:AbortSignal)=>Promise<void>){
 return withVerifiedSqliteSnapshot(source,dirname(destination),expected,signal,validate,async(staged,actual)=>{
  await publishNewFile(staged,destination,signal)
  return actual
 })
}
/** File observation only. Persistence errors are not file-integrity errors. */
export async function inspectBackupFile(record:BackupRecord):Promise<{integrity:BackupIntegrity;verifiedAt:number}>{
 if(!record.file||!record.review)throw Error('BACKUP_HISTORY: 此记录没有可校验的备份文件')
 let integrity:BackupIntegrity
 try{
  const actual=await reviewNativeInput(record.file,undefined,undefined,true)
  integrity=matchingReview(record.review,actual)?'match':'changed'
 }catch(e){
  integrity=(e as NodeJS.ErrnoException).code==='ENOENT'?'missing':e instanceof Error&&e.message==='NATIVE_BACKUP: 文件在审阅后发生变化'?'changed':'unavailable'
 }
 return {integrity,verifiedAt:Date.now()}
}
