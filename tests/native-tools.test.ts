import test from 'node:test'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import { newConnectionConfig } from '../src/shared/connection-form'
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {createHash} from 'node:crypto'
import {normalizeNativeBackup} from '../src/shared/native-backup'
import { nativeToolCommand, nativeToolEnvironment, toolVersion,reviewNativeInput } from '../src/main/operations/native-tools'
test('native tools use structured args and private credential files rather than argv secrets',()=>{
 const cfg={...newConnectionConfig('mysql'),name:'local',password:'secret"\\pw'}
 const cmd=nativeToolCommand('mysql-backup',cfg,'app',undefined,'/tmp/private.cnf','/tmp/dump.sql')
 assert.ok(cmd.args.includes('--defaults-file=/tmp/private.cnf'));assert.ok(!cmd.args.join(' ').includes('secret'))
 assert.match(cmd.contents,/password=/);assert.throws(()=>nativeToolCommand('mysql-backup',{...cfg,ssh:{...cfg.ssh,enabled:true}},'app',undefined,'/tmp/private.cnf','/tmp/dump.sql'),/NATIVE_TOOL_CONNECTION/)
 const mongo={...newConnectionConfig('mongodb'),name:'local',username:'user',password:'a&b'}
 const archive=nativeToolCommand('mongo-restore',mongo,'app',undefined,'/tmp/private.yml','/tmp/dump.archive')
 assert.ok(archive.args.includes('--nsInclude=app.*'));assert.ok(!archive.args.join(' ').includes('a&b'));assert.ok(archive.contents.includes('a%26b'))
 assert.ok(!archive.args.includes('--drop'))
})
test('native tool version performs a real shell-free executable invocation',async()=>{
 assert.match(await toolVersion(process.execPath),/^v\d+\./)
})

test('native tools allow verified single-host TLS and explicitly routed non-TLS endpoints without downgrading security',()=>{
 const mysql=newConnectionConfig('mysql'),maria=newConnectionConfig('mariadb'),mongo=newConnectionConfig('mongodb')
 const tls={...mysql.tls,enabled:true,caPath:'/tmp/ca.pem'}
 const direct=nativeToolCommand('mysql-backup',{...mysql,tls},'app',undefined,'/tmp/client.cnf','/tmp/dump.sql')
 assert(direct.args.includes('--ssl-mode=VERIFY_IDENTITY'));assert.match(direct.contents,/ssl-ca=/)
 const mariadb=nativeToolCommand('mariadb-backup',{...maria,tls},'app',undefined,'/tmp/client.cnf','/tmp/dump.sql')
 assert(mariadb.args.includes('--ssl-verify-server-cert'))
 const routed={...mysql,ssh:{...mysql.ssh,enabled:true}}
 const via=nativeToolCommand('mysql-backup',routed,'app',undefined,'/tmp/client.cnf','/tmp/dump.sql',{host:'127.0.0.1',port:51234})
 assert.match(via.contents,/port=51234/);assert.match(via.contents,/host="127.0.0.1"/)
 assert.throws(()=>nativeToolCommand('mysql-backup',{...routed,tls},'app',undefined,'/tmp/client.cnf','/tmp/dump.sql',{host:'127.0.0.1',port:51234}),/NATIVE_TOOL_CONNECTION/)
 assert.throws(()=>nativeToolCommand('mysql-backup',routed,'app',undefined,'/tmp/client.cnf','/tmp/dump.sql',{host:'remote',port:51234}),/NATIVE_TOOL_CONNECTION/)
 const m=nativeToolCommand('mongo-backup',{...mongo,tls},'app',undefined,'/tmp/client.yml','/tmp/dump.archive')
 assert(m.args.includes('--sslCAFile=/tmp/ca.pem'));assert.match(m.contents,/tls=true/)
 assert.throws(()=>nativeToolCommand('mongo-backup',{...mongo,tls:{...tls,certPath:'/tmp/cert.pem'}},'app',undefined,'/tmp/client.yml','/tmp/dump.archive'),/NATIVE_TOOL_CONNECTION/)
})


