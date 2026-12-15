import {createHash,randomBytes} from 'node:crypto'
import type {Connection as CoreConnection,FieldPacket,ResultSetHeader} from 'mysql2'
import type {OperationResult,SqlRow,SqlValue} from '../../shared/types'
import {mysqlFieldType} from '../../shared/object-inspection'
import {designLiteral,designIdentifier} from '../../shared/table-designer'
import {programBody} from '../../shared/program-design'
import {mysqlAdvancedError,mysqlAdvancedScope,mysqlAdvancedTarget,mysqlAdvancedWrites,mysqlEventDropSql,mysqlEventSaveSql,mysqlEventScheduleSql,mysqlEventStatusSql,mysqlEventTimeZone,validateMysqlRoutineArguments,type MysqlAdvancedEngine,type MysqlAdvancedOperation,type MysqlEventDraft,type MysqlEventPage,type MysqlEventSnapshot,type MysqlEventSummary,type MysqlRoutineArgument,type MysqlRoutineCallResult,type MysqlRoutineOutput,type MysqlRoutinePage,type MysqlRoutineParameter,type MysqlRoutineSnapshot} from '../../shared/mysql-advanced'
import {checkAborted,databaseError,displayCell,emptyResult,MAX_BYTES,MAX_ROWS,MAX_VALUE_BYTES,requireWrite,TIMEOUT_MS,type OperationContext} from './common'

