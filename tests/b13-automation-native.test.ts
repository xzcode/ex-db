import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtempSync,rmSync,mkdirSync} from 'node:fs'
import {stat} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {DatabaseSync} from 'node:sqlite'
import {buildSync} from 'esbuild'
import {AutomationService} from '../src/main/automation/service'
import {AutomationExecutor} from '../src/main/automation/executor'
import {SessionManager} from '../src/main/connections/manager'
import {MigrationService} from '../src/main/migration/service'
import {MigrationHistory} from '../src/main/migration/history'
import {DataCompareService} from '../src/main/data-compare/service'
import {SyncHistory} from '../src/main/data-compare/sync-history'
import {BackupHistory} from '../src/main/storage/backup-history'
import type {AutomationStep,AutomationTaskInput,AutomationTask} from '../src/shared/automation'
import type {ConnectionConfig} from '../src/shared/types'

/** These fixtures use fresh temporary SQLite files and the real worker process.
 * No saved application connection, user database or native dialog is replaced. */
async function fixture(){
 const folder=mkdtempSync(join(tmpdir(),'exdb-b13-native-')),worker=join(folder,'sqlite-worker.cjs')
 const sourcePath=join(folder,'source.sqlite'),targetPath=join(folder,'target.sqlite'),directory=join(folder,'backups')
 mkdirSync(directory,{mode:0o700})
 const source=new DatabaseSync(sourcePath),target=new DatabaseSync(targetPath)
 source.exec("CREATE TABLE items(id INTEGER PRIMARY KEY, name TEXT NOT NULL); INSERT INTO items VALUES(1,'private source value'),(2,'second'); CREATE TABLE extra(id INTEGER PRIMARY KEY, title TEXT)")
 source.close();target.close()
 buildSync({entryPoints:[fileURLToPath(new URL('../src/main/operations/sqlite-worker.ts',import.meta.url))],bundle:true,platform:'node',format:'cjs',target:'node22',outfile:worker,packages:'external',logLevel:'silent'})
 const sourceId=randomUUID(),targetId=randomUUID()
 const config=(id:string,name:string,filePath:string):ConnectionConfig=>({id,name,kind:'sqlite',filePath,ssh:{enabled:false,host:'',port:22,username:'',authMode:'agent'},tls:{enabled:false},connectTimeoutMs:5000})
 const configs=new Map([[sourceId,config(sourceId,'Automation source',sourcePath)],[targetId,config(targetId,'Automation target',targetPath)]])
 const getConfig=(id:string)=>{const c=configs.get(id);if(!c)throw Error('CONNECTION_NOT_FOUND');return structuredClone(c)}
 const sessions=new SessionManager(undefined,worker)
 const migrationHistory=new MigrationHistory({load:async()=>[],save:async()=>{}})
 const migrations=new MigrationService(getConfig,undefined,worker,migrationHistory)
 const syncHistory=new SyncHistory({read:async()=>[],write:async()=>{}})
 const comparisons=new DataCompareService(getConfig,undefined,worker,syncHistory)
 const backupHistory=new BackupHistory({load:async()=>[],save:async()=>{}})
 await Promise.all([migrations.init(),syncHistory.init(),backupHistory.init()])
 const executor=new AutomationExecutor({getConfig,sessions,migrations,comparisons,backupHistory,getToolPath:()=>undefined,checkTool:async()=>false})
 let disk:unknown
 const service=new AutomationService({read:async()=>structuredClone(disk),write:async value=>{disk=structuredClone(value)}},executor)
 await service.init()
 const task=(steps:AutomationStep[],name='Native automation'):AutomationTaskInput=>({name,schedule:{kind:'manual'},steps,onError:'stop',notification:'none'})
 const sql=(connectionId:string,text:string,write=false):AutomationStep=>({id:randomUUID(),name:write?'Reviewed SQL write':'Read SQL',type:'sql',connectionId,write,request:{database:'main',text,parameters:[],limit:100}})
 const approve=async(input:AutomationTaskInput)=>{
  const saved=await service.save(input),review=await service.review(saved.id,saved.revision)
  return service.authorize(saved.id,saved.revision,review)
 }
 const run=async(task:AutomationTask)=>{const started=await service.run(task.id,task.revision);return service.wait(started.id)}
 const read=(file:string,text:string)=>{const db=new DatabaseSync(file,{readOnly:true});try{return db.prepare(text).all().map(row=>({...row}))}finally{db.close()}}
 return {folder,sourcePath,targetPath,directory,sourceId,targetId,configs,sessions,service,backupHistory,migrations,comparisons,task,sql,approve,run,read,
  async close(){await service.close();await Promise.allSettled([sessions.closeAll(),migrations.closeAll(),comparisons.closeAll()]);rmSync(folder,{recursive:true,force:true})}}
}

