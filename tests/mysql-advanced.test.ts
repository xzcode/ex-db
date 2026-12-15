import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import test from 'node:test'
import type {Connection,FieldPacket} from 'mysql2'
import type {SqlValue} from '../src/shared/types'
import {mysqlAdvancedActions,mysqlAdvancedPreview,mysqlAdvancedWrites,mysqlEventDropSql,mysqlEventInterval,mysqlEventSaveSql,mysqlEventScheduleSql,newMysqlEventDraft,validateMysqlRoutineArguments,type MysqlEventSnapshot,type MysqlRoutineArgument,type MysqlRoutineSnapshot} from '../src/shared/mysql-advanced'
import {executeMysqlAdvanced,type MysqlAdvancedBackend,type MysqlAdvancedQuery} from '../src/main/operations/mysql-advanced'
import {inspectSql} from '../src/main/operations/sql-policy'

const read={writable:false,confirmed:false},write={writable:true,confirmed:true}
const clone=<T,>(value:T):T=>JSON.parse(JSON.stringify(value))
const native=(data:Record<string,unknown>[]):MysqlAdvancedQuery=>({columns:Object.keys(data[0]||{}),values:data.map(row=>Object.values(row)),truncated:false})
const parameterRows=[
 {ORDINAL_POSITION:1,PARAMETER_MODE:'IN',PARAMETER_NAME:'input_text',DTD_IDENTIFIER:'varchar(200)',DATA_TYPE:'varchar'},
 {ORDINAL_POSITION:2,PARAMETER_MODE:'IN',PARAMETER_NAME:'input_bigint',DTD_IDENTIFIER:'bigint',DATA_TYPE:'bigint'},
 {ORDINAL_POSITION:3,PARAMETER_MODE:'INOUT',PARAMETER_NAME:'running_decimal',DTD_IDENTIFIER:'decimal(30,5)',DATA_TYPE:'decimal'},
 {ORDINAL_POSITION:4,PARAMETER_MODE:'OUT',PARAMETER_NAME:'output_bytes',DTD_IDENTIFIER:'blob',DATA_TYPE:'blob'},
 {ORDINAL_POSITION:5,PARAMETER_MODE:'IN',PARAMETER_NAME:'input_nullable',DTD_IDENTIFIER:'varchar(20)',DATA_TYPE:'varchar'},
]
class Backend implements MysqlAdvancedBackend{
 transactionActive=false
 serverVersion?:string
 invalidated=false
 queries:{sql:string;parameters:(SqlValue|Buffer)[];prepared?:boolean}[]=[]
 calls:{sql:string;parameters:(SqlValue|Buffer)[]}[]=[]
 event={EVENT_NAME:'nightly',DEFINER:'svc@one@host@two',TIME_ZONE:'+08:00',EVENT_TYPE:'RECURRING',EXECUTE_AT:null,INTERVAL_VALUE:'2',INTERVAL_FIELD:'DAY',STARTS:'2031-01-02 03:04:05',ENDS:null,STATUS:'DISABLED',ON_COMPLETION:'PRESERVE',EVENT_COMMENT:'original',EVENT_DEFINITION:'BEGIN SELECT 1; END',SQL_MODE:'NO_BACKSLASH_ESCAPES',CHARACTER_SET_CLIENT:'utf8mb4',COLLATION_CONNECTION:'utf8mb4_general_ci',DATABASE_COLLATION:'utf8mb4_general_ci',LAST_EXECUTED:null as string|null}
 definition='CREATE DEFINER=`svc@one`@`host@two` EVENT `nightly` ON SCHEDULE EVERY 2 DAY STARTS \'2031-01-02 03:04:05\' ON COMPLETION PRESERVE DISABLE COMMENT \'original\' DO BEGIN SELECT 1; END'
 procedure='CREATE DEFINER=`root`@`localhost` PROCEDURE `run`(IN input_text VARCHAR(200), IN input_bigint BIGINT, INOUT running_decimal DECIMAL(30,5), OUT output_bytes BLOB, IN input_nullable VARCHAR(20)) BEGIN SELECT input_text; END'
 parameters=clone(parameterRows)
 eventPage?:Record<string,unknown>[]
 metadataTruncated=false
 body:(query:EventEmitter)=>void=query=>{
  query.emit('fields',[{name:'v',columnType:253},{name:'v',columnType:8},{name:'v#2',columnType:246},{name:'nullable',columnType:6},{name:'bytes',columnType:252,characterSet:63}] as FieldPacket[],0)
  query.emit('result',['first','9007199254740993','123456789012345.12345',null,Buffer.from([0,255])],0)
  query.emit('fields',[{name:'second',columnType:3}] as FieldPacket[],1)
  query.emit('result',[2],1)
  query.emit('result',{affectedRows:7,warningStatus:2,serverStatus:1},2)
  query.emit('end')
 }
 core={execute:(options:{sql:string},parameters:(SqlValue|Buffer)[])=>{
  this.calls.push({sql:options.sql,parameters});const query=new EventEmitter();queueMicrotask(()=>this.body(query));return query
 }} as unknown as Connection
 invalidate(){this.invalidated=true}
 async query(sql:string,parameters:(SqlValue|Buffer)[],_limit:number,prepared?:boolean):Promise<MysqlAdvancedQuery>{
  this.queries.push({sql,parameters,prepared})
  if(sql.startsWith('SHOW CREATE EVENT'))return native([{'Create Event':this.definition}])
  if(sql.includes('FROM information_schema.EVENTS'))return {...native(sql.includes('ORDER BY')?(this.eventPage||[this.event]):[this.event]),truncated:this.metadataTruncated}
  if(sql.startsWith('SELECT @@GLOBAL.event_scheduler'))return native([{scheduler:'OFF',timeZone:'+00:00',serverTime:'2030-01-01 00:00:00'}])
  if(sql.startsWith('SELECT @@SESSION.sql_mode'))return native([{sqlMode:'STRICT_TRANS_TABLES',timeZone:'+00:00',charset:'utf8mb4',collation:'utf8mb4_bin',currentDatabase:'original_db'}])
  if(sql.includes('FROM information_schema.SCHEMATA'))return native([{DEFAULT_COLLATION_NAME:'utf8mb4_general_ci'}])
  if(sql.includes('FROM information_schema.ROUTINES'))return native([{ROUTINE_NAME:'run',DEFINER:'root@localhost',SECURITY_TYPE:'DEFINER',SQL_DATA_ACCESS:'MODIFIES SQL DATA',ROUTINE_COMMENT:''}])
  if(sql.startsWith('SHOW CREATE PROCEDURE'))return native([{'Create Procedure':this.procedure,sql_mode:'STRICT_TRANS_TABLES',character_set_client:'utf8mb4',collation_connection:'utf8mb4_general_ci','Database Collation':'utf8mb4_general_ci'}])
  if(sql.includes('FROM information_schema.PARAMETERS'))return native(this.parameters)
  if(sql.startsWith('SELECT @__exdb_b11_'))return native([{out_3:'123456789012345.54321',out_4:Buffer.from([0,128,255])}])
  if(/^(?:USE |SET |CREATE EVENT |ALTER DEFINER = |DROP EVENT )/.test(sql))return native([])
  throw Error('Unexpected fixture query')
 }
}
async function eventSnapshot(io:Backend){return (await executeMysqlAdvanced('mysql',{action:'mysql.eventLoad',database:'app',entity:'nightly'},read,io)).mysqlEvent!}
async function routineSnapshot(io:Backend){return (await executeMysqlAdvanced('mysql',{action:'mysql.routineLoad',database:'app',entity:'run'},read,io)).mysqlRoutine!}
const arguments_:MysqlRoutineArgument[]=[{kind:'text',value:"x'); DROP TABLE important; --"},{kind:'integer',value:'9007199254740993'},{kind:'decimal',value:'123456789012345.12345'},{kind:'null'},{kind:'null'}]

