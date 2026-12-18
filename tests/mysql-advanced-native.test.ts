import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import test from 'node:test'
import {setTimeout as delay} from 'node:timers/promises'
import mysql from 'mysql2/promise'
import {SessionManager} from '../src/main/connections/manager'
import {newMysqlEventDraft,type MysqlAdvancedEngine,type MysqlRoutineArgument,type MysqlRoutineSnapshot} from '../src/shared/mysql-advanced'
import type {ConnectionConfig} from '../src/shared/types'

// No default endpoint: these destructive fixtures run only against explicitly
// supplied local, disposable services, never a saved application connection.
const enabled=process.env.DB_EX_MYSQL_ADVANCED_NATIVE==='1'
const q=(name:string)=>'`'+name.replaceAll('`','``')+'`'
function endpoint(value:string){
 const url=new URL(value)
 if(!['127.0.0.1','localhost','[::1]'].includes(url.hostname)||!['mysql:','mariadb:'].includes(url.protocol))throw Error('B11 native fixtures require an explicit localhost database endpoint')
 return url
}
function config(kind:MysqlAdvancedEngine,url:URL):ConnectionConfig{
 return {name:'B11 isolated native fixture',kind,host:url.hostname==='[::1]'?'::1':url.hostname,port:Number(url.port||3306),username:decodeURIComponent(url.username),password:decodeURIComponent(url.password),ssh:{enabled:false,host:'',port:22,username:'',authMode:'agent'},tls:{enabled:false},connectTimeoutMs:5000}
}
async function eventually(predicate:()=>Promise<boolean>,timeout=5000){
 const end=Date.now()+timeout
 do{if(await predicate())return;await delay(25)}while(Date.now()<end)
 assert.fail('The native fixture did not reach its execution marker')
}