export interface MysqlAdvancedQuery{columns:string[];values:unknown[][];truncated:boolean}
export interface MysqlAdvancedBackend{
 transactionActive:boolean
 /** Observed by the adapter on this physical connection, independent of its configured profile. */
 serverVersion?:string
 query(sql:string,parameters:(SqlValue|Buffer)[],limit:number,prepared?:boolean):Promise<MysqlAdvancedQuery>
 /** The physical connection for one isolated invocation; never the explorer connection. */
 core:CoreConnection
 invalidate():void
}
export type MysqlAdvancedResult=OperationResult&{mysqlEvents?:MysqlEventPage;mysqlEvent?:MysqlEventSnapshot;mysqlRoutines?:MysqlRoutinePage;mysqlRoutine?:MysqlRoutineSnapshot;mysqlRoutineResult?:MysqlRoutineCallResult}
type NativeRow=Record<string,unknown>
function value(row:NativeRow|undefined,key:string){const entry=Object.entries(row||{}).find(([name])=>name.toLowerCase()===key.toLowerCase());return entry?.[1]}
function text(row:NativeRow|undefined,key:string){const v=value(row,key);return v===null||v===undefined?'':String(v)}
function offset(v:unknown){if(v===undefined)return 0;if(typeof v!=='number'||!Number.isSafeInteger(v)||v<0||v>1_000_000)throw mysqlAdvancedError();return v}
function rowLimit(v:unknown){if(v===undefined)return 100;if(typeof v!=='number'||!Number.isSafeInteger(v)||v<1||v>MAX_ROWS)throw mysqlAdvancedError();return v}
async function rows(io:MysqlAdvancedBackend,sql:string,parameters:SqlValue[]=[],limit=501,prepared=true){
 const r=await io.query(sql,parameters,limit,prepared)
 if(r.truncated)throw mysqlAdvancedError('对象元数据超过完整读取上限')
 return r.values.map(items=>Object.fromEntries(r.columns.map((column,i)=>[column,items[i]])))
}
async function command(io:MysqlAdvancedBackend,sql:string,parameters:SqlValue[]=[],prepared=false){await io.query(sql,parameters,1,prepared)}
function digest(value:unknown){const serialized=JSON.stringify(value);if(Buffer.byteLength(serialized)>MAX_BYTES)throw mysqlAdvancedError('对象元数据超过完整读取上限');return createHash('sha256').update(serialized).digest('hex')}
function eventIdentity(s:Omit<MysqlEventSnapshot,'revision'>|MysqlEventSnapshot){
 return {engine:s.engine,database:s.database,name:s.name,definition:s.definition,status:s.status,definer:s.definer,context:s.context,draft:s.draft,manageable:s.manageable,editable:s.editable}
}
function routineIdentity(s:Omit<MysqlRoutineSnapshot,'revision'>|MysqlRoutineSnapshot){return {engine:s.engine,database:s.database,name:s.name,definition:s.definition,parameters:s.parameters,definer:s.definer,security:s.security,dataAccess:s.dataAccess,context:s.context}}
function verifyEvent(actual:MysqlEventSnapshot,baseline:unknown){
 const supplied=baseline as MysqlEventSnapshot|undefined
 if(!supplied||supplied.revision!==actual.revision||JSON.stringify(eventIdentity(actual))!==JSON.stringify(eventIdentity(supplied)))throw mysqlAdvancedError('事件受保护或已变化，请重新加载')
}
function verifyRoutine(actual:MysqlRoutineSnapshot,baseline:unknown){
 const supplied=baseline as MysqlRoutineSnapshot|undefined
 if(!supplied||supplied.revision!==actual.revision||JSON.stringify(routineIdentity(actual))!==JSON.stringify(routineIdentity(supplied)))throw mysqlAdvancedError('存储过程已变化，请重新加载')
}
function nativeDefiner(definition:string){
 // SHOW CREATE emits quoted user and host separately. Never split the combined
 // information_schema DEFINER value at @: both parts can contain that character.
 const quoted='(?:`(?:[^`]|``)*`|\'(?:[^\']|\'\')*\')'
 const match=new RegExp('^CREATE\\s+DEFINER\\s*=\\s*('+quoted+')\\s*@\\s*('+quoted+')\\s+EVENT\\b','i').exec(definition)
 if(!match)throw mysqlAdvancedError('无法保留事件定义者或创建上下文')
 const unquote=(v:string)=>{const q=v[0]!;return v.slice(1,-1).replaceAll(q+q,q)}
 const account={user:unquote(match[1]!),host:unquote(match[2]!)}
 designLiteral(account.user,128);designLiteral(account.host,255)
 return account
}
function eventSummary(row:NativeRow):MysqlEventSummary{return {name:text(row,'EVENT_NAME'),status:text(row,'STATUS'),eventType:text(row,'EVENT_TYPE'),timeZone:text(row,'TIME_ZONE'),definer:text(row,'DEFINER'),lastExecuted:text(row,'LAST_EXECUTED')}}
function nativeIntervalValue(row:NativeRow){
 const interval=text(row,'INTERVAL_VALUE'),unit=text(row,'INTERVAL_FIELD')
 // INFORMATION_SCHEMA may return compound values as an SQL literal, including
 // its outer quotes (for example "'1 2:3:4'"). Strip only that exact numeric
 // wrapper; the regular strict interval grammar still validates every part.
 return unit.includes('_')&&/^'[0-9 :\-]+'$/.test(interval)?interval.slice(1,-1):interval
}
async function eventList(database:string,at:number,io:MysqlAdvancedBackend):Promise<MysqlAdvancedResult>{
 const items=await rows(io,'SELECT EVENT_NAME,STATUS,EVENT_TYPE,TIME_ZONE,DEFINER,LAST_EXECUTED FROM information_schema.EVENTS WHERE EVENT_SCHEMA=? ORDER BY EVENT_NAME LIMIT 201 OFFSET '+at,[database],201)
 const status=await rows(io,'SELECT @@GLOBAL.event_scheduler AS scheduler,@@SESSION.time_zone AS timeZone,NOW() AS serverTime',[],1,false)
 const nextOffset=items.length>200?at+200:undefined
 return {...emptyResult(''),mysqlEvents:{items:items.slice(0,200).map(eventSummary),scheduler:text(status[0],'scheduler')||'UNKNOWN',timeZone:text(status[0],'timeZone'),serverTime:text(status[0],'serverTime'),nextOffset},nextOffset}
}
async function eventLoad(engine:MysqlAdvancedEngine,database:string,name:string,io:MysqlAdvancedBackend):Promise<MysqlEventSnapshot>{
 const target=mysqlAdvancedTarget(engine,database,name)
 const meta=(await rows(io,'SELECT EVENT_NAME,DEFINER,TIME_ZONE,EVENT_TYPE,EXECUTE_AT,INTERVAL_VALUE,INTERVAL_FIELD,STARTS,ENDS,STATUS,ON_COMPLETION,EVENT_COMMENT,EVENT_DEFINITION,SQL_MODE,CHARACTER_SET_CLIENT,COLLATION_CONNECTION,DATABASE_COLLATION,LAST_EXECUTED FROM information_schema.EVENTS WHERE BINARY EVENT_SCHEMA=BINARY ? AND BINARY EVENT_NAME=BINARY ? LIMIT 1',[database,name],1))[0]
 if(!meta)throw mysqlAdvancedError('事件不存在或不可见')
 const native=(await rows(io,'SHOW CREATE EVENT '+target,[],1,false))[0],definition=text(native,'Create Event')
 if(!definition)throw mysqlAdvancedError('无法完整读取事件原始定义')
 const context={timeZone:text(meta,'TIME_ZONE'),sqlMode:text(meta,'SQL_MODE'),charset:text(meta,'CHARACTER_SET_CLIENT'),collation:text(meta,'COLLATION_CONNECTION'),databaseCollation:text(meta,'DATABASE_COLLATION')}
 const snapshot:Omit<MysqlEventSnapshot,'revision'>={engine,database,name,definition,status:text(meta,'STATUS'),definer:{user:'',host:''},context,manageable:false,editable:false,lastExecuted:text(meta,'LAST_EXECUTED')}
 try{
  mysqlAdvancedScope(engine,database,true)
  snapshot.definer=nativeDefiner(definition)
  const combinedDefiner=text(meta,'DEFINER')
  if(combinedDefiner!==snapshot.definer.user+'@'+snapshot.definer.host)throw mysqlAdvancedError('无法保留事件定义者或创建上下文')
  // MariaDB stores a flattened definer and SHOW CREATE may split at the first
  // @, even when that character belongs to the user name. The native sources
  // then cannot establish the original user/host boundary. Never guess an
  // account or rewrite the event to the account suggested by that split.
  if((engine==='mariadb'||io.serverVersion?.toLowerCase().includes('mariadb'))&&combinedDefiner.split('@').length!==2)throw mysqlAdvancedError('MariaDB 定义者包含多个 @，原生账户边界不明确，仅支持查看')
  if(!['ENABLED','DISABLED'].includes(snapshot.status))throw mysqlAdvancedError('复制侧事件仅支持查看，请使用原生工具管理')
  if(!context.timeZone||!context.charset||!context.collation||!context.databaseCollation)throw mysqlAdvancedError('无法保留事件定义者或创建上下文')
  snapshot.manageable=true
  const schedule: MysqlEventDraft['schedule']=text(meta,'EVENT_TYPE')==='ONE TIME'?{kind:'once',at:text(meta,'EXECUTE_AT')}:{kind:'recurring',value:nativeIntervalValue(meta),unit:text(meta,'INTERVAL_FIELD') as Extract<MysqlEventDraft['schedule'],{kind:'recurring'}>['unit'],starts:text(meta,'STARTS'),ends:text(meta,'ENDS')}
  const completion=text(meta,'ON_COMPLETION');if(!['PRESERVE','NOT PRESERVE'].includes(completion))throw mysqlAdvancedError('无法保留事件定义者或创建上下文')
  snapshot.draft={name,schedule,completion:completion as MysqlEventDraft['completion'],comment:text(meta,'EVENT_COMMENT'),body:programBody(engine,'procedure',text(meta,'EVENT_DEFINITION'))}
  mysqlEventScheduleSql(schedule);designLiteral(snapshot.draft.comment,2048)
  snapshot.editable=true
 }catch(error){snapshot.reason=databaseError(error).message;snapshot.draft=undefined}
 return {...snapshot,revision:digest(eventIdentity(snapshot))}
}
async function eventContext(io:MysqlAdvancedBackend,database:string,baseline?:MysqlEventSnapshot,timeZone?:string){
 if(!baseline){
  const zone=mysqlEventTimeZone(timeZone)
  // SessionManager supplies a disposable connection for event writes, so a
  // previously NULL default database never needs to be restored in the explorer.
  return {apply:async()=>{await command(io,'USE '+designIdentifier('mysql',database));if(zone)await command(io,'SET SESSION time_zone = ?',[zone],true)},restore:async()=>{}}
 }
 const current=(await rows(io,'SELECT @@SESSION.sql_mode AS sqlMode,@@SESSION.time_zone AS timeZone,@@SESSION.character_set_client AS charset,@@SESSION.collation_connection AS collation,DATABASE() AS currentDatabase',[],1,false))[0]
 if(!current||text(current,'charset')!==baseline.context.charset)throw mysqlAdvancedError('连接字符集与事件原始上下文不同，无法安全修改')
 const db=(await rows(io,'SELECT DEFAULT_COLLATION_NAME FROM information_schema.SCHEMATA WHERE BINARY SCHEMA_NAME=BINARY ? LIMIT 1',[database],1))[0]
 if(text(db,'DEFAULT_COLLATION_NAME')!==baseline.context.databaseCollation)throw mysqlAdvancedError('数据库排序规则已变化，无法保留事件上下文')
 const set=async(sqlMode:string,timeZone:string,collation:string)=>{
  await command(io,'SET SESSION sql_mode = ?',[sqlMode],true)
  await command(io,'SET SESSION time_zone = ?',[timeZone],true)
  await command(io,'SET SESSION collation_connection = ?',[collation],true)
 }
 return {apply:async()=>{await command(io,'USE '+designIdentifier('mysql',database));await set(baseline.context.sqlMode,baseline.context.timeZone,baseline.context.collation)},restore:async()=>{
  try{await set(text(current,'sqlMode'),text(current,'timeZone'),text(current,'collation'));const previous=text(current,'currentDatabase');if(previous)await command(io,'USE '+designIdentifier('mysql',previous))}
  catch{io.invalidate();throw Error('SESSION_CLOSED: 无法恢复事件操作的连接上下文，请重新连接')}
 }}
}
async function routineList(database:string,at:number,io:MysqlAdvancedBackend):Promise<MysqlAdvancedResult>{
 const data=await rows(io,"SELECT ROUTINE_NAME,DEFINER,SECURITY_TYPE,SQL_DATA_ACCESS,ROUTINE_COMMENT FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA=? AND ROUTINE_TYPE='PROCEDURE' ORDER BY ROUTINE_NAME LIMIT 201 OFFSET "+at,[database],201)
 const nextOffset=data.length>200?at+200:undefined
 return {...emptyResult(''),mysqlRoutines:{items:data.slice(0,200).map(r=>({name:text(r,'ROUTINE_NAME'),definer:text(r,'DEFINER'),security:text(r,'SECURITY_TYPE'),dataAccess:text(r,'SQL_DATA_ACCESS'),comment:text(r,'ROUTINE_COMMENT')})),nextOffset},nextOffset}
}
async function routineLoad(engine:MysqlAdvancedEngine,database:string,name:string,io:MysqlAdvancedBackend):Promise<MysqlRoutineSnapshot>{
 const target=mysqlAdvancedTarget(engine,database,name),meta=(await rows(io,"SELECT ROUTINE_NAME,DEFINER,SECURITY_TYPE,SQL_DATA_ACCESS FROM information_schema.ROUTINES WHERE BINARY ROUTINE_SCHEMA=BINARY ? AND BINARY ROUTINE_NAME=BINARY ? AND ROUTINE_TYPE='PROCEDURE' LIMIT 1",[database,name],1))[0]
 if(!meta)throw mysqlAdvancedError('存储过程不存在或不可见')
 const native=(await rows(io,'SHOW CREATE PROCEDURE '+target,[],1,false))[0],definition=text(native,'Create Procedure')
 if(!definition)throw mysqlAdvancedError('需要读取存储过程完整定义后才能执行')
 const data=await rows(io,"SELECT ORDINAL_POSITION,PARAMETER_MODE,PARAMETER_NAME,DTD_IDENTIFIER,DATA_TYPE FROM information_schema.PARAMETERS WHERE BINARY SPECIFIC_SCHEMA=BINARY ? AND BINARY SPECIFIC_NAME=BINARY ? AND ROUTINE_TYPE='PROCEDURE' ORDER BY ORDINAL_POSITION LIMIT 257",[database,name],257)
 if(data.length>256)throw mysqlAdvancedError('存储过程参数超过支持上限')
 const parameters:MysqlRoutineParameter[]=data.map((r,i)=>{
  const ordinal=Number(value(r,'ORDINAL_POSITION')),mode=text(r,'PARAMETER_MODE'),parameterName=text(r,'PARAMETER_NAME'),type=text(r,'DTD_IDENTIFIER'),dataType=text(r,'DATA_TYPE')
  if(ordinal!==i+1||!['IN','OUT','INOUT'].includes(mode)||!parameterName||!type||type.length>4096||!dataType)throw mysqlAdvancedError('无法完整读取存储过程参数')
  return {ordinal,name:parameterName,mode:mode as MysqlRoutineParameter['mode'],type,dataType}
 })
 const result:Omit<MysqlRoutineSnapshot,'revision'>={engine,database,name,definition,parameters,definer:text(meta,'DEFINER'),security:text(meta,'SECURITY_TYPE'),dataAccess:text(meta,'SQL_DATA_ACCESS'),context:{sqlMode:text(native,'sql_mode'),charset:text(native,'character_set_client'),collation:text(native,'collation_connection'),databaseCollation:text(native,'Database Collation')}}
 return {...result,revision:digest(routineIdentity(result))}
}
function bindArgument(argument:MysqlRoutineArgument):SqlValue|Buffer{
 if(argument.kind==='null')return null
 if(argument.kind==='boolean')return argument.value==='true'
 if(argument.kind==='base64')return Buffer.from(argument.value!,'base64')
 // Numeric inputs remain strings so BIGINT and DECIMAL never pass through Number.
 return argument.value!
}
function scalar(value:unknown):SqlValue{
 if(value===null||value===undefined)return null
 if(typeof value==='bigint')return value.toString()
 if(value instanceof Date)return value.toISOString()
 if(typeof value==='string'||typeof value==='boolean')return value
 if(typeof value==='number'){if(!Number.isFinite(value)||Number.isInteger(value)&&!Number.isSafeInteger(value))return String(value);return value}
 return JSON.stringify(value)
}
function uncertain(error:unknown){
 const safe=databaseError(error),prefix=/^(CANCELLED|TIMEOUT|SESSION_CLOSED):/.exec(safe.message)?.[1]
 return Error((prefix||'ROUTINE_UNCERTAIN')+': 存储过程执行未正常完成，已提交的修改可能已生效；请核对后再执行')
}
/** Drain ordinary bounded rows after display truncation so truncating a preview
 * does not intentionally interrupt writes later in the procedure. The enclosing
 * operation timeout still bounds the drain; an oversized single row aborts. */