test('event DDL validates schedules, escapes names, preserves definer and creates disabled',async()=>{
 const io=new Backend(),baseline=await eventSnapshot(io)
 assert.equal(baseline.editable,true);assert.equal(baseline.manageable,true)
 assert.deepEqual(baseline.definer,{user:'svc@one',host:'host@two'})
 const draft={...newMysqlEventDraft(),name:'a`b',body:'BEGIN SELECT 1; END'}
 assert.match(mysqlEventSaveSql('mysql','app`db',draft),/^CREATE EVENT `app``db`\.`a``b`[\s\S]*\nDISABLE\n/)
 const altered=mysqlEventSaveSql('mysql','app',{...baseline.draft!,comment:"it's changed"},baseline)
 assert.match(altered,/^ALTER DEFINER = 'svc@one'@'host@two' EVENT `app`\.`nightly`/)
 assert.match(altered,/COMMENT 'it''s changed'/)
 assert.equal(mysqlEventScheduleSql({kind:'once',at:'2032-02-29 23:59:59'}),"AT '2032-02-29 23:59:59'")
 assert.equal(mysqlEventInterval('1-2','YEAR_MONTH'),"'1-2' YEAR_MONTH")
 assert.equal(mysqlEventInterval('2 03:04:05','DAY_SECOND'),"'2 03:04:05' DAY_SECOND")
 assert.equal(mysqlEventInterval('24:59:59','HOUR_SECOND'),"'24:59:59' HOUR_SECOND")
 for(const interval of ['0','-1','1.0','1;DROP EVENT x','1e3','01'])assert.throws(()=>mysqlEventInterval(interval,'DAY'),/MYSQL_ADVANCED/)
 for(const [value,unit] of [['0-0','YEAR_MONTH'],['1-12','YEAR_MONTH'],['1 24:00:00','DAY_SECOND'],['1:60','MINUTE_SECOND'],['1.2','SECOND_MICROSECOND'],['1\' OR 1=1','DAY_HOUR']])assert.throws(()=>mysqlEventInterval(value,unit),/MYSQL_ADVANCED/)
 for(const at of ['2031-02-29 00:00:00','2032-04-31 00:00:00','2032-01-01 24:00:00','2032-01-01 00:00:60','CURRENT_TIMESTAMP','2032-01-01T00:00:00'])assert.throws(()=>mysqlEventScheduleSql({kind:'once',at}),/MYSQL_ADVANCED/)
 assert.throws(()=>mysqlEventScheduleSql({kind:'recurring',value:'1',unit:'DAY',starts:'2032-01-02 00:00:00',ends:'2032-01-01 00:00:00'}),/结束时间/)
 assert.throws(()=>mysqlEventSaveSql('mysql','mysql',draft),/系统数据库/)
 assert.throws(()=>mysqlEventSaveSql('mysql','app',{...draft,body:'SELECT 1; DROP TABLE x'}),/PROGRAM_DESIGN/)
 assert.throws(()=>mysqlEventDropSql('mysql','app','nightly',baseline,' nightLy '),/完整事件名称/)
 const preview=mysqlAdvancedPreview('mysql',{action:'mysql.eventSave',database:'app',draft,timeZone:'+05:45'})
 assert.match(preview,/^SET SESSION time_zone = '\+05:45';/)
 assert.throws(()=>mysqlAdvancedPreview('mysql',{action:'mysql.eventSave',database:'app',draft,timeZone:"UTC'; SELECT 1; --"}),/时区无效/)
})