test('B13 real SQLite pipeline waits for backup, structure/data transfer and difference sync before success',{timeout:90_000},async()=>{
 const f=await fixture()
 try{
  const task=await f.approve(f.task([
   f.sql(f.sourceId,'SELECT id,name FROM items ORDER BY id'),
   {id:randomUUID(),name:'Backup before changes',type:'backup',connectionId:f.sourceId,database:'main',directory:f.directory},
   {id:randomUUID(),name:'Transfer selected table',type:'migration',request:{source:{connectionId:f.sourceId,database:'main'},target:{connectionId:f.targetId,database:'main'},mode:'structure-data',objects:['items'],policy:'upsert'}},
   f.sql(f.targetId,"UPDATE items SET name='changed by task' WHERE id=1",true),
   {id:randomUUID(),name:'Synchronize records',type:'sync',requests:[{source:{connectionId:f.sourceId,database:'main',entity:'items'},target:{connectionId:f.targetId,database:'main',entity:'items'}}],kinds:['source-only','changed']},
   {id:randomUUID(),name:'Synchronize selected structure',type:'migration',request:{source:{connectionId:f.sourceId,database:'main'},target:{connectionId:f.targetId,database:'main'},mode:'schema',objects:['extra']}}
  ]))
  const completed=await f.run(task)
  assert.equal(completed.state,'completed',JSON.stringify(completed))
  assert.equal(completed.steps.length,6)
  assert(completed.steps.every(step=>step.state==='completed'))
  assert.deepEqual(f.read(f.targetPath,'SELECT id,name FROM items ORDER BY id'),f.read(f.sourcePath,'SELECT id,name FROM items ORDER BY id'))
  assert.deepEqual(f.read(f.targetPath,"SELECT name FROM sqlite_master WHERE type='table' ORDER BY name"),[{name:'extra'},{name:'items'}])
  const records=f.backupHistory.list();assert.equal(records.length,1);assert.equal(records[0]!.state,'completed')
  assert.deepEqual(f.read(records[0]!.file!,'SELECT id,name FROM items ORDER BY id'),f.read(f.sourcePath,'SELECT id,name FROM items ORDER BY id'))
  assert.equal(completed.steps[1]!.reference?.id,records[0]!.id)
  assert((await stat(records[0]!.file!)).size>0)
  if(process.platform!=='win32')assert.equal((await stat(records[0]!.file!)).mode&0o777,0o600)
  const history=JSON.stringify(f.service.history())
  for(const secret of ['private source value','changed by task','SELECT id,name','UPDATE items SET'])assert.equal(history.includes(secret),false)
  // A second invocation creates a fresh artifact. Upsert makes this chosen
  // transfer repeatable, and an already matching schema is a successful no-op.
  const repeated=await f.run(task)
  assert.equal(repeated.state,'completed',JSON.stringify(repeated))
  assert.equal(f.backupHistory.list().length,2)
  assert.notEqual(f.backupHistory.list()[0]!.file,records[0]!.file)
  assert.equal(f.read(f.targetPath,'SELECT count(*) AS n FROM items')[0]!.n,2)
 }finally{await f.close()}
})