for(const [kind,key] of [['mysql','MYSQL_URL'],['mariadb','MARIADB_URL']] as const){
 const address=process.env[key]
 test(`${kind}: native events, typed CALL, isolation, output sets, cancellation and timeout`,{skip:!enabled||!address,timeout:120_000},async()=>{
  const url=endpoint(address!),settings=config(kind,url),suffix=randomBytes(6).toString('hex'),database='exdb_b11_'+suffix,owner=(kind==='mysql'?'ev@':'ev_')+suffix,ambiguousOwner='ev@'+suffix,limited='exec_'+suffix
  const manager=new SessionManager(),admin=await mysql.createConnection({host:settings.host,port:settings.port,user:settings.username,password:settings.password,dateStrings:true,supportBigNumbers:true,bigNumberStrings:true,decimalNumbers:false,jsonStrings:true,multipleStatements:false})
  let ownerCreated=false,ambiguousOwnerCreated=false,limitedCreated=false
  const target=(name:string)=>q(database)+'.'+q(name)
  const createProcedure=(name:string,parameters:string,body:string)=>admin.query('CREATE PROCEDURE '+target(name)+'('+parameters+') '+body)
  const count=async(tag:string)=>{const [rows]=await admin.execute('SELECT COUNT(*) AS count FROM '+target('effects')+' WHERE tag=?',[tag]);return Number((rows as {count:unknown}[])[0]!.count)}
  try{
   await admin.query('CREATE DATABASE '+q(database)+' CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci')
   await admin.query('CREATE TABLE '+target('effects')+' (id INT AUTO_INCREMENT PRIMARY KEY,tag VARCHAR(40) NOT NULL,payload TEXT) ENGINE=InnoDB')
   const session=await manager.connect(settings)
   const originalContext=async()=>{
    const r=await manager.execute(session.id,{action:'mysql.query',sql:'SELECT CONNECTION_ID() AS connection_id,DATABASE() AS database_name'})
    const settings=await manager.execute(session.id,{action:'mysql.query',sql:"SHOW SESSION VARIABLES WHERE Variable_name IN ('sql_mode','time_zone','autocommit')"})
    const values=Object.fromEntries(settings.rawRows!.map(row=>[String(row.Variable_name),row.Value]))
    return {...r.rawRows![0]!,sql_mode:values.sql_mode,time_zone:values.time_zone,autocommit_value:values.autocommit}
   }
   const before=await originalContext()
   assert.equal(before.database_name,null)
   const schedulerBefore=(await admin.query('SELECT @@GLOBAL.event_scheduler AS scheduler'))[0] as {scheduler:string}[]
   const newDraft={...newMysqlEventDraft(),name:'new_disabled',schedule:{kind:'recurring' as const,value:'1',unit:'DAY' as const,starts:'2035-01-02 03:04:05',ends:''},body:'INSERT INTO '+target('effects')+" (tag,payload) VALUES ('new_event','must remain disabled')"}
   await assert.rejects(manager.execute(session.id,{action:'mysql.eventSave',database,draft:newDraft,timeZone:'+05:45',confirmed:true}),/WRITE_CONFIRMATION_REQUIRED|READ_ONLY/)
   await manager.setWriteAccess(session.id,true)
   await assert.rejects(manager.execute(session.id,{action:'mysql.eventSave',database,draft:newDraft,timeZone:'+05:45'}),/WRITE_CONFIRMATION_REQUIRED|CONFIRMATION_REQUIRED/)
   await manager.execute(session.id,{action:'mysql.eventSave',database,draft:newDraft,timeZone:'+05:45',confirmed:true})
   const loadEvent=async(name:string)=>(await manager.execute(session.id,{action:'mysql.eventLoad',database,entity:name})).mysqlEvent!
   const newEvent=await loadEvent(newDraft.name)
   assert.equal(newEvent.status,'DISABLED');assert.equal(newEvent.context.timeZone,'+05:45');assert.equal(newEvent.editable,true)
   assert.equal(await count('new_event'),0)
   assert.deepEqual(await originalContext(),before)
   const list=(await manager.execute(session.id,{action:'mysql.eventList',database})).mysqlEvents!
   assert(list.items.some(item=>item.name===newDraft.name))
   assert.equal(list.scheduler,String(schedulerBefore[0]!.scheduler))

   // A different native definer detects ALTER EVENT's implicit definer change.
   // The locked account is used only as an event owner and cannot log in.
   await admin.query("CREATE USER '"+owner+"'@'localhost' ACCOUNT LOCK");ownerCreated=true
   await admin.query('GRANT EVENT,INSERT ON '+q(database)+".* TO '"+owner+"'@'localhost'")
   await admin.query("SET NAMES utf8mb4 COLLATE utf8mb4_general_ci")
   await admin.execute('SET SESSION time_zone = ?',['+08:00'])
   await admin.execute('SET SESSION sql_mode = ?',['STRICT_TRANS_TABLES,NO_BACKSLASH_ESCAPES'])
   if(kind==='mariadb'){
    await admin.query("CREATE USER '"+ambiguousOwner+"'@'localhost' ACCOUNT LOCK");ambiguousOwnerCreated=true
    await admin.query('GRANT EVENT,INSERT ON '+q(database)+".* TO '"+ambiguousOwner+"'@'localhost'")
    await admin.query("CREATE DEFINER='"+ambiguousOwner+"'@'localhost' EVENT "+target('ambiguous_definer')+" ON SCHEDULE EVERY 1 DAY STARTS '2035-01-02 00:00:00' ON COMPLETION PRESERVE DISABLE DO SELECT 1")
    const [meta]=await admin.execute('SELECT DEFINER FROM information_schema.EVENTS WHERE EVENT_SCHEMA=? AND EVENT_NAME=?',[database,'ambiguous_definer'])
    assert.equal((meta as {DEFINER:string}[])[0]!.DEFINER,ambiguousOwner+'@localhost')
    const protectedEvent=await loadEvent('ambiguous_definer')
    assert.equal(protectedEvent.definer.user+'@'+protectedEvent.definer.host,ambiguousOwner+'@localhost')
    assert.equal(protectedEvent.manageable,false);assert.equal(protectedEvent.editable,false);assert.match(protectedEvent.reason!,/多个 @/)
    await assert.rejects(manager.execute(session.id,{action:'mysql.eventStatus',database,entity:protectedEvent.name,enabled:true,baseline:protectedEvent,confirmed:true}),/受保护/)
    await assert.rejects(manager.execute(session.id,{action:'mysql.eventDrop',database,entity:protectedEvent.name,typedName:protectedEvent.name,baseline:protectedEvent,confirmed:true}),/受保护/)
    // A MySQL profile is allowed to connect to MariaDB. Protection must use
    // the native server family on both the explorer and disposable write driver.
    const mysqlProfile=await manager.connect({...settings,kind:'mysql'})
    try{
     assert.equal(mysqlProfile.kind,'mysql');assert.match(mysqlProfile.serverVersion!,/mariadb/i)
     const mysqlSnapshot=(await manager.execute(mysqlProfile.id,{action:'mysql.eventLoad',database,entity:protectedEvent.name})).mysqlEvent!
     assert.equal(mysqlSnapshot.engine,'mysql');assert.equal(mysqlSnapshot.manageable,false);assert.equal(mysqlSnapshot.editable,false);assert.match(mysqlSnapshot.reason!,/多个 @/)
     await manager.setWriteAccess(mysqlProfile.id,true)
     await assert.rejects(manager.execute(mysqlProfile.id,{action:'mysql.eventSave',database,draft:{...newMysqlEventDraft(),name:protectedEvent.name},baseline:mysqlSnapshot,confirmed:true}),/受保护/)
     await assert.rejects(manager.execute(mysqlProfile.id,{action:'mysql.eventStatus',database,entity:protectedEvent.name,enabled:true,baseline:mysqlSnapshot,confirmed:true}),/受保护/)
     await assert.rejects(manager.execute(mysqlProfile.id,{action:'mysql.eventDrop',database,entity:protectedEvent.name,typedName:protectedEvent.name,baseline:mysqlSnapshot,confirmed:true}),/受保护/)
    }finally{await manager.disconnect(mysqlProfile.id)}
    assert.equal((await loadEvent(protectedEvent.name)).definition,protectedEvent.definition)
    await admin.query('DROP EVENT '+target(protectedEvent.name))
   }
   await admin.query("CREATE DEFINER='"+owner+"'@'localhost' EVENT "+target('owned_event')+" ON SCHEDULE EVERY '1 02:03:04' DAY_SECOND STARTS '2035-02-03 04:05:06' ON COMPLETION PRESERVE DISABLE COMMENT 'before' DO BEGIN INSERT INTO "+target('effects')+" (tag,payload) VALUES ('owned_event','scheduled'); END")
   const owned=await loadEvent('owned_event')
   assert.equal(owned.manageable,true,owned.reason)
   if(!owned.editable){const [nativeSchedule]=await admin.execute('SELECT EVENT_TYPE,INTERVAL_VALUE,INTERVAL_FIELD,STARTS,ENDS,ON_COMPLETION FROM information_schema.EVENTS WHERE EVENT_SCHEMA=? AND EVENT_NAME=?',[database,'owned_event']);assert.fail(JSON.stringify({reason:owned.reason,schedule:nativeSchedule}))}
   assert.equal(owned.definer.user,owner,JSON.stringify({definer:owned.definer,definition:owned.definition}))
   assert.equal(owned.context.timeZone,'+08:00');assert.match(owned.context.sqlMode,/NO_BACKSLASH_ESCAPES/)
   await manager.execute(session.id,{action:'mysql.eventSave',database,draft:{...owned.draft!,comment:"preserved owner's context"},baseline:owned,confirmed:true})
   let current=await loadEvent('owned_event')
   assert.deepEqual(current.definer,owned.definer);assert.deepEqual(current.context,owned.context)
   assert.equal(current.status,'DISABLED');assert.equal(current.draft!.comment,"preserved owner's context")
   await manager.execute(session.id,{action:'mysql.eventStatus',database,entity:current.name,enabled:true,baseline:current,confirmed:true})
   current=await loadEvent('owned_event');assert.equal(current.status,'ENABLED');assert.deepEqual(current.context,owned.context);assert.deepEqual(current.definer,owned.definer)
   await manager.execute(session.id,{action:'mysql.eventStatus',database,entity:current.name,enabled:false,baseline:current,confirmed:true})
   current=await loadEvent('owned_event');assert.equal(current.status,'DISABLED')
   await admin.query('ALTER EVENT '+target('owned_event')+" COMMENT 'external change'")
   await assert.rejects(manager.execute(session.id,{action:'mysql.eventSave',database,draft:{...current.draft!,comment:'must not overwrite'},baseline:current,confirmed:true}),/事件受保护或已变化/)
   current=await loadEvent('owned_event');assert.equal(current.draft!.comment,'external change')
   await assert.rejects(manager.execute(session.id,{action:'mysql.eventDrop',database,entity:current.name,baseline:current,typedName:'wrong',confirmed:true}),/完整事件名称/)
   await manager.execute(session.id,{action:'mysql.eventDrop',database,entity:current.name,baseline:current,typedName:current.name,confirmed:true})
   await assert.rejects(loadEvent(current.name),/不存在或不可见/)
   const onceDraft={...newMysqlEventDraft(),name:'once_event',schedule:{kind:'once' as const,at:'2035-03-04 05:06:07'}}
   await manager.execute(session.id,{action:'mysql.eventSave',database,draft:onceDraft,timeZone:'+05:45',confirmed:true})
   const once=await loadEvent('once_event');assert.deepEqual(once.draft!.schedule,onceDraft.schedule);assert.equal(once.status,'DISABLED')
   await manager.execute(session.id,{action:'mysql.begin',confirmed:true})
   await assert.rejects(manager.execute(session.id,{action:'mysql.eventDrop',database,entity:once.name,baseline:once,typedName:once.name,confirmed:true}),/SESSION_BUSY|TRANSACTION_ACTIVE/)
   assert.equal(manager.info(session.id).transaction,true)
   await manager.execute(session.id,{action:'mysql.rollback'})
   assert.deepEqual(await originalContext(),before)
   assert.equal(((await admin.query('SELECT @@GLOBAL.event_scheduler AS scheduler'))[0] as {scheduler:string}[])[0]!.scheduler,schedulerBefore[0]!.scheduler)

   await createProcedure('typed_call','IN p_text VARCHAR(255), IN p_big BIGINT, IN p_json JSON, IN p_null VARCHAR(20), IN p_bytes VARBINARY(64), INOUT p_amount DECIMAL(30,5), OUT p_blob BLOB, OUT p_null_out TEXT',
    'BEGIN INSERT INTO '+target('effects')+" (tag,payload) VALUES ('typed_call',p_text); SELECT p_text AS text_value,p_big AS bigint_value,p_json AS json_value,p_null AS null_value,p_amount AS amount_value,CONNECTION_ID() AS call_connection; SET p_amount=p_amount+1.00000; SET p_blob=CONCAT(p_bytes,UNHEX('8041')); SET p_null_out=NULL; SELECT 42 AS answer,1 AS duplicate,2 AS duplicate,3 AS `duplicate#2`; END")
   const loadRoutine=async(name:string)=>(await manager.execute(session.id,{action:'mysql.routineLoad',database,entity:name})).mysqlRoutine!
   const routines=(await manager.execute(session.id,{action:'mysql.routineList',database})).mysqlRoutines!
   assert(routines.items.some(item=>item.name==='typed_call'))
   let routine=await loadRoutine('typed_call')
   assert.deepEqual(routine.parameters.map(p=>p.mode),['IN','IN','IN','IN','IN','INOUT','OUT','OUT'])
   const injection="quote\\' ); DROP TABLE effects; --",json=JSON.stringify({message:'中文',quote:injection})
   const args:MysqlRoutineArgument[]=[{kind:'text',value:injection},{kind:'integer',value:'9007199254740993'},{kind:'json',value:json},{kind:'null'},{kind:'base64',value:'AP8='},{kind:'decimal',value:'123456789012345.12345'},{kind:'null'},{kind:'null'}]
   const call=(baseline:MysqlRoutineSnapshot,arguments_:MysqlRoutineArgument[]=[],limit=100)=>manager.execute(session.id,{action:'mysql.routineCall',database,entity:baseline.name,baseline,arguments:arguments_,limit,confirmed:true})
   await assert.rejects(manager.execute(session.id,{action:'mysql.routineCall',database,entity:routine.name,baseline:routine,arguments:args}),/WRITE_CONFIRMATION_REQUIRED/)
   await manager.setWriteAccess(session.id,false)
   await assert.rejects(call(routine,args),/WRITE_CONFIRMATION_REQUIRED|READ_ONLY/)
   await manager.setWriteAccess(session.id,true)
   for(const sql of ['CALL '+target('typed_call')+'()','KILL QUERY '+String(before.connection_id)])await assert.rejects(manager.execute(session.id,{action:'mysql.query',database,sql,confirmed:true}))
   const response=await call(routine,args,1),result=response.mysqlRoutineResult!
   assert.equal(response.disconnected,false);assert.equal(result.sets.length,2);assert.equal(result.truncated,false)
   const row=result.sets[0]!.rawRows![0]!
   assert.equal(row.text_value,injection);assert.equal(row.bigint_value,'9007199254740993');assert.equal(row.null_value,null);assert.equal(row.amount_value,'123456789012345.12345')
   assert.deepEqual(JSON.parse(String(row.json_value)),JSON.parse(json));assert.notEqual(String(row.call_connection),String(before.connection_id))
   assert.deepEqual(result.sets[1]!.columns,['answer','duplicate','duplicate#2','duplicate#2#2'])
   assert.equal(String(result.sets[1]!.rawRows![0]!['duplicate#2#2']),'3')
   assert.deepEqual(result.outputs.map(p=>[p.name,p.value,p.encoding]),[['p_amount','123456789012346.12345',undefined],['p_blob','AP+AQQ==','base64'],['p_null_out',null,undefined]])
   assert.equal(await count('typed_call'),1)
   const second=(await call(routine,args)).mysqlRoutineResult!
   assert.notEqual(String(second.sets[0]!.rawRows![0]!.call_connection),String(row.call_connection))
   assert.equal(await count('typed_call'),2)
   const forged=structuredClone(routine);forged.parameters[0]!.type='int'
   await assert.rejects(call(forged,args),/存储过程已变化/)
   await admin.query('ALTER PROCEDURE '+target('typed_call')+" COMMENT 'revised outside'")
   await assert.rejects(call(routine,args),/存储过程已变化/)
   routine=await loadRoutine('typed_call')
   await manager.execute(session.id,{action:'mysql.begin',confirmed:true})
   await assert.rejects(call(routine,args),/SESSION_BUSY|TRANSACTION_ACTIVE/)
   await manager.execute(session.id,{action:'mysql.rollback'})
   assert.deepEqual(await originalContext(),before)

   await createProcedure('drain_after_limit','',
    'BEGIN SELECT 1 AS value UNION ALL SELECT 2 UNION ALL SELECT 3; INSERT INTO '+target('effects')+" (tag,payload) VALUES ('after_preview_limit','finished'); SELECT 'finished' AS final_value; END")
   const drained=(await call(await loadRoutine('drain_after_limit'),[],1)).mysqlRoutineResult!
   assert.equal(drained.truncated,true);assert.equal(drained.sets[0]!.rows.length,1);assert.equal(drained.sets[1]!.rawRows![0]!.final_value,'finished')
   assert.equal(await count('after_preview_limit'),1)

   await createProcedure('open_transaction','',
    "BEGIN SET SESSION time_zone='+12:00'; SET SESSION sql_mode=''; SET autocommit=0; INSERT INTO "+target('effects')+" (tag,payload) VALUES ('uncommitted','must roll back'); SELECT @@autocommit AS autocommit_value,@@SESSION.time_zone AS call_zone; END")
   const uncommitted=(await call(await loadRoutine('open_transaction'))).mysqlRoutineResult!
   assert.equal(Number(uncommitted.sets[0]!.rawRows![0]!.autocommit_value),0);assert.equal(uncommitted.sets[0]!.rawRows![0]!.call_zone,'+12:00')
   assert.equal(uncommitted.transactionRolledBack,true);assert.equal(await count('uncommitted'),0)
   assert.deepEqual(await originalContext(),before)

   await createProcedure('committed_then_error','',
    'BEGIN INSERT INTO '+target('effects')+" (tag,payload) VALUES ('before_error','committed'); SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='fixture-private-error-payload'; END")
   await assert.rejects(call(await loadRoutine('committed_then_error')),error=>{
    assert(error instanceof Error);assert.match(error.message,/ROUTINE_UNCERTAIN|已提交的修改/);assert(!error.message.includes('fixture-private-error-payload'));return true
   })
   assert.equal(await count('before_error'),1);assert.deepEqual(await originalContext(),before)

   // EXECUTE alone must not bypass the mandatory full-definition review.
   const limitedPassword=randomBytes(24).toString('hex')
   await admin.query("CREATE USER '"+limited+"'@'%' IDENTIFIED BY ?",[limitedPassword]);limitedCreated=true
   await admin.query('GRANT EXECUTE ON PROCEDURE '+target('typed_call')+" TO '"+limited+"'@'%'")
   const restricted=await manager.connect({...settings,username:limited,password:limitedPassword})
   await assert.rejects(manager.execute(restricted.id,{action:'mysql.routineLoad',database,entity:'typed_call'}),/需要读取存储过程完整定义|DATABASE_ERROR/)
   await manager.disconnect(restricted.id)

   await createProcedure('cancel_after_commit','',
    'BEGIN INSERT INTO '+target('effects')+" (tag,payload) VALUES ('before_cancel','committed'); DO SLEEP(3); INSERT INTO "+target('effects')+" (tag,payload) VALUES ('after_cancel','outcome must be checked'); END")
   const cancelling=call(await loadRoutine('cancel_after_commit')).then(value=>({value,error:undefined}),error=>({value:undefined,error: error as Error}))
   await eventually(async()=>await count('before_cancel')===1)
   await assert.rejects(manager.execute(session.id,{action:'mysql.eventList',database}),/SESSION_BUSY/)
   assert.equal(manager.cancelQuery(session.id),true)
   const cancelled=await cancelling;assert(cancelled.error);assert.match(cancelled.error.message,/ROUTINE_CANCELLED/)
   assert.equal(manager.info(session.id).transaction,false);assert.equal(await count('before_cancel'),1)
   assert.deepEqual(await originalContext(),before)
   // Closing a client connection does not promise rollback of committed effects
   // or immediate server interruption, so after_cancel is intentionally unchecked.

   await createProcedure('timeout_after_commit','',
    'BEGIN INSERT INTO '+target('effects')+" (tag,payload) VALUES ('before_timeout','committed'); DO SLEEP(32); INSERT INTO "+target('effects')+" (tag,payload) VALUES ('after_timeout','outcome must be checked'); END")
   await assert.rejects(call(await loadRoutine('timeout_after_commit')),/ROUTINE_TIMEOUT/)
   assert.equal(await count('before_timeout'),1);assert.deepEqual(await originalContext(),before)
  }finally{
   await manager.closeAll()
   await admin.query({sql:'DROP DATABASE IF EXISTS '+q(database),timeout:10_000}).catch(()=>{})
   if(limitedCreated)await admin.query("DROP USER '"+limited+"'@'%'").catch(()=>{})
   if(ownerCreated)await admin.query("DROP USER '"+owner+"'@'localhost'").catch(()=>{})
   if(ambiguousOwnerCreated)await admin.query("DROP USER '"+ambiguousOwner+"'@'localhost'").catch(()=>{})
   await admin.end()
  }
 })
}