test('write classification is explicit and generic SQL never admits CALL or KILL',()=>{
 assert.deepEqual(mysqlAdvancedActions.filter(action=>mysqlAdvancedWrites({action})),['mysql.eventSave','mysql.eventStatus','mysql.eventDrop','mysql.routineCall'])
 for(const writable of [false,true])for(const sql of ['CALL app.run()','KILL 123','KILL QUERY 123'])assert.throws(()=>inspectSql(sql,writable))
})

test('native quoted compound intervals round-trip through strict unquoted form values',async()=>{
 const io=new Backend();io.event.INTERVAL_FIELD='DAY_SECOND';io.event.INTERVAL_VALUE="'1 2:3:4'"
 const snapshot=await eventSnapshot(io)
 assert.equal(snapshot.editable,true,snapshot.reason)
 assert.equal(snapshot.draft!.schedule.kind,'recurring')
 assert.equal((snapshot.draft!.schedule as {value:string}).value,'1 2:3:4')
 assert.match(mysqlEventSaveSql('mysql','app',snapshot.draft!,snapshot),/ON SCHEDULE EVERY '1 2:3:4' DAY_SECOND/)
 for(const invalid of ["'1 24:3:4'","'1 2:3:4'; DROP EVENT other",'93784',"'1 2:3:4'' OR 'x'='x'"]){io.event.INTERVAL_VALUE=invalid;assert.equal((await eventSnapshot(io)).editable,false)}
})

