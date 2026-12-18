import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {DatabaseSync} from 'node:sqlite'
import {newConnectionConfig} from '../src/shared/connection-form'
import {normalizeFileTransfer,type FileTransferJob} from '../src/shared/file-transfer'
import type {ConnectionConfig} from '../src/shared/types'
import type {MigrationRequest} from '../src/shared/migration'
import {validateConnection} from '../src/main/connections/validation'
import {createTransport} from '../src/main/connections/transport'
import {loadConnectionTls} from '../src/main/connections/tls-material'
import {openExtendedSql} from '../src/main/connections/extended-sql-client'
import {MigrationService} from '../src/main/migration/service'
import {FileTransferService} from '../src/main/file-transfer/service'
import {DataCompareService} from '../src/main/data-compare/service'

// Requires a real disposable PostgreSQL server and built native/SQLite workers.
// A missing fixture is a failure, never a skipped native pass.
const supplied=process.env.DBEX_NATIVE_CONFIG_FILE?readFileSync(process.env.DBEX_NATIVE_CONFIG_FILE,'utf8'):process.env.DBEX_NATIVE_CONFIG
if(!supplied)throw Error('Set DBEX_NATIVE_CONFIG_FILE or DBEX_NATIVE_CONFIG for an isolated PostgreSQL server')
const config:ConnectionConfig=validateConnection({...newConnectionConfig('postgresql'),...JSON.parse(supplied),kind:'postgresql',name:'B14 transfer fixture'})
config.sqlOptions={...config.sqlOptions,schema:undefined}
const tag=randomBytes(5).toString('hex'),sourceSchema='b14_source_'+tag,targetSchema='b14_target_'+tag
const source={...config,id:'pg_source'},target={...config,id:'pg_target'},alias={...config,id:'pg_alias'}
const folder=await mkdtemp(join(tmpdir(),'dbex-b14-transfer-')),sqlitePath=join(folder,'bridge.sqlite'),workerPath=resolve('dist-electron/sqlite-worker.cjs')
const sqliteConfig:ConnectionConfig=validateConnection({...newConnectionConfig('sqlite'),id:'sqlite_bridge',name:'B14 SQLite bridge',filePath:sqlitePath})
const configs=new Map([source,target,alias,sqliteConfig].map(c=>[c.id,c])),get=(id:string)=>{const c=configs.get(id);if(!c)throw Error('fixture connection missing');return c}
const migration=new MigrationService(get,undefined,workerPath),files=new FileTransferService(undefined,workerPath),comparison=new DataCompareService(get,undefined,workerPath)
const transport=await createTransport({ssh:config.ssh,proxy:config.proxy,timeoutMs:config.connectTimeoutMs})
const client=await openExtendedSql({config,transport,tls:await loadConnectionTls(config),sqliteModulePath:workerPath})
const signal=new AbortController().signal
const q=(v:string)=>'"'+v.replaceAll('"','""')+'"'
const table=(schema:string,name='records')=>q(schema)+'.'+q(name)
const query=(sql:string)=>client.query({sql,maxRows:10000,maxBytes:16*1024*1024,signal})
const count=async(schema:string,name='records')=>Number((await query('SELECT COUNT(*) FROM '+table(schema,name))).rows[0]![0])
const definition='(id BIGINT PRIMARY KEY, amount NUMERIC(38,9), note VARCHAR(120), moment TIMESTAMP(6), flag BOOLEAN)'
let owner=0
async function transfer(request:MigrationRequest,success=true){
 const id=++owner,plan=await migration.preview(id,request),steps=plan.steps.filter(s=>s.executable&&s.transfer)
 assert.equal(steps.length,1,JSON.stringify(plan.steps))
 const job=await migration.wait(id,migration.start(id,plan.id,steps.map(s=>s.id)).id)
 assert.equal(job.state,success?'completed':'failed',JSON.stringify(job));return job
}
async function fileJob(id:number){
 const end=Date.now()+90000
 for(;;){const job=files.list(id);if(job&&job.state!=='running')return job;if(Date.now()>end)throw Error('native file task timed out');await new Promise(r=>setTimeout(r,25))}
}
const runner=(c:ConnectionConfig)=>(work:(config:ConnectionConfig,signal:AbortSignal)=>Promise<void>)=>work(c,signal)
async function exportFile(format:'jsonl'|'csv'|'xlsx'|'parquet'){
 const id=++owner,path=join(folder,'native.'+format),request=normalizeFileTransfer({direction:'export',database:sourceSchema,entity:'records',format,delimiter:','},'postgresql')
 files.start(id,source.id,request,path,runner(source));const job=await fileJob(id)
 assert.equal(job.state,'completed',JSON.stringify(job));assert.equal(job.committed,603);return path
}
async function importFile(path:string,entity:string,format:'jsonl'|'csv'|'xlsx'|'parquet'='jsonl'):Promise<FileTransferJob>{
 const id=++owner,preview=await files.pick(id,target.id,path,format,','),request=normalizeFileTransfer({direction:'import',database:targetSchema,entity,format,delimiter:',',token:preview.token,mapping:preview.fields.map(field=>({source:field,target:field,conversion:'auto'})),policy:'append'},'postgresql')
 files.start(id,target.id,request,undefined,runner(target));return fileJob(id)
}
try{
 await query('CREATE SCHEMA '+q(sourceSchema));await query('CREATE SCHEMA '+q(targetSchema))
 for(const schema of [sourceSchema,targetSchema])await query('CREATE TABLE '+table(schema)+' '+definition)
 for(const name of ['imported','from_sqlite','from_csv','from_xlsx','from_parquet','filtered'])await query('CREATE TABLE '+table(targetSchema,name)+' '+definition)
 await query("INSERT INTO "+table(sourceSchema)+" SELECT n, '12345678901234567890.123456789'::numeric, 'row-'||n||' 原生', TIMESTAMP '2026-12-17 12:34:56.123456', n%2=0 FROM generate_series(1,602) n")
 await query("INSERT INTO "+table(sourceSchema)+" VALUES (9223372036854775807, '12345678901234567890.123456789', 'exact int64', NULL, true)")
 const request:MigrationRequest={source:{connectionId:source.id,database:sourceSchema},target:{connectionId:target.id,database:targetSchema},mode:'data',objects:['records'],policy:'append'}
 const copied=await transfer(request);assert.equal(copied.rowsCommitted,603);assert.equal(await count(targetSchema),603)
 const duplicate=await transfer(request,false);assert.equal(duplicate.rowsCommitted,0);assert.equal(await count(targetSchema),603)
 await assert.rejects(migration.preview(++owner,{...request,target:{connectionId:alias.id,database:sourceSchema}}),/MIGRATION_SAME_TARGET/)
 console.log('postgresql transfer: real native append crosses the 500-row batch boundary; conflict rollback and physical same-target protection passed')

 const fields=['id','amount','note','moment','flag']
 await transfer({...request,condition:{field:'id',operator:'gt',type:'Long',value:'600'},mappings:[{source:'records',target:'filtered',fields:fields.map(name=>({source:name,target:name,conversion:'auto'}))}]})
 assert.equal(await count(targetSchema,'filtered'),3)

 const compareOwner=++owner
 comparison.start(compareOwner,{source:{connectionId:source.id,database:sourceSchema,entity:'records'},target:{connectionId:target.id,database:targetSchema,entity:'records'}})
 let result=(await comparison.wait(compareOwner))[0]!
 assert.equal(result.state,'completed',JSON.stringify(result));assert.deepEqual(result.counts,{sourceOnly:0,targetOnly:0,changed:0,same:603})
 await query('UPDATE '+table(targetSchema)+" SET note='changed outside comparison' WHERE id=1")
 comparison.start(compareOwner,{source:{connectionId:source.id,database:sourceSchema,entity:'records'},target:{connectionId:target.id,database:targetSchema,entity:'records'}})
 result=(await comparison.wait(compareOwner))[0]!
 assert.equal(result.state,'completed',JSON.stringify(result));assert.equal(result.counts.changed,1)
 assert.equal(comparison.prepare(compareOwner,{selections:[{comparisonId:result.id,kinds:['changed']}]}).writable,false)
 console.log('postgresql compare: complete keyed native comparison, one detected change, and explicit read-only synchronization plan passed')

 const paths=new Map<string,string>()
 for(const format of ['jsonl','csv','xlsx','parquet'] as const)paths.set(format,await exportFile(format))
 const lines=(await readFile(paths.get('jsonl')!,'utf8')).trim().split('\n').map(line=>JSON.parse(line))
 assert.equal(lines.length,603);assert.equal(lines.at(-1).id,'9223372036854775807');assert.equal(lines[0].amount,'12345678901234567890.123456789');assert.equal(lines[0].moment,'2026-12-17 12:34:56.123456');assert.equal(typeof lines[0].flag,'boolean')
 for(const [format,entity] of [['jsonl','imported'],['csv','from_csv'],['xlsx','from_xlsx'],['parquet','from_parquet']] as const){const job=await importFile(paths.get(format)!,entity,format);assert.equal(job.state,'completed',JSON.stringify(job));assert.equal(job.committed,603);assert.equal(await count(targetSchema,entity),603)}
 const bad=join(folder,'late-conflict.jsonl')
 await writeFile(bad,[...Array.from({length:501},(_,i)=>({...lines[0],id:String(10000+i)})),lines[0]].map(row=>JSON.stringify(row)+'\n').join(''))
 const rolledBack=await importFile(bad,'imported');assert.equal(rolledBack.state,'failed',JSON.stringify(rolledBack));assert.equal(rolledBack.committed,0);assert.equal(await count(targetSchema,'imported'),603)
 console.log('postgresql files: CSV/JSONL/XLSX/Parquet real export/import retained int64, decimal, microseconds and booleans; a late conflict rolled back prior batches')

 const sqlite=new DatabaseSync(sqlitePath)
 try{
  sqlite.exec('CREATE TABLE outgoing(id INTEGER PRIMARY KEY,amount TEXT,note TEXT,moment TEXT,flag INTEGER);CREATE TABLE incoming(id INTEGER PRIMARY KEY,amount TEXT,note TEXT,moment TEXT,flag INTEGER)')
  sqlite.prepare('INSERT INTO outgoing VALUES(?,?,?,?,?)').run(9007199254740993n,'12345678901234567890.123456789','SQLite → PostgreSQL','2026-12-17 12:34:56.123456',1)
 }finally{sqlite.close()}
 const fromSqlite:MigrationRequest={source:{connectionId:sqliteConfig.id,database:'main'},target:{connectionId:target.id,database:targetSchema},mode:'data',objects:['outgoing'],policy:'append',mappings:[{source:'outgoing',target:'from_sqlite',fields:fields.map(name=>({source:name,target:name,conversion:name==='amount'?'decimal':name==='flag'?'boolean':'auto'}))}]}
 assert.equal((await transfer(fromSqlite)).rowsCommitted,1)
 const exact=(await query('SELECT id,amount,moment,flag FROM '+table(targetSchema,'from_sqlite'))).rows[0]!
 assert.deepEqual(exact,['9007199254740993','12345678901234567890.123456789','2026-12-17 12:34:56.123456',true])
 const toSqlite:MigrationRequest={source:{connectionId:source.id,database:sourceSchema},target:{connectionId:sqliteConfig.id,database:'main'},mode:'data',objects:['records'],policy:'append',mappings:[{source:'records',target:'incoming',fields:fields.map(name=>({source:name,target:name,conversion:name==='amount'?'text':'auto'}))}]}
 assert.equal((await transfer(toSqlite)).rowsCommitted,603)
 const check=new DatabaseSync(sqlitePath)
 try{const statement=check.prepare('SELECT id,amount,moment FROM incoming ORDER BY id DESC LIMIT 1');statement.setReadBigInts(true);const row=statement.get()!;assert.equal(row.id,9223372036854775807n);assert.equal(row.amount,'12345678901234567890.123456789');assert.equal(check.prepare('SELECT COUNT(*) n FROM incoming').get()!.n,603)}finally{check.close()}
 console.log('postgresql mapping: real SQLite → PostgreSQL and PostgreSQL → SQLite transfer passed with exact int64/decimal values and explicit conversions')
}finally{
 await Promise.allSettled([migration.closeAll(),files.closeAll(),comparison.closeAll()])
 try{await query('DROP SCHEMA IF EXISTS '+q(sourceSchema)+' CASCADE');await query('DROP SCHEMA IF EXISTS '+q(targetSchema)+' CASCADE')}finally{await client.close();await transport.close();await rm(folder,{recursive:true,force:true})}
}
