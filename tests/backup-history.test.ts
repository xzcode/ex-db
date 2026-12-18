import assert from 'node:assert/strict'
import test from 'node:test'
import {randomUUID} from 'node:crypto'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {BackupHistory,recordedBackup,normalizeBackupHistory} from '../src/main/storage/backup-history'
import {restorableBackup,type BackupRecord,type BackupDraft} from '../src/shared/backup-history'
const draft:BackupDraft={kind:'mysql',format:'sql',connectionName:'test',host:'localhost',sessionId:randomUUID(),database:'app',direction:'backup',file:join(tmpdir(),'test.sql')}
const review={bytes:42,sha256:'a'.repeat(64),gzip:false,modifiedMs:1}
test('B9 encrypted history IO records a start before work, persists integrity, never replays',async()=>{
 let disk:BackupRecord[]=[]
 const io={load:async()=>disk,save:async(rows:BackupRecord[])=>{disk=structuredClone(rows)}}
 const h=new BackupHistory(io);await h.init()
 await recordedBackup(h,draft,async()=>{assert.equal(disk[0]!.state,'running');return {value:true,patch:{review}}})
 assert.equal(h.list()[0]!.state,'completed');assert(restorableBackup(h.list()[0]!))
 const interrupted=await h.begin({...draft,direction:'restore'})
 const next=new BackupHistory(io);await next.init();assert.equal(next.get(interrupted).state,'uncertain')
 await next.forget(interrupted);assert.equal(next.list().length,1)
 const record=next.list()[0]!
 assert.throws(()=>normalizeBackupHistory([{...record,file:'relative.sql'}]))
 assert.throws(()=>normalizeBackupHistory([{...record,review:{...review,sha256:'wrong'}}]))
})
test('B9 failed history initialization blocks writes and failed restores are uncertain',async()=>{
 let invoked=false
 const unready=new BackupHistory({load:async()=>[],save:async()=>{}})
 await assert.rejects(recordedBackup(unready,draft,async()=>{invoked=true;return {value:true}}))
 assert.equal(invoked,false)
 const h=new BackupHistory({load:async()=>[],save:async()=>{}});await h.init()
 await assert.rejects(recordedBackup(h,{...draft,direction:'restore'},async()=>{throw Error('native failure')}))
 assert.equal(h.list()[0]!.state,'uncertain')
 assert.equal(h.list()[0]!.error,'BACKUP_OPERATION_FAILED')
})

test('B9 Redis backup parameters and server job identity remain explicit',async()=>{
 const {normalizeRedisBackupRequest,sameBackupServer}=await import('../src/shared/backup-history')
 assert.deepEqual(normalizeRedisBackupRequest({direction:'restore',database:'0',replace:false}),{direction:'restore',database:'0',replace:false})
 assert.throws(()=>normalizeRedisBackupRequest({direction:'backup',database:'0',pattern:''}))
 const r={...draft,kind:'clickhouse' as const,format:'clickhouse' as const,id:randomUUID(),state:'submitted' as const,startedAt:1}
 assert(sameBackupServer(r,{id:r.sessionId,kind:'clickhouse',displayHost:r.host}))
 assert(!sameBackupServer(r,{id:randomUUID(),kind:'clickhouse',displayHost:r.host}))
})
test('B9 SQLite recovery validates an independent staged database and refuses overwrite',async()=>{
 const {mkdtemp,rm,writeFile,readFile}=await import('node:fs/promises')
 const {DatabaseSync}=await import('node:sqlite')
 const {restoreSqliteSnapshot}=await import('../src/main/operations/backup-recovery')
 const {reviewNativeInput}=await import('../src/main/operations/native-tools')
 const dir=await mkdtemp(join(tmpdir(),'dbex-recovery-test-')),source=join(dir,'source.sqlite'),dest=join(dir,'restore.sqlite')
 try{
  const db=new DatabaseSync(source);db.exec('CREATE TABLE items(id INTEGER); INSERT INTO items VALUES(7)');db.close()
  const digest=await reviewNativeInput(source),signal=new AbortController().signal
  const verify=async(path:string)=>{const d=new DatabaseSync(path,{readOnly:true});try{assert.equal(d.prepare('PRAGMA integrity_check').get()?.integrity_check,'ok')}finally{d.close()}}
  await restoreSqliteSnapshot(source,dest,digest,signal,verify)
  assert.deepEqual(await readFile(source),await readFile(dest))
  await assert.rejects(restoreSqliteSnapshot(source,dest,digest,signal,verify),/OUTPUT_EXISTS/)
  await writeFile(source+'-wal','uncheckpointed')
  await assert.rejects(restoreSqliteSnapshot(source,join(dir,'other.sqlite'),digest,signal,verify),/独立且完整/)
 }finally{await rm(dir,{recursive:true,force:true})}
})
