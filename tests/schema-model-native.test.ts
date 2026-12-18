import test from 'node:test'
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {setTimeout as delay} from 'node:timers/promises'
import {SessionManager} from '../src/main/connections/manager'
import type {ConnectionConfig} from '../src/shared/types'
import {buildSync} from 'esbuild'
import {fileURLToPath} from 'node:url'
import mysql from 'mysql2/promise'
import {MysqlOperations} from '../src/main/operations/mysql'
import {SqliteOperations} from '../src/main/operations/sqlite'
import {executeMysqlSchemaModel,schemaModelCatalogInput,schemaModelReadInput,sqliteModelForeignKeys} from '../src/main/operations/schema-model'
import {projectSchemaModel,serializeSchemaModel,parseSchemaModel,newSchemaModel,compileSchemaModelPlan,type SchemaModelKind} from '../src/shared/schema-model'
import {newTableColumn} from '../src/shared/table-designer'
import {adapterAllowsAction,adapterOperationWrites} from '../src/main/connections/adapters'

const read={writable:false,confirmed:false},write={writable:true,confirmed:true}
const q=(value:string)=>'`'+value.replaceAll('`','``')+'`'
const sq=(value:string)=>'"'+value.replaceAll('"','""')+'"'
const enabled=process.env.DB_EX_SCHEMA_MODEL_NATIVE==='1'
function fixtureUrl(variable:string){
 const value=process.env[variable];if(!value)throw Error('Missing explicit native fixture')
 const url=new URL(value)
 if(!['127.0.0.1','localhost','[::1]'].includes(url.hostname))throw Error('Native model fixtures require isolated local database services')
 return url.toString()
}
function cyclicPlan(kind:SchemaModelKind,database:string){
 const model=newSchemaModel(kind,database,'Native cyclic plan')
 for(const [id,name,parent] of [['plan-a','model_cycle_a','model_cycle_b'],['plan-b','model_cycle_b','model_cycle_a']]){
  model.tables.push({id:id!,x:0,y:0,changes:[],definition:{name:name!,columns:[newTableColumn(kind,'id',true),newTableColumn(kind,'other_id')],foreignKeys:[{name:name!+'_fk',columns:['other_id'],parent:parent!,parentColumns:['id'],onDelete:'NO ACTION',onUpdate:'NO ACTION'}]}})
 }
 const plan=compileSchemaModelPlan(model);assert.deepEqual(plan.errors,[]);assert(plan.steps.length>=2)
 return plan.steps.flatMap(step=>step.statements)
}

test('B12 model operations are read-only, bounded, cancellable and reject incomplete metadata',async()=>{
 for(const kind of ['mysql','mariadb','sqlite'] as const){
  for(const action of ['schemaModel.catalog','schemaModel.read'])assert.equal(adapterAllowsAction(kind,action),true)
  assert.equal(adapterOperationWrites(kind,{action:'schemaModel.read',database:kind==='sqlite'?'main':'fixture',entities:['a']},false),false)
 }
 for(const kind of ['mongodb','redis','clickhouse'] as const)assert.equal(adapterAllowsAction(kind,'schemaModel.read'),false)
 assert.throws(()=>schemaModelReadInput('mysql',{action:'schemaModel.read',database:'fixture',entities:[]}),/SCHEMA_MODEL/)
 assert.throws(()=>schemaModelReadInput('mysql',{action:'schemaModel.read',database:'fixture',entities:['x','x']}),/重复/)
 assert.throws(()=>schemaModelReadInput('sqlite',{action:'schemaModel.read',database:'temp',entities:['a']}),/main/)
 assert.throws(()=>schemaModelReadInput('mysql',{action:'schemaModel.read',database:'fixture',entities:Array.from({length:201},(_,i)=>String(i))}),/200/)
 for(const limit of [0,201,1.5,NaN])assert.throws(()=>schemaModelCatalogInput('mysql',{action:'schemaModel.catalog',database:'fixture',limit}))
 const io={transactionActive:false,query:async()=>({rows:[],truncated:true}),table:async()=>{throw Error('Must not read a table for catalog')}}
 await assert.rejects(executeMysqlSchemaModel('mysql',{action:'schemaModel.catalog',database:'fixture'},read,io),/完整读取/)
 await assert.rejects(executeMysqlSchemaModel('mysql',{action:'schemaModel.catalog',database:'fixture'},read,{...io,transactionActive:true}),/TRANSACTION_ACTIVE/)
 const controller=new AbortController();controller.abort()
 await assert.rejects(executeMysqlSchemaModel('mysql',{action:'schemaModel.read',database:'fixture',entities:['a']},{...read,signal:controller.signal},io),/CANCELLED/)
 const foreign=sqliteModelForeignKeys([{id:0,seq:0,table:'missing_parent',from:'child',to:null,on_update:'NO ACTION',on_delete:'SET DEFAULT'}],['child'],()=>undefined)
 assert.deepEqual(foreign[0]!.parentColumns,[]);assert.equal(foreign[0]!.implicitParent,true);assert.equal(foreign[0]!.onDelete,'SET DEFAULT')
})