test('B13 readonly SQL, changed task revisions and changed connection files cannot gain write permission',{timeout:60_000},async()=>{
 const f=await fixture()
 try{
  const rejected=await f.service.save(f.task([f.sql(f.sourceId,'DELETE FROM items')]))
  await assert.rejects(f.service.review(rejected.id,rejected.revision),/SQL_POLICY|READ_ONLY/)
  assert.equal(f.read(f.sourcePath,'SELECT count(*) AS n FROM items')[0]!.n,2)
  const approved=await f.approve(f.task([f.sql(f.sourceId,'SELECT id FROM items')]))
  const edited=await f.service.save({...f.task([f.sql(f.sourceId,'DELETE FROM items',true)]),id:approved.id,revision:approved.revision})
  assert.equal(edited.authorized,false);assert.equal(edited.enabled,false)
  await assert.rejects(f.service.run(edited.id,edited.revision),/AUTOMATION/)
  const fresh=await f.approve(f.task([f.sql(f.sourceId,'SELECT id FROM items')],'Bound connection'))
  f.configs.get(f.sourceId)!.filePath=f.targetPath
  await assert.rejects(f.service.run(fresh.id,fresh.revision),/AUTOMATION/)
  assert.deepEqual(f.read(f.targetPath,"SELECT name FROM sqlite_master WHERE type='table'"),[])
 }finally{await f.close()}
})

test('B13 failure after a committed step pauses the pipeline and preserves the actual committed database',{timeout:60_000},async()=>{
 const f=await fixture()
 try{
  const task=await f.approve({...f.task([
   f.sql(f.sourceId,"INSERT INTO items(id,name) VALUES(3,'once only')",true),
   f.sql(f.sourceId,'SELECT id FROM nonexistent_table'),
   f.sql(f.sourceId,"INSERT INTO items(id,name) VALUES(4,'must never execute')",true)
  ]),schedule:{kind:'interval',minutes:1},onError:'continue'})
  await f.service.setEnabled(task.id,task.revision,true)
  const result=await f.run(task)
  assert.equal(result.state,'uncertain',JSON.stringify(result))
  const saved=f.service.get(task.id)
  assert.equal(saved.enabled,false);assert.equal(saved.authorized,false)
  assert.equal(f.read(f.sourcePath,'SELECT count(*) AS n FROM items WHERE id=3')[0]!.n,1)
  assert.equal(f.read(f.sourcePath,'SELECT count(*) AS n FROM items WHERE id=4')[0]!.n,0)
  await assert.rejects(f.service.run(task.id,task.revision),/AUTOMATION/)
 }finally{await f.close()}
})

test('B13 refuses accidental deletion during repeated data synchronization unless target-only was approved',{timeout:60_000},async()=>{
 const f=await fixture()
 try{
  const db=new DatabaseSync(f.targetPath)
  db.exec("CREATE TABLE items(id INTEGER PRIMARY KEY, name TEXT NOT NULL); INSERT INTO items VALUES(1,'older'),(9,'target record to preserve')");db.close()
  const sync:AutomationStep={id:randomUUID(),name:'Selected record synchronization',type:'sync',requests:[{source:{connectionId:f.sourceId,database:'main',entity:'items'},target:{connectionId:f.targetId,database:'main',entity:'items'}}],kinds:['source-only','changed']}
  const first=await f.approve(f.task([sync]))
  assert.equal((await f.run(first)).state,'completed')
  assert.equal(f.read(f.targetPath,'SELECT count(*) AS n FROM items WHERE id=9')[0]!.n,1)
  const second=await f.approve(f.task([{...sync,kinds:['target-only']}],'Explicit deletion review'))
  const result=await f.run(second);assert.equal(result.state,'completed',JSON.stringify(result))
  assert.equal(f.read(f.targetPath,'SELECT count(*) AS n FROM items WHERE id=9')[0]!.n,0)
 }finally{await f.close()}
})
