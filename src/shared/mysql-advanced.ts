import type {OperationResult} from './types'
import {protectedDatabase} from './database-admin'
import {designIdentifier,designLiteral} from './table-designer'
import {programBody} from './program-design'

export type MysqlAdvancedEngine='mysql'|'mariadb'
export const mysqlEventIntervals=['SECOND','MINUTE','HOUR','DAY','WEEK','MONTH','QUARTER','YEAR','YEAR_MONTH','DAY_HOUR','DAY_MINUTE','DAY_SECOND','HOUR_MINUTE','HOUR_SECOND','MINUTE_SECOND'] as const
export type MysqlEventInterval=typeof mysqlEventIntervals[number]
export type MysqlEventSchedule={kind:'once';at:string}|{kind:'recurring';value:string;unit:MysqlEventInterval;starts:string;ends:string}
export interface MysqlEventDraft{name:string;schedule:MysqlEventSchedule;completion:'PRESERVE'|'NOT PRESERVE';comment:string;body:string}
export interface MysqlEventSummary{name:string;status:string;eventType:string;timeZone:string;definer:string;lastExecuted:string}
export interface MysqlEventPage{items:MysqlEventSummary[];scheduler:string;timeZone:string;serverTime:string;nextOffset?:number}
export interface MysqlEventSnapshot{
 engine:MysqlAdvancedEngine;database:string;name:string;definition:string;status:string;
 definer:{user:string;host:string};context:{timeZone:string;sqlMode:string;charset:string;collation:string;databaseCollation:string};
 draft?:MysqlEventDraft;manageable:boolean;editable:boolean;reason?:string;revision:string;lastExecuted:string
}
export interface MysqlRoutineParameter{ordinal:number;name:string;mode:'IN'|'OUT'|'INOUT';type:string;dataType:string}
export interface MysqlRoutineSummary{name:string;definer:string;security:string;dataAccess:string;comment:string}
export interface MysqlRoutinePage{items:MysqlRoutineSummary[];nextOffset?:number}
export interface MysqlRoutineSnapshot{
 engine:MysqlAdvancedEngine;database:string;name:string;definition:string;parameters:MysqlRoutineParameter[];
 definer:string;security:string;dataAccess:string;context:Record<string,string>;revision:string
}
export type MysqlRoutineArgumentKind='null'|'text'|'integer'|'decimal'|'boolean'|'json'|'base64'
export interface MysqlRoutineArgument{kind:MysqlRoutineArgumentKind;value?:string}
export interface MysqlRoutineOutput{name:string;mode:'OUT'|'INOUT';type:string;value:string|null;encoding?:'base64';truncated?:boolean}
export interface MysqlRoutineCallResult{
 sets:OperationResult[];outputs:MysqlRoutineOutput[];affectedRows:string;warningCount:number;
 truncated:boolean;completion:'completed';transactionRolledBack:boolean
}
export type MysqlAdvancedOperation=
 |{action:'mysql.eventList';database:string;offset?:number}
 |{action:'mysql.eventLoad';database:string;entity:string}
 |{action:'mysql.eventSave';database:string;draft:MysqlEventDraft;baseline?:MysqlEventSnapshot;timeZone?:string;confirmed?:boolean}
 |{action:'mysql.eventStatus';database:string;entity:string;enabled:boolean;baseline:MysqlEventSnapshot;confirmed?:boolean}
 |{action:'mysql.eventDrop';database:string;entity:string;baseline:MysqlEventSnapshot;typedName:string;confirmed?:boolean}
 |{action:'mysql.routineList';database:string;offset?:number}
 |{action:'mysql.routineLoad';database:string;entity:string}
 |{action:'mysql.routineCall';database:string;entity:string;baseline:MysqlRoutineSnapshot;arguments:MysqlRoutineArgument[];limit?:number;confirmed?:boolean}