test('MariaDB ambiguous flattened definers are view-only and native definer disagreements are rejected',async()=>{
 const io=new Backend()
 const ambiguous=(await executeMysqlAdvanced('mariadb',{action:'mysql.eventLoad',database:'app',entity:'nightly'},read,io)).mysqlEvent!
 assert.equal(ambiguous.manageable,false);assert.equal(ambiguous.editable,false);assert.match(ambiguous.reason!,/多个 @/)
 await assert.rejects(executeMysqlAdvanced('mariadb',{action:'mysql.eventStatus',database:'app',entity:'nightly',enabled:true,baseline:ambiguous},write,io),/受保护/)
 assert(!io.queries.some(query=>query.sql.startsWith('ALTER ')))
 io.serverVersion='11.4.13-MariaDB'
 const mysqlProfile=await eventSnapshot(io)
 assert.equal(mysqlProfile.engine,'mysql');assert.equal(mysqlProfile.manageable,false);assert.match(mysqlProfile.reason!,/多个 @/)
 io.serverVersion=undefined
 io.event.DEFINER='different@localhost'
 const disagreed=await eventSnapshot(io)
 assert.equal(disagreed.manageable,false);assert.match(disagreed.reason!,/无法保留事件定义者/)
})

test('event writes require both authorization gates and reject active transactions before any query',async()=>{
 const op={action:'mysql.eventSave' as const,database:'app',draft:{...newMysqlEventDraft(),name:'new_event'}}
 for(const context of [read,{writable:true,confirmed:false}]){
  const io=new Backend();await assert.rejects(executeMysqlAdvanced('mysql',op,context,io),/READ_ONLY|CONFIRMATION_REQUIRED/);assert.equal(io.queries.length,0)
 }
 const busy=new Backend();busy.transactionActive=true
 await assert.rejects(executeMysqlAdvanced('mysql',op,write,busy),/TRANSACTION_ACTIVE/);assert.equal(busy.queries.length,0)
 const io=new Backend();await executeMysqlAdvanced('mysql',{...op,timeZone:'+05:45'},write,io)
 const zone=io.queries.find(x=>x.sql==='SET SESSION time_zone = ?')!
 assert.deepEqual(zone.parameters,['+05:45']);assert.equal(zone.prepared,true)
 assert.match(io.queries.find(x=>x.sql.startsWith('CREATE EVENT'))!.sql,/\nDISABLE\n/)
 assert(!io.queries.some(x=>/SET\s+(?:@@)?GLOBAL|event_scheduler\s*=/.test(x.sql)))
})

test('event replacement and status use current native identity, retain context, reject tampering and stale snapshots',async()=>{
 const io=new Backend(),baseline=await eventSnapshot(io)
 io.queries=[];io.event.LAST_EXECUTED='2030-01-01 10:00:00'
 await executeMysqlAdvanced('mysql',{action:'mysql.eventStatus',database:'app',entity:'nightly',enabled:true,baseline},write,io)
 const actual=io.queries.find(x=>x.sql.startsWith('ALTER DEFINER'))!
 assert.equal(actual.sql,"ALTER DEFINER = 'svc@one'@'host@two' EVENT `app`.`nightly` ENABLE")
 assert.deepEqual(io.queries.filter(x=>x.sql==='SET SESSION time_zone = ?').map(x=>x.parameters[0]),['+08:00','+00:00'])
 assert.deepEqual(io.queries.filter(x=>x.sql==='SET SESSION sql_mode = ?').map(x=>x.parameters[0]),['NO_BACKSLASH_ESCAPES','STRICT_TRANS_TABLES'])
 assert.equal(io.queries.at(-1)?.sql,'USE `original_db`')
 const forged=clone(baseline);forged.definer.user='attacker'
 await assert.rejects(executeMysqlAdvanced('mysql',{action:'mysql.eventStatus',database:'app',entity:'nightly',enabled:true,baseline:forged},write,io),/事件受保护或已变化/)
 io.event.EVENT_COMMENT='changed elsewhere'
 await assert.rejects(executeMysqlAdvanced('mysql',{action:'mysql.eventSave',database:'app',draft:baseline.draft!,baseline},write,io),/事件受保护或已变化/)
 assert.equal(io.queries.filter(x=>x.sql.startsWith('ALTER DEFINER')).length,1)
})