test('SQLite native B12 reverse model preserves composite/implicit/self/cyclic/quoted native relationships and read-only data',()=>{
 const folder=mkdtempSync(join(tmpdir(),'exdb-b12-model-')),path=join(folder,'model.sqlite'),db=new DatabaseSync(path)
 let operations:SqliteOperations|undefined
 try{
  db.exec('CREATE TABLE '+sq('p"arent')+' ("PartA" INTEGER NOT NULL, "PartB" TEXT NOT NULL, PRIMARY KEY("PartA","PartB")) WITHOUT ROWID;'+
   'CREATE TABLE child (id INTEGER PRIMARY KEY, a INTEGER, b TEXT, CONSTRAINT named_fk FOREIGN KEY(a,b) REFERENCES '+sq('p"arent')+'("PartA","PartB") ON DELETE CASCADE);'+
   'CREATE INDEX child_a ON child(a);'+
   'CREATE TABLE implicit (a INTEGER DEFAULT 0,b TEXT DEFAULT \'empty\', FOREIGN KEY(a,b) REFERENCES '+sq('p"arent')+' ON DELETE SET DEFAULT);'+
   'CREATE TABLE self_ref (id INTEGER PRIMARY KEY,parent_id INTEGER REFERENCES self_ref(id));'+
   'CREATE TABLE cycle_a (id INTEGER PRIMARY KEY,b INTEGER REFERENCES cycle_b(id));'+
   'CREATE TABLE cycle_b (id INTEGER PRIMARY KEY,a INTEGER REFERENCES cycle_a(id));'+
   'CREATE TABLE '+sq('literal%_')+'(id INTEGER);'+
   'CREATE TABLE unrelated (id INTEGER,code TEXT,other TEXT,nocase TEXT); CREATE UNIQUE INDEX unrelated_code_unique ON unrelated(code); CREATE UNIQUE INDEX unrelated_partial_unique ON unrelated(other) WHERE other IS NOT NULL; CREATE UNIQUE INDEX unrelated_expression_unique ON unrelated(lower(other)); CREATE UNIQUE INDEX unrelated_nocase_unique ON unrelated(nocase COLLATE NOCASE); CREATE VIEW view_only AS SELECT * FROM child;'+
   'INSERT INTO '+sq('p"arent')+' VALUES(1,\'kept\'); INSERT INTO child VALUES(7,1,\'kept\');')
  operations=new SqliteOperations(path)
  const first=operations.execute({action:'schemaModel.catalog',database:'main',limit:2},read).schemaModelCatalog!
  assert.equal(first.tables.length,2);assert.equal(first.hasMore,true)
  const listed:string[]=[];let offset=0
  while(true){const page=operations.execute({action:'schemaModel.catalog',database:'main',limit:3,offset},read).schemaModelCatalog!;listed.push(...page.tables.map(table=>table.name));if(!page.hasMore)break;offset+=page.tables.length}
  assert.equal(listed.length,8);assert.equal(new Set(listed).size,8);assert(!listed.includes('view_only'))
  assert.deepEqual(operations.execute({action:'schemaModel.catalog',database:'main',search:'%_'},read).schemaModelCatalog!.tables.map(table=>table.name),['literal%_'])
  const entities=['child','p"arent','implicit','self_ref','cycle_a','cycle_b']
  const document=operations.execute({action:'schemaModel.read',database:'main',entities,name:'Native SQLite'},read).schemaModel!
  assert.equal(document.tables.length,6);assert.equal(document.kind,'sqlite');assert.equal(document.name,'Native SQLite')
  const graph=projectSchemaModel(document),child=document.tables.find(table=>table.source?.entity==='child')!,implicit=document.tables.find(table=>table.source?.entity==='implicit')!
  assert.equal(child.foreignKeys!.length,1);assert.equal(child.foreignKeys![0]!.name,'named_fk');assert.deepEqual(child.foreignKeys![0]!.columns,['a','b']);assert.deepEqual(child.foreignKeys![0]!.parentColumns,['PartA','PartB'])
  assert.match(child.source!.definition,/CREATE INDEX child_a/);assert.match(child.source!.revision,/^[0-9a-f]{64}$/)
  assert.equal(implicit.foreignKeys![0]!.implicitParent,true);assert.deepEqual(implicit.foreignKeys![0]!.parentColumns,['PartA','PartB']);assert.equal(implicit.foreignKeys![0]!.onDelete,'SET DEFAULT')
  assert.equal(graph.relations.length,5);assert(graph.relations.every(relation=>relation.targetTableId));assert.equal(graph.relations.filter(relation=>relation.sourceTableId===relation.targetTableId).length,1)
  assert.deepEqual(parseSchemaModel(serializeSchemaModel(document)),document)
  const childOnly=operations.execute({action:'schemaModel.read',database:'main',entities:['child']},read).schemaModel!
  assert.equal(projectSchemaModel(childOnly).relations[0]!.targetTableId,undefined)
  assert.throws(()=>operations!.execute({action:'schemaModel.read',database:'main',entities:['view_only']},read),/不支持逆向建模/)
  assert.throws(()=>operations!.execute({action:'schemaModel.read',database:'main',entities:['CHILD']},read),/不支持逆向建模/)
  assert.throws(()=>operations!.execute({action:'schemaModel.read',database:'main',entities:['missing']},read),/不支持逆向建模/)
  operations.execute({action:'mysql.begin',confirmed:true},write)
  assert.throws(()=>operations!.execute({action:'schemaModel.read',database:'main',entities:['child']},read),/TRANSACTION_ACTIVE/)
  operations.execute({action:'mysql.rollback'},read)
  assert.equal(db.prepare('SELECT count(*) AS n FROM child').get()!.n,1)
  assert.deepEqual(db.prepare('SELECT * FROM child').get(),Object.assign(Object.create(null),{id:7,a:1,b:'kept'}))
  for(const statement of cyclicPlan('sqlite','main'))db.exec(statement)
  const forwarded=operations.execute({action:'schemaModel.read',database:'main',entities:['model_cycle_a','model_cycle_b']},read).schemaModel!
  assert.equal(forwarded.tables.length,2);assert.equal(projectSchemaModel(forwarded).relations.length,2);assert(projectSchemaModel(forwarded).relations.every(relation=>relation.targetTableId))
  const uniqueModel=operations.execute({action:'schemaModel.read',database:'main',entities:['unrelated']},read).schemaModel!,indexes=uniqueModel.tables[0]!.source!.indexes
  const full=indexes.find(index=>index.name==='unrelated_code_unique')!,partial=indexes.find(index=>index.name==='unrelated_partial_unique')!,expression=indexes.find(index=>index.name==='unrelated_expression_unique')!,mismatched=indexes.find(index=>index.name==='unrelated_nocase_unique')!
  assert.equal(full.unique,true);assert.equal(full.partial,false);assert.equal(full.expression,false)
  assert.equal(partial.unique,true);assert.equal(partial.partial,true);assert.equal(expression.expression,true)
  assert.equal(full.foreignCompatible,true);assert.equal(mismatched.foreignCompatible,false)
  uniqueModel.tables.push({id:'unique-child',x:0,y:0,changes:[],definition:{name:'unique_child',columns:[newTableColumn('sqlite','id',true),{...newTableColumn('sqlite','code'),type:'TEXT'}],foreignKeys:[{name:'unique_child_fk',columns:['code'],parent:'unrelated',parentColumns:['code'],onDelete:'NO ACTION',onUpdate:'NO ACTION'}]}})
  const uniquePlan=compileSchemaModelPlan(uniqueModel);assert.deepEqual(uniquePlan.errors,[])
  const mismatchModel=structuredClone(uniqueModel);mismatchModel.tables.find(table=>table.id==='unique-child')!.definition!.foreignKeys![0]!.parentColumns=['nocase']
  const mismatchPlan=compileSchemaModelPlan(mismatchModel);assert.equal(mismatchPlan.editorSafe,false);assert(mismatchPlan.errors.some(message=>/排序|collation/i.test(message)))
  db.exec('CREATE TABLE native_mismatch(value TEXT REFERENCES unrelated(nocase))')
  assert.throws(()=>db.exec("INSERT INTO native_mismatch VALUES('blocked')"),/foreign key mismatch/)
  db.exec('DROP TABLE native_mismatch')
  for(const step of uniquePlan.steps)for(const statement of step.statements)db.exec(statement)
  db.exec("INSERT INTO unrelated(id,code) VALUES(1,'key'); INSERT INTO unique_child(code) VALUES('key')")
  assert.equal(db.prepare('SELECT count(*) AS n FROM unique_child').get()!.n,1)
 }finally{operations?.close();db.close();rmSync(folder,{recursive:true,force:true})}
})

