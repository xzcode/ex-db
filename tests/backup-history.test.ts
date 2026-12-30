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


test('B19 file observation distinguishes content changes, missing files and unreadable paths',async()=>{
 const {mkdtemp,rm,writeFile,mkdir}=await import('node:fs/promises')
 const {reviewNativeInput}=await import('../src/main/operations/native-tools')
 const {inspectBackupFile}=await import('../src/main/operations/backup-recovery')
 const dir=await mkdtemp(join(tmpdir(),'dbex-b19-review-')),file=join(dir,'backup.sql')
 try{
  await writeFile(file,'CREATE TABLE items(id INT);')
  const original=await reviewNativeInput(file)
  const r:BackupRecord={...draft,id:randomUUID(),state:'completed',startedAt:1,file,review:original}
  assert.equal((await inspectBackupFile(r)).integrity,'match')
  await writeFile(file,'')
  assert.equal((await inspectBackupFile(r)).integrity,'changed')
  await rm(file);assert.equal((await inspectBackupFile(r)).integrity,'missing')
  await mkdir(file);assert.equal((await inspectBackupFile(r)).integrity,'unavailable')
 }finally{await rm(dir,{recursive:true,force:true})}
})
test('B19 SQLite check-only validates exact isolated bytes and never publishes a restored file',async()=>{
 const {mkdtemp,rm,readFile,readdir,writeFile,stat}=await import('node:fs/promises')
 const {DatabaseSync}=await import('node:sqlite')
 const {checkSqliteBackupSnapshot}=await import('../src/main/operations/backup-recovery')
 const {reviewNativeInput}=await import('../src/main/operations/native-tools')
 const dir=await mkdtemp(join(tmpdir(),'dbex-b19-snapshot-')),source=join(dir,'source.sqlite')
 try{
  const db=new DatabaseSync(source);db.exec('CREATE TABLE items(id INTEGER, name TEXT); INSERT INTO items VALUES(7,\'fixture\')');db.close()
  const before=await readFile(source),digest=await reviewNativeInput(source),signal=new AbortController().signal
  let staged=''
  const checked=await checkSqliteBackupSnapshot(source,digest,signal,async path=>{
   staged=path;assert.notEqual(path,source)
   const copy=new DatabaseSync(path,{readOnly:true})
   try{assert.equal(copy.prepare('PRAGMA integrity_check').get()?.integrity_check,'ok');assert.equal(copy.prepare('SELECT name FROM items').get()?.name,'fixture')}finally{copy.close()}
  })
  assert.equal(checked.sha256,digest.sha256)
  assert.deepEqual(await readFile(source),before);assert.deepEqual(await readdir(dir),['source.sqlite'])
  await assert.rejects(stat(staged),/ENOENT/)
  await assert.rejects(checkSqliteBackupSnapshot(source,digest,signal,async path=>{await writeFile(path,Buffer.concat([before,Buffer.from('changed')]))}),/SQLite 验证期间文件发生变化/)
  await writeFile(source+'-wal','uncheckpointed')
  await assert.rejects(checkSqliteBackupSnapshot(source,digest,signal,async()=>{}),/独立且完整/)
 }finally{await rm(dir,{recursive:true,force:true})}
})
test('B19 server history observations retain the first terminal time and reject wrong job directions',async()=>{
 let rows:BackupRecord[]=[]
 const history=new BackupHistory({load:async()=>rows,save:async value=>{rows=structuredClone(value)}})
 await history.init()
 const id=await history.begin({...draft,kind:'clickhouse',format:'clickhouse',file:undefined,entity:'events',serverJob:'fixture-job',disk:'backups',serverFile:'archive'})
 await history.update(id,{state:'submitted'})
 const done=await history.observeServer(id,'BACKUP_CREATED',100)
 assert.equal(done.state,'completed');assert.equal(done.endedAt,100)
 const again=await history.observeServer(id,'BACKUP_CREATED',200)
 assert.equal(again.endedAt,100);assert.equal(again.verifiedAt,200)
 const hidden=await history.observeServer(id,undefined,300)
 assert.equal(hidden.state,'completed');assert.equal(hidden.serverStatus,'NOT_VISIBLE');assert.equal(hidden.endedAt,100)
 assert.equal((await history.observeServer(id,'CREATING_BACKUP',400)).state,'completed')
 assert.equal(history.get(id).serverStatus,'NOT_VISIBLE')
 await assert.rejects(history.observeServer(id,'RESTORED',500),/任务类型/)
 await assert.rejects(history.observeServer(id,'BACKUP_FAILED',500),/终态/)
 assert.equal((await history.observeServer(id,'BACKUP_CREATED',250)).serverStatus,'NOT_VISIBLE')
})