test('replication events and incomplete definitions cannot be mutated; metadata pages stay bounded',async()=>{
 const io=new Backend();io.event.STATUS='SLAVESIDE_DISABLED'
 const snapshot=await eventSnapshot(io);assert.equal(snapshot.manageable,false);assert.match(snapshot.reason!,/复制侧/)
 await assert.rejects(executeMysqlAdvanced('mysql',{action:'mysql.eventDrop',database:'app',entity:'nightly',baseline:snapshot,typedName:'nightly'},write,io),/受保护/)
 io.event.STATUS='DISABLED';io.event.EVENT_DEFINITION='SELECT \'legacy\\escape\''
 const legacy=await eventSnapshot(io);assert.equal(legacy.manageable,true);assert.equal(legacy.editable,false)
 io.definition='';await assert.rejects(eventSnapshot(io),/完整读取/)
 io.eventPage=Array.from({length:201},(_,i)=>({...io.event,EVENT_NAME:'e'+i}))
 const page=await executeMysqlAdvanced('mysql',{action:'mysql.eventList',database:'app',offset:200},read,io)
 assert.equal(page.mysqlEvents?.items.length,200);assert.equal(page.mysqlEvents?.nextOffset,400);assert.equal(page.mysqlEvents?.scheduler,'OFF')
 assert(io.queries.some(x=>x.sql.endsWith('LIMIT 201 OFFSET 200')))
 io.metadataTruncated=true;await assert.rejects(executeMysqlAdvanced('mysql',{action:'mysql.eventList',database:'app'},read,io),/完整读取上限/)
})

test('routine argument validation retains exact numbers, explicit NULL and typed binary data',async()=>{
 const io=new Backend(),snapshot=await routineSnapshot(io)
 assert.equal(snapshot.parameters.length,5)
 assert.deepEqual(validateMysqlRoutineArguments(snapshot,arguments_),arguments_)
 for(const argument of [{kind:'integer',value:'NaN'},{kind:'decimal',value:'Infinity'},{kind:'boolean',value:'1'},{kind:'json',value:'{"bad"'},{kind:'base64',value:'@==='}] as MysqlRoutineArgument[]){const invalid=clone(arguments_);invalid[0]=argument;assert.throws(()=>validateMysqlRoutineArguments(snapshot,invalid),/MYSQL_ADVANCED/)}
 const badOut=clone(arguments_);badOut[3]={kind:'text',value:'not an output'}
 assert.throws(()=>validateMysqlRoutineArguments(snapshot,badOut),/参数值无效/)
 assert.throws(()=>validateMysqlRoutineArguments(snapshot,arguments_.slice(1)),/数量不匹配/)
 const huge=clone(arguments_);huge[0]={kind:'text',value:'中'.repeat(180000)}
 assert.throws(()=>validateMysqlRoutineArguments(snapshot,huge),/参数值过大/)
})