test('SQLite SessionManager reverse engineering preserves the original worker and rejects an open transaction',async()=>{
 const folder=mkdtempSync(join(tmpdir(),'exdb-b12-worker-')),path=join(folder,'model.sqlite'),worker=join(folder,'worker.cjs'),db=new DatabaseSync(path)
 db.exec('CREATE TABLE parent(id INTEGER PRIMARY KEY); CREATE TABLE child(id INTEGER PRIMARY KEY,parent_id INTEGER REFERENCES parent(id)); INSERT INTO parent VALUES(1)');db.close()
 buildSync({entryPoints:[fileURLToPath(new URL('../src/main/operations/sqlite-worker.ts',import.meta.url))],bundle:true,platform:'node',format:'cjs',target:'node22',outfile:worker,packages:'external',logLevel:'silent'})
 const manager=new SessionManager(undefined,worker)
 try{
  const session=await manager.connect({name:'B12 SQLite fixture',kind:'sqlite',filePath:path,ssh:{enabled:false,host:'',port:22,username:'',authMode:'agent'},tls:{enabled:false},connectTimeoutMs:5000})
  const model=(await manager.executeQuery(session.id,{action:'schemaModel.read',database:'main',entities:['child','parent']})).schemaModel!
  assert.equal(model.tables.length,2);assert.equal(projectSchemaModel(model).relations.length,1)
  assert.equal((await manager.execute(session.id,{action:'mysql.query',sql:'SELECT id FROM parent'})).rows[0]!.id,'1')
  await manager.setWriteAccess(session.id,true);await manager.execute(session.id,{action:'mysql.begin',confirmed:true})
  await assert.rejects(manager.execute(session.id,{action:'schemaModel.read',database:'main',entities:['child']}),/TRANSACTION_ACTIVE|SESSION_BUSY/)
  assert.equal(manager.info(session.id).transaction,true)
  await manager.execute(session.id,{action:'mysql.rollback'})
  assert.equal((await manager.execute(session.id,{action:'mysql.query',sql:'SELECT id FROM parent'})).rows[0]!.id,'1')
 }finally{await manager.closeAll();rmSync(folder,{recursive:true,force:true})}
})

