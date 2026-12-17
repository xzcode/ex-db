import test,{after,before,type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtempSync,rmSync} from 'node:fs'
import {chmod,mkdir,rename,rm,symlink,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {DatabaseSync} from 'node:sqlite'
import {buildSync} from 'esbuild'
import {AutomationExecutor,type AutomationExecutorDependencies} from '../src/main/automation/executor'
import type {AutomationApproval,AutomationSqlStep,AutomationStep,AutomationTask} from '../src/shared/automation'
import type {ConnectionConfig,SessionInfo} from '../src/shared/types'
import type {BackupRecord} from '../src/shared/backup-history'
import type {MigrationJob,MigrationPlan} from '../src/shared/migration'
import type {SyncJob} from '../src/shared/data-compare'
import {newConnectionConfig} from '../src/shared/connection-form'
import {SessionManager} from '../src/main/connections/manager'
import {MigrationService} from '../src/main/migration/service'
import {MigrationHistory} from '../src/main/migration/history'
import {DataCompareService} from '../src/main/data-compare/service'
import {SyncHistory} from '../src/main/data-compare/sync-history'
import {BackupHistory} from '../src/main/storage/backup-history'
import {planAutomationBatch,planScriptBatch} from '../src/main/operations/query-batch'
import {reviewNativeInput} from '../src/main/operations/native-tools'

const sourceId='71a0e478-e92c-4f55-9102-62acde79d7c1',targetId='71a0e478-e92c-4f55-9102-62acde79d7c2'
let workerFolder:string,worker:string
before(()=>{
 workerFolder=mkdtempSync(join(tmpdir(),'exdb-b13-worker-'));worker=join(workerFolder,'worker.cjs')
 buildSync({entryPoints:[fileURLToPath(new URL('../src/main/operations/sqlite-worker.ts',import.meta.url))],bundle:true,platform:'node',format:'cjs',target:'node22',outfile:worker,packages:'external',logLevel:'silent'})
})
after(()=>rmSync(workerFolder,{recursive:true,force:true}))
const query=(text:string,parameters:AutomationSqlStep['request']['parameters']=[])=>({database:'main',text,parameters,limit:100})
function task(steps:AutomationStep[]):AutomationTask{return {id:randomUUID(),revision:randomUUID(),name:'Automation fixture',schedule:{kind:'manual'},steps,onError:'stop',notification:'none',createdAt:Date.now(),updatedAt:Date.now(),enabled:false,authorized:false}}
const sql=(text:string,write=false,parameters:AutomationSqlStep['request']['parameters']=[]):AutomationSqlStep=>({id:randomUUID(),name:'SQL',type:'sql',connectionId:sourceId,request:query(text,parameters),write})
async function approval(executor:AutomationExecutor,value:AutomationTask):Promise<AutomationApproval>{return {revision:value.revision,approvedAt:Date.now(),bindings:(await executor.review(value)).bindings}}
async function run(executor:AutomationExecutor,value:AutomationTask,signal=new AbortController().signal){return executor.execute(value.steps[0]!,{task:value,approval:await approval(executor,value),runId:randomUUID(),signal})}
function database(path:string,action:(db:DatabaseSync)=>void){const db=new DatabaseSync(path);try{action(db)}finally{db.close()}}
function rows(path:string){const db=new DatabaseSync(path,{readOnly:true});try{return db.prepare('SELECT id,label FROM items ORDER BY id').all().map(row=>({...row}))}finally{db.close()}}
async function environment(t:TestContext){
 const folder=mkdtempSync(join(tmpdir(),'exdb-b13-executor-')),source=join(folder,'source.sqlite'),target=join(folder,'target.sqlite'),backups=join(folder,'backups')
 await mkdir(backups)
 database(source,db=>db.exec("CREATE TABLE items(id INTEGER PRIMARY KEY,label TEXT NOT NULL);INSERT INTO items VALUES(1,'source')"))
 database(target,db=>db.exec('CREATE TABLE items(id INTEGER PRIMARY KEY,label TEXT NOT NULL);CREATE TABLE unrelated(id INTEGER PRIMARY KEY)'))
 const configs=new Map<string,ConnectionConfig>([[sourceId,{...newConnectionConfig('sqlite'),id:sourceId,name:'Source',filePath:source}],[targetId,{...newConnectionConfig('sqlite'),id:targetId,name:'Target',filePath:target}]])
 const getConfig=(id:string)=>{const config=configs.get(id);if(!config)throw Error('CONNECTION_NOT_FOUND');return structuredClone(config)}
 let backupRecords:BackupRecord[]=[],migrationRecords:MigrationJob[]=[],syncRecords:SyncJob[]=[]
 const backupHistory=new BackupHistory({load:async()=>backupRecords,save:async values=>{backupRecords=structuredClone(values)}})
 const migrationHistory=new MigrationHistory({load:async()=>migrationRecords,save:async values=>{migrationRecords=structuredClone(values)}})
 const syncHistory=new SyncHistory({read:async()=>syncRecords,write:async values=>{syncRecords=structuredClone(values)}})
 const sessions=new SessionManager(undefined,worker),migrations=new MigrationService(getConfig,undefined,worker,migrationHistory),comparisons=new DataCompareService(getConfig,undefined,worker,syncHistory)
 await backupHistory.init();await migrations.init();await syncHistory.init()
 const dependencies:AutomationExecutorDependencies={getConfig,sessions,migrations,comparisons,backupHistory,getToolPath:()=>undefined,checkTool:async()=>false}
 const executor=new AutomationExecutor(dependencies)
 t.after(async()=>{await Promise.allSettled([sessions.closeAll(),migrations.closeAll(),comparisons.closeAll()]);await rm(folder,{recursive:true,force:true})})
 return {folder,source,target,backups,configs,sessions,migrations,comparisons,backupHistory,dependencies,executor}
}

test('automation preflights single and mixed SQL without relaxing the interactive script policy',()=>{
 assert.equal(planAutomationBatch('sqlite',query('INSERT INTO items(id,label) VALUES(?,?)',[2,'private-value']),true)[0]?.write,true)
 assert.equal(planAutomationBatch('mysql',query('SELECT 1;UPDATE items SET label=? WHERE id=?',['x',1]),true).length,2)
 assert.equal(planAutomationBatch('clickhouse',query('SELECT 1',{}),false).length,1)
 assert.throws(()=>planScriptBatch('sqlite',query('DELETE FROM items'),true),/至少需要两条/)
 assert.throws(()=>planAutomationBatch('sqlite',query('DELETE FROM items'),false),/SQL_POLICY/)
 assert.throws(()=>planAutomationBatch('sqlite',query("INSERT INTO items VALUES(2,'x');ATTACH 'elsewhere' AS unsafe"),true),/SQL_POLICY/)
 assert.throws(()=>planAutomationBatch('mysql',query('SELECT @@version'),false),/SQL_POLICY/)
 assert.throws(()=>planAutomationBatch('clickhouse',query('INSERT INTO items VALUES(1)',{}),true),/SQL_POLICY/)
})

test('native review binds exact task/config identity, omits secrets and does not connect',async t=>{
 const e=await environment(t),value=task([sql('SELECT ? AS value',false,['visible-review-parameter'])])
 e.configs.set(sourceId,{...newConnectionConfig('mysql'),id:sourceId,name:'Readable connection',password:'PRIVATE_AUTOMATION_PASSWORD',username:'tester'})
 e.sessions.connect=async()=>{throw Error('REVIEW_MUST_NOT_CONNECT')}
 const review=await e.executor.review(value),approved={revision:value.revision,approvedAt:Date.now(),bindings:review.bindings}
 assert.match(review.detail,/SELECT \? AS value/);assert.match(review.detail,/visible-review-parameter/)
 assert(!JSON.stringify(review).includes('PRIVATE_AUTOMATION_PASSWORD'))
 Object.assign(e.configs.get(sourceId)!,{name:'Renamed',group:'Moved',color:'blue',starred:true})
 await e.executor.validate(value,approved)
 e.configs.get(sourceId)!.host='different.example'
 await assert.rejects(e.executor.validate(value,approved),/AUTOMATION_APPROVAL/)
 e.configs.get(sourceId)!.host='127.0.0.1';e.configs.get(sourceId)!.password='CHANGED_PRIVATE_PASSWORD'
 await assert.rejects(e.executor.validate(value,approved),/AUTOMATION_APPROVAL/)
 const changed=structuredClone(value);changed.steps=[sql('SELECT 2')]
 await assert.rejects(e.executor.validate(changed,approved),/AUTOMATION_APPROVAL/)
})

test('an approval cannot execute a substituted step or revision',async t=>{
 const e=await environment(t),step=sql('SELECT * FROM items'),value=task([step]),approved=await approval(e.executor,value)
 await assert.rejects(e.executor.execute({...step,request:query('DELETE FROM items'),write:true},{task:value,approval:approved,runId:randomUUID(),signal:new AbortController().signal}),/AUTOMATION_APPROVAL/)
 await assert.rejects(e.executor.validate({...value,revision:randomUUID()},approved),/AUTOMATION_APPROVAL/)
 assert.deepEqual(rows(e.source),[{id:1,label:'source'}])
})

test('native review translates labels and schedule boundaries while preserving SQL and approval identity',async t=>{
 const e=await environment(t),value=task([sql('SELECT ? AS kept_verbatim',false,['RAW_PARAMETER'])])
 value.schedule={kind:'cron',expression:'15 2 * * *',timezone:'Asia/Kuala_Lumpur',startAt:Date.UTC(2030,0,1),endAt:Date.UTC(2030,11,31)}
 const approved=await approval(e.executor,value)
 e.dependencies.translate=(key,values=[])=>'TRANSLATED['+key.replace(/\{(\d+)\}/g,(_m,index)=>String(values[Number(index)]??''))+']'
 const review=await e.executor.review(value)
 assert.match(review.detail,/TRANSLATED\[调度\]/);assert.match(review.detail,/Asia\/Kuala_Lumpur/)
 assert.match(review.detail,/2030-01-01T00:00:00.000Z/);assert.match(review.detail,/2030-12-31T00:00:00.000Z/)
 assert.match(review.detail,/SELECT \? AS kept_verbatim/);assert.match(review.detail,/RAW_PARAMETER/)
 assert(!review.detail.includes('"kind":"cron"'))
 assert.deepEqual(review.bindings,approved.bindings)
 await e.executor.validate(value,approved)
})

test('unknown all-caps driver error prefixes cannot leak into automation history',async t=>{
 const e=await environment(t)
 e.sessions.execute=async()=>{throw Error('PRIVATE_VALUE_IN_PREFIX: SELECT PRIVATE_ROW_CONTENT')}
 const result=await run(e.executor,task([sql('SELECT * FROM items')]))
 assert.equal(result.state,'failed');assert.match(result.error||'',/^AUTOMATION_STEP:/)
 assert(!JSON.stringify(result).includes('PRIVATE_VALUE'));assert(!JSON.stringify(result).includes('PRIVATE_ROW'))
})

test('real SQLite single and multiple write statements run on disposable sessions and expose only counts',async t=>{
 const e=await environment(t)
 const single=await run(e.executor,task([sql('INSERT INTO items VALUES(?,?)',true,[2,'PRIVATE_ROW_CONTENT'])]))
 assert.equal(single.state,'completed');assert.equal(single.counts?.affectedRows,1)
 assert(!JSON.stringify(single).includes('PRIVATE_ROW_CONTENT'));assert(!JSON.stringify(single).includes('INSERT'))
 const multiple=await run(e.executor,task([sql("UPDATE items SET label='updated' WHERE id=1;INSERT INTO items VALUES(3,'third')",true)]))
 assert.equal(multiple.state,'completed');assert.equal(multiple.counts?.completed,2)
 assert.deepEqual(rows(e.source),[{id:1,label:'updated'},{id:2,label:'PRIVATE_ROW_CONTENT'},{id:3,label:'third'}])
 assert.deepEqual(rows(e.target),[])
 assert.equal((await run(e.executor,task([sql('SELECT * FROM items;SELECT count(*) FROM items')]))).state,'completed')
})

test('a SQL error after a committed write is uncertain and never replays or logs raw driver content',async t=>{
 const e=await environment(t),step=sql("INSERT INTO items VALUES(2,'committed');UPDATE missing_table SET label='PRIVATE_SQL_MARKER'",true)
 const result=await run(e.executor,task([step]))
 assert.equal(result.state,'uncertain');assert.equal(result.counts?.completed,1)
 assert.equal(rows(e.source).length,2)
 assert(!JSON.stringify(result).includes('PRIVATE_SQL_MARKER'));assert(!JSON.stringify(result).includes('missing_table'))
})

test('cancellation after a write remains uncertain and preserves an independent user connection',async t=>{
 const e=await environment(t),interactive=new SessionManager(undefined,worker),controller=new AbortController()
 const user=await interactive.connect(e.configs.get(sourceId)!,sourceId)
 t.after(()=>interactive.closeAll())
 const original=e.sessions.execute.bind(e.sessions)
 e.sessions.execute=async(id,operation)=>{const result=await original(id,operation);controller.abort();return result}
 const result=await run(e.executor,task([sql("INSERT INTO items VALUES(2,'cancelled-after-write')",true)]),controller.signal)
 assert.equal(result.state,'uncertain')
 assert.equal(interactive.info(user.id).writable,false)
 assert.equal((await interactive.execute(user.id,{action:'mysql.query',database:'main',sql:'SELECT count(*) n FROM items'})).rows[0]?.n,'2')
})

test('replacing an approved directory inode or redirecting its symlink revokes backup execution',async t=>{
 const e=await environment(t),value=task([{id:randomUUID(),name:'Backup',type:'backup',connectionId:sourceId,database:'main',directory:e.backups}]),approved=await approval(e.executor,value)
 await rename(e.backups,e.backups+'-old');await mkdir(e.backups)
 await assert.rejects(e.executor.validate(value,approved),/AUTOMATION_APPROVAL/)
 if(process.platform!=='win32'){
  const link=join(e.folder,'selected-directory');await symlink(e.backups,link)
  const linked=task([{...value.steps[0]!,type:'backup',connectionId:sourceId,database:'main',directory:link}]),a=await approval(e.executor,linked)
  await rm(link);await symlink(e.backups+'-old',link)
  await assert.rejects(e.executor.validate(linked,a),/AUTOMATION_APPROVAL/)
 }
 assert.deepEqual(e.backupHistory.list(),[])
})

function fakeSessions(getConfig:()=>ConnectionConfig):AutomationExecutorDependencies['sessions']{
 let info:SessionInfo|undefined
 return {
  async connect(config,connectionId){info={id:randomUUID(),connectionId,name:config.name,kind:config.kind,displayHost:config.host,writable:false,transaction:false};return info},
  async disconnect(){},async setWriteAccess(){throw Error('NO_WRITE_UNLOCK_FOR_BACKUP')},async execute(){throw Error('NO_SQL_FOR_NATIVE_BACKUP')},async backupSqlite(){throw Error('NOT_SQLITE')},
  async external(_id,_write,work){return work(getConfig(),new AbortController().signal)},
  async routedExternal(_id,_write,work){return work(getConfig(),new AbortController().signal)},
 }
}

test('native backup uses the configured fixed task and binds the actual executable without invoking it during review',async t=>{
 const e=await environment(t),tool=join(e.folder,'fake-dump'),other=join(e.folder,'other-dump')
 await writeFile(tool,'test executable');await chmod(tool,0o700);await writeFile(other,'other executable')
 e.configs.set(sourceId,{...newConnectionConfig('mysql'),id:sourceId,name:'MySQL fixture',password:'PRIVATE_NATIVE_PASSWORD'})
 e.dependencies.sessions=fakeSessions(()=>e.configs.get(sourceId)!)
 let selected=tool,calls=0
 e.dependencies.getToolPath=name=>name==='mysqldump'?selected:undefined;e.dependencies.checkTool=async()=>true
 e.dependencies.runNativeTool=async(path,kind,config,database,entity,file,_signal,_route,options)=>{
  calls++;assert.equal(path,tool);assert.equal(kind,'mysql-backup');assert.equal(database,'application');assert.equal(entity,undefined)
  assert.equal(config.password,'PRIVATE_NATIVE_PASSWORD');assert.equal(options?.kind,'sql');assert.equal(options?.kind==='sql'&&options.dropTable,false)
  await writeFile(file,'-- synthetic native dump\n',{flag:'wx',mode:0o600});return reviewNativeInput(file)
 }
 const value=task([{id:randomUUID(),name:'Native backup',type:'backup',connectionId:sourceId,database:'application',directory:e.backups}]),approved=await approval(e.executor,value)
 assert.equal(calls,0)
 const result=await e.executor.execute(value.steps[0]!,{task:value,approval:approved,runId:randomUUID(),signal:new AbortController().signal})
 assert.equal(result.state,'completed');assert.equal(calls,1);assert(!JSON.stringify(result).includes('PRIVATE_NATIVE_PASSWORD'))
 selected=other
 await assert.rejects(e.executor.validate(value,approved),/AUTOMATION_APPROVAL/)
})

test('Redis scheduled backup fixes SCAN scope and records the existing archive pipeline outcome',async t=>{
 const e=await environment(t)
 e.configs.set(sourceId,{...newConnectionConfig('redis'),id:sourceId,name:'Redis fixture',redisDb:2})
 e.dependencies.sessions=fakeSessions(()=>e.configs.get(sourceId)!)
 let calls=0
 e.dependencies.transferRedisArchive=async(_config,request,path,_stamp,job)=>{
  calls++;assert.equal(request.direction,'export');assert.equal(request.database,'2');assert.equal(request.redisPattern,'orders:*')
  await writeFile(path,'',{flag:'wx',mode:0o600});job.read=3;job.skipped=3;job.committed=0
 }
 const value=task([{id:randomUUID(),name:'Redis archive',type:'backup',connectionId:sourceId,database:'2',redisPattern:'orders:*',directory:e.backups}])
 assert.match((await e.executor.review(value)).detail,/SCAN/)
 const result=await run(e.executor,value)
 assert.equal(calls,1);assert.equal(result.state,'completed');assert.equal(result.counts?.read,3)
 assert.equal(e.backupHistory.list()[0]?.review?.bytes,0)
})

test('real structure synchronization uses explicit objects and ignores unrelated target tables',async t=>{
 const e=await environment(t)
 database(e.target,db=>db.exec('DROP TABLE items'))
 const value=task([{id:randomUUID(),name:'Schema sync',type:'migration',request:{source:{connectionId:sourceId,database:'main'},target:{connectionId:targetId,database:'main'},mode:'schema',objects:['items']}}])
 const seenOwners:number[]=[],preview=e.migrations.preview.bind(e.migrations)
 e.migrations.preview=async(owner,...args)=>{seenOwners.push(owner);return preview(owner,...args)}
 const result=await run(e.executor,value)
 assert.equal(result.state,'completed');assert.equal(result.reference?.kind,'migration');assert.equal(result.counts?.created,1)
 assert.deepEqual(rows(e.target),[])
 database(e.target,db=>assert.equal(db.prepare("SELECT count(*) n FROM sqlite_master WHERE name='unrelated'").get()?.n,1))
 assert.equal((await run(e.executor,value)).summary,'结构没有需要执行的变化')
 assert(seenOwners.every(id=>id<0));assert.equal(new Set(seenOwners).size,seenOwners.length)
})

test('migration dependency expansion, changed mappings and manual-review plans cannot reach start',async t=>{
 const e=await environment(t),request={source:{connectionId:sourceId,database:'main'},target:{connectionId:targetId,database:'main'},mode:'data' as const,objects:['items'],policy:'append' as const}
 const value=task([{id:randomUUID(),name:'Transfer',type:'migration',request}])
 let starts=0
 e.migrations.start=()=>{starts++;throw Error('MUST_NOT_START')}
 for(const entry of [
  {id:'extra',name:'outside_scope',action:'copy' as const,executable:true,transfer:true},
  {id:'mapped',name:'items',targetName:'outside_target',action:'copy' as const,executable:true,transfer:true},
  {id:'review',name:'items',action:'review' as const,executable:false,transfer:false},
 ]){
  e.migrations.preview=async()=>({id:randomUUID(),request,sourceLabel:'Source',targetLabel:'Target',sourceKind:'sqlite',targetKind:'sqlite',expiresAt:Date.now()+10000,steps:[{...entry,sql:[],changes:[]}]} satisfies MigrationPlan)
  assert.equal((await run(e.executor,value)).state,'failed')
 }
 assert.equal(starts,0);assert.deepEqual(rows(e.target),[])
})

test('zero-row replacement still counts as committed effects when the child checkpoint fails',async t=>{
 const e=await environment(t)
 database(e.source,db=>db.exec('DELETE FROM items'))
 database(e.target,db=>db.exec("INSERT INTO items VALUES(9,'will-be-removed')"))
 let injected=false
 const history=new MigrationHistory({load:async()=>[],save:async jobs=>{
  if(!injected&&jobs.some(job=>job.state==='running'&&job.completed.length>0)){injected=true;throw Error('TEST_CHECKPOINT_FAILURE')}
 }})
 const migrations=new MigrationService(e.dependencies.getConfig,undefined,worker,history)
 await migrations.init();e.dependencies.migrations=migrations;t.after(()=>migrations.closeAll())
 const value=task([{id:randomUUID(),name:'Replace table',type:'migration',request:{source:{connectionId:sourceId,database:'main'},target:{connectionId:targetId,database:'main'},mode:'data',objects:['items'],policy:'replace'}}])
 const result=await run(e.executor,value)
 assert(injected);assert.equal(result.state,'uncertain');assert.equal(result.counts?.committed,0)
 assert.deepEqual(rows(e.target),[])
})

test('ClickHouse scheduled writes/local backups and complex synchronization targets remain blocked',async t=>{
 const e=await environment(t)
 const requests=[{source:{connectionId:sourceId,database:'main',entity:'items'},target:{connectionId:targetId,database:'main',entity:'items'}}]
 database(e.target,db=>db.exec("INSERT INTO items VALUES(1,'old');CREATE TRIGGER audit AFTER UPDATE ON items BEGIN SELECT 1; END"))
 const result=await run(e.executor,task([{id:randomUUID(),name:'Unsupported target',type:'sync',requests,kinds:['changed']}]))
 assert.equal(result.state,'failed');assert.deepEqual(rows(e.target),[{id:1,label:'old'}])
 e.configs.set(sourceId,{...newConnectionConfig('clickhouse'),id:sourceId,name:'ClickHouse'})
 e.configs.set(targetId,{...newConnectionConfig('clickhouse'),id:targetId,name:'ClickHouse target',host:'target.example'})
 await assert.rejects(e.executor.review(task([{id:randomUUID(),name:'Backup',type:'backup',connectionId:sourceId,database:'default',directory:e.backups}])),/不支持定时本地备份/)
 await assert.rejects(e.executor.review(task([{id:randomUUID(),name:'Sync',type:'sync',requests,kinds:['changed']}])) ,/不支持自动写入同步/)
})