test('CALL binds inputs, isolates output variables, preserves multiple typed results and cleans up',async()=>{
 const io=new Backend(),baseline=await routineSnapshot(io)
 const operation={action:'mysql.routineCall' as const,database:'app',entity:'run',baseline,arguments:arguments_,limit:5}
 const result=(await executeMysqlAdvanced('mysql',operation,write,io)).mysqlRoutineResult!
 assert.equal(io.calls.length,1)
 assert.match(io.calls[0]!.sql,/^CALL `app`\.`run`\(\?, \?, @__exdb_b11_[0-9a-f]{32}_3, @__exdb_b11_[0-9a-f]{32}_4, \?\)$/)
 assert(!io.calls[0]!.sql.includes('DROP TABLE'))
 assert.deepEqual(io.calls[0]!.parameters,[arguments_[0]!.value,'9007199254740993',null])
 assert(io.queries.some(x=>x.sql.startsWith('SET @__exdb_b11_')&&x.parameters[0]==='123456789012345.12345'&&x.prepared===true))
 assert.equal(result.sets.length,2)
 assert.deepEqual(result.sets[0]!.columns,['v','v#2','v#2#2','nullable','bytes'])
 assert.equal(result.sets[0]!.rawRows?.[0]?.['v#2'],'9007199254740993')
 assert.equal(result.sets[0]!.rawRows?.[0]?.['v#2#2'],'123456789012345.12345')
 assert.deepEqual(result.sets[0]!.nullCells,[[3]])
 assert.equal(result.sets[0]!.binaryCells?.[0]?.bytes,'AP8=')
 assert.equal(result.sets[1]!.rawRows?.[0]?.second,2)
 assert.deepEqual(result.outputs,[{name:'running_decimal',mode:'INOUT',type:'decimal(30,5)',value:'123456789012345.54321'},{name:'output_bytes',mode:'OUT',type:'blob',value:'AID/',encoding:'base64'}])
 assert.equal(result.affectedRows,'7');assert.equal(result.warningCount,2);assert.equal(result.transactionRolledBack,true)
 assert.match(io.queries.at(-1)!.sql,/^SET @__exdb_b11_[0-9a-f]{32}_3 = NULL, @__exdb_b11_[0-9a-f]{32}_4 = NULL$/)
 await executeMysqlAdvanced('mysql',operation,write,io)
 assert.notEqual(io.calls[0]!.sql,io.calls[1]!.sql)
 const binary=clone(arguments_);binary[0]={kind:'base64',value:'AP8='}
 await executeMysqlAdvanced('mysql',{...operation,arguments:binary},write,io)
 assert.deepEqual(io.calls[2]!.parameters[0],Buffer.from([0,255]))
})

test('CALL drains beyond the preview cap without replay, but aborts an oversized native result',async()=>{
 const io=new Backend(),baseline=await routineSnapshot(io);let finished=false
 io.body=query=>{
  query.emit('fields',[{name:'row',columnType:3}],0)
  for(let i=0;i<12;i++)query.emit('result',[i],0)
  finished=true;query.emit('result',{affectedRows:1,warningStatus:0,serverStatus:2},1);query.emit('end')
 }
 const op={action:'mysql.routineCall' as const,database:'app',entity:'run',baseline,arguments:arguments_,limit:2}
 const result=(await executeMysqlAdvanced('mysql',op,write,io)).mysqlRoutineResult!
 assert.equal(result.sets[0]!.rows.length,2);assert.equal(result.truncated,true);assert.equal(finished,true);assert.equal(io.invalidated,false);assert.equal(io.calls.length,1)
 io.body=query=>{query.emit('fields',[{name:'huge',columnType:253}],0);query.emit('result',['x'.repeat(512*1024)],0);query.emit('end')}
 await assert.rejects(executeMysqlAdvanced('mysql',op,write,io),/ROUTINE_UNCERTAIN/);assert.equal(io.invalidated,true)
})

test('CALL refuses stale metadata and transactions before invocation; cancellation reports uncertain effects',async()=>{
 const io=new Backend(),baseline=await routineSnapshot(io),op={action:'mysql.routineCall' as const,database:'app',entity:'run',baseline,arguments:arguments_}
 for(const context of [read,{writable:true,confirmed:false}])await assert.rejects(executeMysqlAdvanced('mysql',op,context,io),/READ_ONLY|CONFIRMATION_REQUIRED/)
 io.transactionActive=true;await assert.rejects(executeMysqlAdvanced('mysql',op,write,io),/TRANSACTION_ACTIVE/);io.transactionActive=false
 const forged=clone(baseline);forged.parameters[0]!.type='int'
 await assert.rejects(executeMysqlAdvanced('mysql',{...op,baseline:forged},write,io),/存储过程已变化/)
 io.procedure+=' /* revised */';await assert.rejects(executeMysqlAdvanced('mysql',op,write,io),/存储过程已变化/);assert.equal(io.calls.length,0)
 const fresh=await routineSnapshot(io),controller=new AbortController()
 io.body=()=>controller.abort(Error('CANCELLED: 操作已取消'))
 await assert.rejects(executeMysqlAdvanced('mysql',{...op,baseline:fresh},{...write,signal:controller.signal},io),/已提交的修改可能已生效/)
 assert.equal(io.invalidated,true);assert.equal(io.calls.length,1)
 assert(!io.queries.at(-1)!.sql.includes(' = NULL'))
})