export const mysqlAdvancedActions=['mysql.eventList','mysql.eventLoad','mysql.eventSave','mysql.eventStatus','mysql.eventDrop','mysql.routineList','mysql.routineLoad','mysql.routineCall'] as const
export function mysqlAdvancedWrites(op:{action:string}){return ['mysql.eventSave','mysql.eventStatus','mysql.eventDrop','mysql.routineCall'].includes(op.action)}
export function mysqlAdvancedError(message='事件或存储过程参数无效'){return Error('MYSQL_ADVANCED: '+message)}
export function mysqlAdvancedScope(engine:MysqlAdvancedEngine,database:string,write=false){
 if(engine!=='mysql'&&engine!=='mariadb')throw mysqlAdvancedError()
 designIdentifier(engine,database)
 if(write&&protectedDatabase(engine,database))throw mysqlAdvancedError('不允许修改或调用系统数据库中的对象')
}
export function mysqlAdvancedTarget(engine:MysqlAdvancedEngine,database:string,name:string){mysqlAdvancedScope(engine,database);return designIdentifier(engine,database)+'.'+designIdentifier(engine,name)}
export function newMysqlEventDraft():MysqlEventDraft{return {name:'',schedule:{kind:'recurring',value:'1',unit:'DAY',starts:'',ends:''},completion:'PRESERVE',comment:'',body:'BEGIN\n  SELECT 1;\nEND'}}
function timestamp(value:unknown){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value))throw mysqlAdvancedError('事件时间必须为 YYYY-MM-DD HH:mm:ss')
 const [year,month,day,hour,minute,second]=value.split(/[- :]/).map(Number) as [number,number,number,number,number,number]
 if(year<1970||year>9999||month<1||month>12||day<1||day>new Date(Date.UTC(year,month,0)).getUTCDate()||hour>23||minute>59||second>59)throw mysqlAdvancedError('事件时间无效')
 return value
}
export function mysqlEventInterval(value:unknown,unit:unknown){
 if(typeof value!=='string'||value.length>80||!mysqlEventIntervals.includes(unit as MysqlEventInterval))throw mysqlAdvancedError('事件重复间隔无效')
 const simple=!String(unit).includes('_')
 if(simple){if(!/^[1-9]\d{0,8}$/.test(value))throw mysqlAdvancedError('事件重复间隔无效');return value+' '+unit}
 const grammar:Partial<Record<MysqlEventInterval,RegExp>>={YEAR_MONTH:/^(\d{1,8})-(\d{1,2})$/,DAY_HOUR:/^(\d{1,8}) (\d{1,2})$/,DAY_MINUTE:/^(\d{1,8}) (\d{1,2}):(\d{1,2})$/,DAY_SECOND:/^(\d{1,8}) (\d{1,2}):(\d{1,2}):(\d{1,2})$/,HOUR_MINUTE:/^(\d{1,8}):(\d{1,2})$/,HOUR_SECOND:/^(\d{1,8}):(\d{1,2}):(\d{1,2})$/,MINUTE_SECOND:/^(\d{1,8}):(\d{1,2})$/}
 const match=grammar[unit as MysqlEventInterval]?.exec(value)
 if(!match)throw mysqlAdvancedError('事件重复间隔无效')
 const parts=match.slice(1).map(Number),max=unit==='YEAR_MONTH'?[Infinity,11]:String(unit).startsWith('DAY_')?[Infinity,23,59,59]:[Infinity,59,59]
 if(!parts.some(v=>v>0)||parts.some((v,i)=>v>(max[i]??59)))throw mysqlAdvancedError('事件重复间隔无效')
 return designLiteral(value,80)+' '+unit
}
export function mysqlEventScheduleSql(schedule:MysqlEventSchedule){
 if(!schedule||typeof schedule!=='object')throw mysqlAdvancedError('事件计划无效')
 if(schedule.kind==='once')return 'AT '+designLiteral(timestamp(schedule.at),19)
 if(schedule.kind!=='recurring'||typeof schedule.starts!=='string'||typeof schedule.ends!=='string')throw mysqlAdvancedError('事件计划无效')
 const starts=schedule.starts?timestamp(schedule.starts):'',ends=schedule.ends?timestamp(schedule.ends):''
 if(starts&&ends&&ends<=starts)throw mysqlAdvancedError('事件结束时间必须晚于开始时间')
 return 'EVERY '+mysqlEventInterval(schedule.value,schedule.unit)+(starts?' STARTS '+designLiteral(starts,19):'')+(ends?' ENDS '+designLiteral(ends,19):'')
}
export function mysqlEventTimeZone(value:unknown){
 if(value===undefined)return undefined
 if(typeof value!=='string'||value.length>64||!value||!/^[A-Za-z0-9_+:/.-]+$/.test(value))throw mysqlAdvancedError('事件时区无效')
 return value
}
function eventDefiner(snapshot:MysqlEventSnapshot){return designLiteral(snapshot.definer.user,128)+'@'+designLiteral(snapshot.definer.host,255)}
function eventBaseline(engine:MysqlAdvancedEngine,database:string,name:string,baseline:MysqlEventSnapshot){
 if(!baseline||baseline.engine!==engine||baseline.database!==database||baseline.name!==name||!baseline.manageable||!['ENABLED','DISABLED'].includes(baseline.status))throw mysqlAdvancedError('事件受保护或已变化，请重新加载')
}
export function mysqlEventSaveSql(engine:MysqlAdvancedEngine,database:string,draft:MysqlEventDraft,baseline?:MysqlEventSnapshot){
 mysqlAdvancedScope(engine,database,true)
 if(!draft||typeof draft!=='object'||!['PRESERVE','NOT PRESERVE'].includes(draft.completion))throw mysqlAdvancedError()
 const target=mysqlAdvancedTarget(engine,database,draft.name),body=programBody(engine,'procedure',draft.body),schedule=mysqlEventScheduleSql(draft.schedule),comment=designLiteral(draft.comment,2048)
 if(baseline){eventBaseline(engine,database,draft.name,baseline);if(!baseline.editable)throw mysqlAdvancedError('当前事件定义无法无损编辑，请使用原始 DDL')}
 // A separate reviewed enable action is always required for a new event.
 return (baseline?'ALTER DEFINER = '+eventDefiner(baseline):'CREATE')+' EVENT '+target+'\nON SCHEDULE '+schedule+'\nON COMPLETION '+draft.completion+'\n'+(baseline?.status==='ENABLED'?'ENABLE':'DISABLE')+'\nCOMMENT '+comment+'\nDO\n'+body
}
export function mysqlEventStatusSql(engine:MysqlAdvancedEngine,database:string,name:string,enabled:boolean,baseline:MysqlEventSnapshot){
 mysqlAdvancedScope(engine,database,true);eventBaseline(engine,database,name,baseline)
 if(typeof enabled!=='boolean')throw mysqlAdvancedError()
 return 'ALTER DEFINER = '+eventDefiner(baseline)+' EVENT '+mysqlAdvancedTarget(engine,database,name)+' '+(enabled?'ENABLE':'DISABLE')
}
export function mysqlEventDropSql(engine:MysqlAdvancedEngine,database:string,name:string,baseline:MysqlEventSnapshot,typedName:string){
 mysqlAdvancedScope(engine,database,true);eventBaseline(engine,database,name,baseline)
 if(typedName!==name)throw mysqlAdvancedError('请输入完整事件名称确认删除')
 return 'DROP EVENT '+mysqlAdvancedTarget(engine,database,name)
}
export function defaultMysqlRoutineArgument(parameter:MysqlRoutineParameter):MysqlRoutineArgument{
 if(parameter.mode==='OUT')return {kind:'null'}
 const type=parameter.dataType.toLowerCase()
 if(/^(tinyint|smallint|mediumint|int|integer|bigint|year)$/.test(type))return {kind:'integer',value:'0'}
 if(/^(decimal|numeric|float|double|real)$/.test(type))return {kind:'decimal',value:'0'}
 if(/binary|blob|bit|geometry|point|linestring|polygon/.test(type))return {kind:'base64',value:''}
 if(type==='json')return {kind:'json',value:'null'}
 return {kind:'text',value:''}
}
export function validateMysqlRoutineArguments(snapshot:MysqlRoutineSnapshot,args:MysqlRoutineArgument[]){
 if(!snapshot||!Array.isArray(snapshot.parameters)||snapshot.parameters.length>256||!Array.isArray(args)||args.length!==snapshot.parameters.length)throw mysqlAdvancedError('存储过程参数数量不匹配，请重新加载')
 let size=0
 return args.map((argument,i)=>{
  if(!argument||typeof argument!=='object'||!['null','text','integer','decimal','boolean','json','base64'].includes(argument.kind)||snapshot.parameters[i]?.mode==='OUT'&&argument.kind!=='null')throw mysqlAdvancedError('存储过程参数值无效')
  if(argument.kind==='null')return {kind:'null'} as MysqlRoutineArgument
  const value=argument.value
  if(typeof value!=='string'||new TextEncoder().encode(value).byteLength>512*1024)throw mysqlAdvancedError('存储过程参数值过大')
  size+=new TextEncoder().encode(value).byteLength
  if(size>2*1024*1024)throw mysqlAdvancedError('存储过程参数值过大')
  if(argument.kind==='integer'&&(!/^[+-]?\d+$/.test(value)||value.length>128)||argument.kind==='decimal'&&(!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value)||value.length>256)||argument.kind==='boolean'&&!['true','false'].includes(value))throw mysqlAdvancedError('存储过程参数值无效')
  if(argument.kind==='base64'&&(!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)||value.length%4))throw mysqlAdvancedError('存储过程参数值无效')
  if(argument.kind==='json'){try{JSON.parse(value)}catch{throw mysqlAdvancedError('存储过程 JSON 参数无效')}}
  return {kind:argument.kind,value}
 })
}
export function mysqlRoutinePreview(engine:MysqlAdvancedEngine,op:Extract<MysqlAdvancedOperation,{action:'mysql.routineCall'}>){
 mysqlAdvancedScope(engine,op.database,true)
 if(op.baseline?.engine!==engine||op.baseline.database!==op.database||op.baseline.name!==op.entity)throw mysqlAdvancedError('存储过程已变化，请重新加载')
 const args=validateMysqlRoutineArguments(op.baseline,op.arguments)
 return 'CALL '+mysqlAdvancedTarget(engine,op.database,op.entity)+' ('+op.baseline.parameters.map(p=>p.mode==='IN'?'?':'@output_'+p.ordinal).join(', ')+');\n\n'+op.baseline.parameters.map((p,i)=>p.name+' ['+p.mode+' '+p.type+'] = '+(p.mode==='OUT'?'OUT':args[i]!.kind==='null'?'NULL':JSON.stringify(args[i]!.value)+' ('+args[i]!.kind+')')).join('\n')
}
export function mysqlAdvancedPreview(engine:MysqlAdvancedEngine,op:MysqlAdvancedOperation){
 if(op.action==='mysql.eventSave'){
  const zone=op.baseline?.context.timeZone||mysqlEventTimeZone(op.timeZone)
  return (zone?'SET SESSION time_zone = '+designLiteral(zone,64)+';\n\n':'')+mysqlEventSaveSql(engine,op.database,op.draft,op.baseline)
 }
 if(op.action==='mysql.eventStatus')return mysqlEventStatusSql(engine,op.database,op.entity,op.enabled,op.baseline)
 if(op.action==='mysql.eventDrop')return mysqlEventDropSql(engine,op.database,op.entity,op.baseline,op.typedName)
 if(op.action==='mysql.routineCall')return mysqlRoutinePreview(engine,op)
 return ''
}