test('MySQL 8.0 and 8.4 native tools isolate login paths and ambient client overrides without newer flags',()=>{
 const config={...newConnectionConfig('mysql'),name:'fixture',tls:{enabled:true,caPath:'/tmp/ca.pem'}}
 for(const task of ['mysql-backup','mysql-restore'] as const){
  const cmd=nativeToolCommand(task,config,'app',undefined,'/tmp/dbex-private/client.cnf','/tmp/output.sql')
  assert.equal(cmd.args[0],'--defaults-file=/tmp/dbex-private/client.cnf')
  assert(!cmd.args.includes('--no-login-paths'))
  assert(cmd.args.includes('--ssl-mode=VERIFY_IDENTITY'))
  const env=nativeToolEnvironment(cmd.args,{PATH:'/fixture/bin',MYSQL_PWD:'ambient-password',MYSQL_TEST_LOGIN_FILE:'/home/user/.mylogin.cnf',MYSQL_GROUP_SUFFIX:'_other',mysql_host:'other-host'})
  assert.equal(env?.PATH,'/fixture/bin')
  assert.equal(env?.MYSQL_TEST_LOGIN_FILE,join('/tmp/dbex-private','.dbex-no-login.cnf'))
  assert.equal(env?.MYSQL_PWD,undefined)
  assert.equal(env?.MYSQL_GROUP_SUFFIX,undefined)
  assert.equal(env?.mysql_host,undefined)
 }
 assert.equal(nativeToolEnvironment(['--version'],{}),undefined)
})

test('B9 backup options use exact object argv, separate structure/data, and reject unsafe combinations',()=>{
 const cfg=newConnectionConfig('mysql'),defaults={kind:'sql' as const,mode:'schema' as const,tables:['items','view with space'],triggers:true,routines:false,events:false,dropTable:false,gzip:true}
 const cmd=nativeToolCommand('mysql-backup',cfg,'app',undefined,'/tmp/private.cnf','/tmp/dump.sql.gz',undefined,defaults)
 assert(cmd.args.includes('--no-data'))
 assert(cmd.args.includes('--skip-add-drop-table'))
 assert(cmd.args.includes('--set-gtid-purged=OFF'))
 assert.deepEqual(cmd.args.slice(-4),['--','app','items','view with space'])
 assert.throws(()=>normalizeNativeBackup('mysql-backup',{...defaults,tables:['--all-databases']}),/NATIVE_BACKUP/)
 assert.throws(()=>normalizeNativeBackup('mysql-backup',{...defaults,events:true}),/NATIVE_BACKUP/)
 assert.throws(()=>normalizeNativeBackup('mysql-backup',{...defaults,mode:'data'}),/NATIVE_BACKUP/)
 assert.throws(()=>normalizeNativeBackup('mysql-restore',defaults),/NATIVE_BACKUP/)
 const mongo=newConnectionConfig('mongodb')
 assert(nativeToolCommand('mongo-backup',mongo,'app','items','/tmp/private.yml','/tmp/dump.archive.gz',undefined,{kind:'mongo',gzip:true}).args.includes('--gzip'))
 const restore=nativeToolCommand('mongo-restore',mongo,'app','items','/tmp/private.yml','/tmp/input.gz',undefined,undefined,true)
 assert(restore.args.includes('--gzip'))
 assert(!restore.args.includes('--drop'))
})
test('B9 input review hashes exact bytes, recognizes compression and copies privately',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'dbex-review-test-'))
 try{
  const path=join(dir,'backup.gz'),copy=join(dir,'copy')
  const bytes=Buffer.concat([Buffer.from([0x1f,0x8b]),Buffer.alloc(2*1024*1024+17,42)])
  await writeFile(path,bytes)
  const review=await reviewNativeInput(path,undefined,copy)
  assert.equal(review.bytes,bytes.length)
  assert.equal(review.sha256,createHash('sha256').update(bytes).digest('hex'))
  assert.equal(review.gzip,true)
  assert.deepEqual(await readFile(copy),bytes)
  await writeFile(path,'different')
  assert.notEqual((await reviewNativeInput(path)).sha256,review.sha256)
  const controller=new AbortController();controller.abort()
  await assert.rejects(reviewNativeInput(path,controller.signal),/CANCELLED/)
 }finally{await rm(dir,{recursive:true,force:true})}
})

test('B9 MongoDB native dry-run and exact namespace remapping',()=>{
 const cfg=newConnectionConfig('mongodb')
 const plan={sourceDatabase:'original',sourceEntity:'items',mode:'check' as const}
 const cmd=nativeToolCommand('mongo-restore',cfg,'recovery','items_copy','/tmp/private.yml','/tmp/input.gz',undefined,undefined,true,plan)
 assert(cmd.args.includes('--dryRun'));assert(cmd.args.includes('--gzip'));assert(cmd.args.includes('--nsInclude=original.items'))
 assert(cmd.args.includes('--nsFrom=original.items'));assert(cmd.args.includes('--nsTo=recovery.items_copy'));assert(!cmd.args.includes('--drop'))
 assert.throws(()=>nativeToolCommand('mongo-restore',cfg,'admin','items_copy','/tmp/private.yml','/tmp/input.gz',undefined,undefined,true,plan),/命名空间/)
 assert.throws(()=>nativeToolCommand('mongo-restore',cfg,'recovery','items_copy','/tmp/private.yml','/tmp/input.gz',undefined,undefined,true,{...plan,sourceEntity:'$variable$'}),/命名空间/)
})