for(const [kind,variable] of [['mysql','MYSQL_URL'],['mariadb','MARIADB_URL']] as const){
 test(kind+' native B12 model catalog and reverse preserve composite/cyclic/cross-database metadata',{skip:!enabled||!process.env[variable],timeout:60_000},async()=>{
  const url=new URL(fixtureUrl(variable)),client=await mysql.createConnection({uri:url.toString(),dateStrings:true,supportBigNumbers:true,bigNumberStrings:true,multipleStatements:false}),operations=new MysqlOperations(client,kind),manager=new SessionManager()
  let locker:mysql.Connection|undefined,ddl:mysql.Connection|undefined,ddlId:number|undefined,ddlPending:Promise<unknown>|undefined
  const settings:ConnectionConfig={name:'B12 isolated native fixture',kind,host:url.hostname==='[::1]'?'::1':url.hostname,port:Number(url.port||3306),username:decodeURIComponent(url.username),password:decodeURIComponent(url.password),ssh:{enabled:false,host:'',port:22,username:'',authMode:'agent'},tls:{enabled:false},connectTimeoutMs:5000}
  const database='dbex_model_'+randomBytes(6).toString('hex'),external=database+'_external',table=(name:string)=>q(database)+'.'+q(name)
  try{
   await client.query('CREATE DATABASE '+q(database)+' CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci')
   await client.query('CREATE DATABASE '+q(external)+' CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci')
   await client.query('CREATE TABLE '+q(external)+'.parent (id INT PRIMARY KEY) ENGINE=InnoDB')
   await client.query('CREATE TABLE '+table('p`arent')+' (`PartA` INT NOT NULL, `PartB` INT NOT NULL, label VARCHAR(30) DEFAULT \'retained\', PRIMARY KEY (`PartA`,`PartB`)) ENGINE=InnoDB COMMENT=\'model fixture\'')
   await client.query('CREATE TABLE '+table('child')+' (id INT PRIMARY KEY,a INT,b INT,ext INT, CONSTRAINT named_fk FOREIGN KEY(a,b) REFERENCES '+table('p`arent')+'(`PartA`,`PartB`) ON DELETE CASCADE,CONSTRAINT external_fk FOREIGN KEY(ext) REFERENCES '+q(external)+'.parent(id)) ENGINE=InnoDB')
   await client.query('CREATE TABLE '+table('self_ref')+' (id INT PRIMARY KEY,parent_id INT,CONSTRAINT self_fk FOREIGN KEY(parent_id) REFERENCES '+table('self_ref')+'(id)) ENGINE=InnoDB')
   await client.query('CREATE TABLE '+table('cycle_a')+' (id INT PRIMARY KEY,b INT) ENGINE=InnoDB')
   await client.query('CREATE TABLE '+table('cycle_b')+' (id INT PRIMARY KEY,a INT,CONSTRAINT cycle_b_fk FOREIGN KEY(a) REFERENCES '+table('cycle_a')+'(id)) ENGINE=InnoDB')
   await client.query('ALTER TABLE '+table('cycle_a')+' ADD CONSTRAINT cycle_a_fk FOREIGN KEY(b) REFERENCES '+table('cycle_b')+'(id)')
   await client.query('CREATE TABLE '+table('literal%_')+' (id INT) ENGINE=InnoDB')
   await client.query('CREATE VIEW '+table('view_only')+' AS SELECT id FROM '+table('child'))
   await client.query('INSERT INTO '+table('p`arent')+' (`PartA`,`PartB`) VALUES(1,2)')
   await client.query('INSERT INTO '+table('child')+' VALUES(7,1,2,NULL)')
   const all:string[]=[];let offset=0
   while(true){const page=(await operations.execute({action:'schemaModel.catalog',database,limit:2,offset},read)).schemaModelCatalog!;all.push(...page.tables.map(item=>item.name));if(!page.hasMore)break;offset+=page.tables.length}
   assert.equal(all.length,6);assert.equal(new Set(all).size,6);assert(!all.includes('view_only'))
   assert.deepEqual((await operations.execute({action:'schemaModel.catalog',database,search:'%_'},read)).schemaModelCatalog!.tables.map(item=>item.name),['literal%_'])
   const entities=['child','p`arent','self_ref','cycle_a','cycle_b'],document=(await operations.execute({action:'schemaModel.read',database,entities,name:'Native '+kind},read)).schemaModel!
   assert.equal(document.kind,kind);assert.equal(document.tables.length,5)
   const child=document.tables.find(item=>item.source?.entity==='child')!.source!,parent=document.tables.find(item=>item.source?.entity==='p`arent')!.source!
   const key=child.constraints.find(item=>item.name==='named_fk')!.foreign!
   assert.deepEqual(key.columns,['a','b']);assert.deepEqual(key.parentColumns,['PartA','PartB']);assert.equal(key.onDelete,'CASCADE');assert.equal(key.parentDatabase,database)
   assert.equal(parent.options.comment,'model fixture');assert.match(parent.definition,/retained/);assert.match(parent.revision,/^[0-9a-f]{64}$/)
   const graph=projectSchemaModel(document);assert.equal(graph.relations.length,5)
   assert.equal(graph.relations.filter(item=>!item.targetTableId).length,1);assert.equal(graph.relations.find(item=>item.name==='external_fk')!.parentDatabase,external)
   assert.equal(graph.relations.filter(item=>item.sourceTableId===item.targetTableId).length,1)
   assert.deepEqual(parseSchemaModel(serializeSchemaModel(document)),document)
   for(const statement of cyclicPlan(kind,database))await client.query(statement)
   const forwarded=(await operations.execute({action:'schemaModel.read',database,entities:['model_cycle_a','model_cycle_b']},read)).schemaModel!
   assert.equal(forwarded.tables.length,2);assert.equal(projectSchemaModel(forwarded).relations.length,2);assert(projectSchemaModel(forwarded).relations.every(relation=>relation.targetTableId))
   await client.query('CREATE TABLE '+table('index_metadata')+' (id INT PRIMARY KEY,plain_value VARCHAR(64),'+q('label(10)')+' VARCHAR(64),UNIQUE KEY prefix_idx(plain_value(10)),UNIQUE KEY full_idx('+q('label(10)')+')) ENGINE=InnoDB')
   const indexed=(await operations.execute({action:'schemaModel.read',database,entities:['index_metadata']},read)).schemaModel!,nativeIndexes=indexed.tables[0]!.source!.indexes
   assert.equal(nativeIndexes.find(index=>index.name==='prefix_idx')!.prefix,true)
   assert.equal(nativeIndexes.find(index=>index.name==='full_idx')!.prefix,false)
   assert.equal(nativeIndexes.find(index=>index.name==='full_idx')!.unique,true)
   indexed.tables.push({id:'indexed-child',x:0,y:0,changes:[],definition:{name:'model_index_child',columns:[newTableColumn(kind,'id',true),{...newTableColumn(kind,'value'),type:'VARCHAR',parameters:'64'}],foreignKeys:[{name:'model_index_child_fk',columns:['value'],parent:'index_metadata',parentColumns:['label(10)'],onDelete:'NO ACTION',onUpdate:'NO ACTION'}]}})
   const indexedPlan=compileSchemaModelPlan(indexed);assert.deepEqual(indexedPlan.errors,[])
   for(const step of indexedPlan.steps)for(const statement of step.statements)await client.query(statement)
   await client.query('INSERT INTO '+table('index_metadata')+' VALUES (1,\'prefix\',\'reference\')')
   await client.query('INSERT INTO '+table('model_index_child')+' (value) VALUES (\'reference\')')
   const [caseMode]=await client.query('SELECT @@lower_case_table_names AS mode')
   if(Number((caseMode as {mode:unknown}[])[0]!.mode)===0){
    await client.query('CREATE TABLE '+table('CaseObject')+' (id INT PRIMARY KEY) ENGINE=InnoDB')
    await client.query('CREATE TABLE '+table('caseobject')+' (id INT PRIMARY KEY) ENGINE=InnoDB')
    const exact=(await operations.execute({action:'schemaModel.read',database,entities:['CaseObject','caseobject']},read)).schemaModel!
    assert.deepEqual(exact.tables.map(item=>item.source!.entity),['CaseObject','caseobject'])
   }
   await assert.rejects(operations.execute({action:'schemaModel.read',database,entities:['view_only']},read),/不支持逆向建模/)
   await assert.rejects(operations.execute({action:'schemaModel.read',database,entities:['CHILD']},read),/不支持逆向建模/)
   await operations.execute({action:'mysql.begin',confirmed:true},write)
   await assert.rejects(operations.execute({action:'schemaModel.read',database,entities:['child']},read),/TRANSACTION_ACTIVE/)
   await operations.execute({action:'mysql.rollback'},read)
   const [rows]=await client.query('SELECT COUNT(*) AS n FROM '+table('child'));assert.equal(Number((rows as {n:unknown}[])[0]!.n),1)
   const session=await manager.connect(settings)
   const original=async()=>{const value=await manager.execute(session.id,{action:'mysql.query',sql:'SELECT CONNECTION_ID() AS connection_id,DATABASE() AS database_name'});return value.rawRows![0]!}
   const before=await original()
   const isolated=(await manager.execute(session.id,{action:'schemaModel.read',database,entities:['child']})).schemaModel!
   assert.equal(isolated.tables.length,1);assert.deepEqual(await original(),before)
   await manager.setWriteAccess(session.id,true)
   await manager.execute(session.id,{action:'mysql.begin',confirmed:true})
   await assert.rejects(manager.executeQuery(session.id,{action:'schemaModel.read',database,entities:['child']}),/TRANSACTION_ACTIVE|SESSION_BUSY/)
   assert.equal(manager.info(session.id).transaction,true)
   await manager.execute(session.id,{action:'mysql.rollback'})
   // A native multi-table rename acquires metadata locks in name order. Holding
   // the last table makes it retain an exclusive lock on the first table while
   // waiting; SHOW's high-priority shared lock cannot bypass that held lock.
   // These are empty fixture tables, and the owned rename query is cancelled
   // before releasing its blocker, so no rename is allowed to complete.
   await client.query('CREATE TABLE '+table('aaa_cancel_target')+' (id INT) ENGINE=InnoDB')
   await client.query('CREATE TABLE '+table('zzz_cancel_blocker')+' (id INT) ENGINE=InnoDB')
   locker=await mysql.createConnection({uri:url.toString(),multipleStatements:false})
   await locker.query('LOCK TABLES '+table('zzz_cancel_blocker')+' WRITE')
   ddl=await mysql.createConnection({uri:url.toString(),multipleStatements:false})
   const [identity]=await ddl.query('SELECT CONNECTION_ID() AS id');ddlId=Number((identity as {id:unknown}[])[0]!.id)
   ddlPending=ddl.query('RENAME TABLE '+table('aaa_cancel_target')+' TO '+table('bbb_cancel_unused')+', '+table('zzz_cancel_blocker')+' TO '+table('zzz_cancel_unused')).then(value=>({value}),error=>({error}))
   const waitState=async(id:number)=>{const [state]=await client.execute('SELECT STATE FROM information_schema.PROCESSLIST WHERE ID=?',[id]);return (state as {STATE:unknown}[]).some(row=>/wait|lock/i.test(String(row.STATE)))}
   const ddlDeadline=Date.now()+5000
   while(Date.now()<ddlDeadline&&!await waitState(ddlId))await delay(20)
   assert.equal(await waitState(ddlId),true,'The owned native rename must hold its first lock while waiting for its second')
   let settled=false
   const pending=manager.executeQuery(session.id,{action:'schemaModel.read',database,entities:['aaa_cancel_target']}).then(value=>{settled=true;return {value}},error=>{settled=true;return {error}})
   let blocked=false
   const deadline=Date.now()+5000
   while(Date.now()<deadline&&!settled){
    const [state]=await client.execute("SELECT STATE,INFO FROM information_schema.PROCESSLIST WHERE ID NOT IN (CONNECTION_ID(),?) AND INFO IS NOT NULL",[ddlId])
    blocked=(state as {STATE:unknown;INFO:unknown}[]).some(row=>/wait|lock/i.test(String(row.STATE))&&/SHOW|SELECT/i.test(String(row.INFO)))
    if(blocked)break
    await delay(20)
   }
   assert.equal(blocked,true,'The fixture read must reach a real native metadata lock')
   assert.equal(manager.cancelQuery(session.id),true)
   const cancelled=await pending;assert('error' in cancelled);assert.match(String(cancelled.error),/CANCELLED/)
   await client.query('KILL QUERY '+ddlId);await ddlPending;ddlPending=undefined;await ddl.end();ddl=undefined;ddlId=undefined
   await locker.query('UNLOCK TABLES');await locker.end();locker=undefined
   assert.deepEqual(await original(),before)
  }finally{
   if(ddlId!==undefined)await client.query('KILL QUERY '+ddlId).catch(()=>{})
   if(ddlPending)await ddlPending
   if(ddl)await ddl.end().catch(()=>{})
   if(locker){await locker.query('UNLOCK TABLES').catch(()=>{});await locker.end().catch(()=>{})}
   await manager.closeAll()
   try{await client.query('DROP DATABASE IF EXISTS '+q(database));await client.query('DROP DATABASE IF EXISTS '+q(external))}finally{await operations.close();await client.end()}
  }
 })
}