function collectRoutine(io:MysqlAdvancedBackend,sql:string,parameters:(SqlValue|Buffer)[],signal:AbortSignal|undefined,limit:number):Promise<Omit<MysqlRoutineCallResult,'outputs'>>{
 checkAborted(signal)
 return new Promise((resolve,reject)=>{
  const sets:OperationResult[]=[],byIndex=new Map<number,OperationResult>()
  let bytes=0,totalRows=0,truncated=false,affectedRows='0',warningCount=0,inTransaction=false,settled=false
  const finish=(error?:unknown)=>{if(settled)return;settled=true;signal?.removeEventListener('abort',abort);if(error)reject(error);else resolve({sets,affectedRows,warningCount,truncated,completion:'completed',transactionRolledBack:inTransaction})}
  const abort=()=>{io.invalidate();finish(signal?.reason instanceof Error?signal.reason:Error('CANCELLED: 操作已取消'))}
  signal?.addEventListener('abort',abort,{once:true})
  const query=io.core.execute({sql,rowsAsArray:true,timeout:TIMEOUT_MS},parameters)
  query.on('fields',(fields:FieldPacket[]|undefined,index:number=0)=>{
   if(settled||!fields)return
   if(fields.length>500){io.invalidate();finish(mysqlAdvancedError('存储过程结果单行超过读取上限'));return}
   if(sets.length>=20){truncated=true;return}
   const names=new Set<string>(),columns=fields.map(f=>{let name=f.name,count=1;while(names.has(name))name=f.name+'#'+(++count);names.add(name);return name})
   const set:OperationResult={columns,rows:[],rawRows:[],nullCells:[],binaryCells:[],columnTypes:fields.map(mysqlFieldType),truncated:false}
   sets.push(set);byIndex.set(index,set)
  })
  query.on('result',(row:unknown,index:number=0)=>{
   if(settled)return
   if(!Array.isArray(row)){
    const header=row as ResultSetHeader
    if(header&&typeof header==='object'){
     if(header.affectedRows!==undefined)affectedRows=String(header.affectedRows)
     warningCount=Number(header.warningStatus)||0;inTransaction=!!(Number(header.serverStatus)&1)
    }
    return
   }
   const set=byIndex.get(index),size=Buffer.byteLength(JSON.stringify(row,(_k,v:unknown)=>typeof v==='bigint'?v.toString():v))
   if(size>MAX_VALUE_BYTES||row.length>500){io.invalidate();finish(mysqlAdvancedError('存储过程结果单行超过读取上限'));return}
   if(!set||set.rows.length>=limit||totalRows>=MAX_ROWS||bytes+size>MAX_BYTES){truncated=true;if(set)set.truncated=true;return}
   bytes+=size;totalRows++
   set.rows.push(Object.fromEntries(set.columns.map((column,i)=>[column,displayCell(row[i])])))
   set.nullCells!.push(row.flatMap((cell,i)=>cell===null||cell===undefined?[i]:[]))
   const binary:Record<string,string>={},raw:SqlRow={}
   for(let i=0;i<set.columns.length;i++){const key=set.columns[i]!,cell=row[i];if(Buffer.isBuffer(cell)){binary[key]=cell.toString('base64');raw[key]='base64:'+binary[key]}else raw[key]=scalar(cell)}
   set.rawRows!.push(raw);set.binaryCells!.push(binary)
  })
  query.on('error',(error:Error&{fatal?:boolean})=>{if(error.fatal)io.invalidate();finish(error)})
  query.on('end',()=>finish())
 })
}
async function routineCall(engine:MysqlAdvancedEngine,op:Extract<MysqlAdvancedOperation,{action:'mysql.routineCall'}>,context:OperationContext,io:MysqlAdvancedBackend):Promise<MysqlAdvancedResult>{
 const actual=await routineLoad(engine,op.database,op.entity,io);verifyRoutine(actual,op.baseline)
 const args=validateMysqlRoutineArguments(actual,op.arguments),limit=rowLimit(op.limit),id=randomBytes(16).toString('hex'),variables=new Map<number,string>(),inputs:(SqlValue|Buffer)[]=[]
 const references=actual.parameters.map((parameter,i)=>{
  if(parameter.mode==='IN'){inputs.push(bindArgument(args[i]!));return '?'}
  const variable='@__exdb_b11_'+id+'_'+parameter.ordinal;variables.set(i,variable);return variable
 })
 let called=false,completed=false
 try{
  for(const [i,variable] of variables){checkAborted(context.signal);await io.query('SET '+variable+' = ?',[actual.parameters[i]!.mode==='OUT'?null:bindArgument(args[i]!)],1,true)}
  await command(io,'USE '+designIdentifier(engine,op.database))
  // Initializing up to 256 parameters can take time over a remote route. Check
  // again immediately before CALL; native metadata locks apply only to CALL,
  // so this detects intervening edits without promising atomic compare-and-swap.
  verifyRoutine(await routineLoad(engine,op.database,op.entity,io),op.baseline)
  checkAborted(context.signal);called=true
  const result=await collectRoutine(io,'CALL '+mysqlAdvancedTarget(engine,op.database,op.entity)+'('+references.join(', ')+')',inputs,context.signal,limit)
  const outputs:MysqlRoutineOutput[]=[]
  if(variables.size){
   const entries=[...variables.entries()],output=(await rows(io,'SELECT '+entries.map(([i,v])=>v+' AS '+designIdentifier(engine,'out_'+actual.parameters[i]!.ordinal)).join(', '),[],1,false))[0]
   if(!output)throw mysqlAdvancedError('无法读取存储过程输出参数')
   for(const [i] of entries){
    const parameter=actual.parameters[i]!,v=value(output,'out_'+parameter.ordinal),native=scalar(v)
    outputs.push({name:parameter.name,mode:parameter.mode as 'OUT'|'INOUT',type:parameter.type,value:Buffer.isBuffer(v)?v.toString('base64'):native===null?null:String(native),...(Buffer.isBuffer(v)?{encoding:'base64' as const}:{})})
   }
  }
  completed=true
  return {...emptyResult('存储过程已执行'),mysqlRoutineResult:{...result,outputs},truncated:result.truncated}
 }catch(error){if(called)throw uncertain(error);throw error}
 finally{
  if(variables.size&&!context.signal?.aborted){
   try{await command(io,'SET '+[...variables.values()].map(v=>v+' = NULL').join(', '))}
   catch(error){io.invalidate();if(completed)throw uncertain(error)}
  }
 }
}
export async function executeMysqlAdvanced(engine:MysqlAdvancedEngine,op:MysqlAdvancedOperation,context:OperationContext,io:MysqlAdvancedBackend):Promise<MysqlAdvancedResult>{
 checkAborted(context.signal);mysqlAdvancedScope(engine,op.database,mysqlAdvancedWrites(op))
 if(op.action==='mysql.eventList')return eventList(op.database,offset(op.offset),io)
 if(op.action==='mysql.eventLoad')return {...emptyResult(''),mysqlEvent:await eventLoad(engine,op.database,op.entity,io)}
 if(op.action==='mysql.routineList')return routineList(op.database,offset(op.offset),io)
 if(op.action==='mysql.routineLoad')return {...emptyResult(''),mysqlRoutine:await routineLoad(engine,op.database,op.entity,io)}
 requireWrite(context);if(io.transactionActive)throw Error('TRANSACTION_ACTIVE: 当前已有未完成事务')
 if(op.action==='mysql.routineCall')return routineCall(engine,op,context,io)
 const entity=op.action==='mysql.eventSave'?op.draft?.name:op.entity
 mysqlAdvancedTarget(engine,op.database,entity)
 const actual=op.baseline?await eventLoad(engine,op.database,entity,io):undefined
 if(actual)verifyEvent(actual,op.baseline)
 let sql:string
 if(op.action==='mysql.eventSave')sql=mysqlEventSaveSql(engine,op.database,op.draft,actual)
 else if(op.action==='mysql.eventStatus'&&actual)sql=mysqlEventStatusSql(engine,op.database,entity,op.enabled,actual)
 else if(op.action==='mysql.eventDrop'&&actual)sql=mysqlEventDropSql(engine,op.database,entity,actual,op.typedName)
 else throw mysqlAdvancedError()
 const creation=op.action==='mysql.eventDrop'?{apply:async()=>{},restore:async()=>{}}:await eventContext(io,op.database,actual,op.action==='mysql.eventSave'?op.timeZone:undefined)
 try{
  await creation.apply();checkAborted(context.signal)
  // DDL is one native statement. There is no DROP/recreate interval and no
  // automatic retry; the server's metadata lock and EVENT privileges apply.
  await command(io,sql)
  return emptyResult(op.action==='mysql.eventDrop'?'事件已删除':op.action==='mysql.eventStatus'?'事件状态已更新':'事件已保存')
 }finally{await creation.restore()}
}
