import type {QueryBatchRequest} from './query-batch'
import {migrationName,normalizeMigrationRequest,type MigrationRequest} from './migration'
import {compareKinds,normalizeCompareBatch,type CompareKind,type CompareRequest} from './data-compare'
import {normalizeNativeBackup,type NativeBackupOptions} from './native-backup'
import type {SqlValue} from './types'

/** Definitions contain saved connection IDs, never connection credentials. */
export type AutomationSchedule =
 | {kind:'manual'}
 | {kind:'interval';minutes:number;startAt?:number;endAt?:number}
 | {kind:'cron';expression:string;timezone:string;startAt?:number;endAt?:number}
interface StepBase {id:string;name:string}
export interface AutomationSqlStep extends StepBase {type:'sql';connectionId:string;request:QueryBatchRequest;write:boolean}
export interface AutomationBackupStep extends StepBase {type:'backup';connectionId:string;database:string;entity?:string;directory:string;options?:NativeBackupOptions;redisPattern?:string}
export interface AutomationMigrationStep extends StepBase {type:'migration';request:MigrationRequest}
export interface AutomationSyncStep extends StepBase {type:'sync';requests:CompareRequest[];kinds:CompareKind[]}
export type AutomationStep=AutomationSqlStep|AutomationBackupStep|AutomationMigrationStep|AutomationSyncStep
export interface AutomationDefinition {
 name:string;schedule:AutomationSchedule;steps:AutomationStep[]
 onError:'stop'|'continue';notification:'none'|'failure'|'all'
}
export interface AutomationTaskInput extends AutomationDefinition {id?:string;revision?:string}
export interface AutomationTask extends AutomationDefinition {
 id:string;revision:string;createdAt:number;updatedAt:number;enabled:boolean;authorized:boolean
 authorizedAt?:number;nextRunAt?:number;lastRunAt?:number;lastState?:AutomationRunState;pauseReason?:string;runningId?:string
}
export type AutomationRunState='running'|'completed'|'failed'|'cancelled'|'uncertain'|'skipped'
export interface AutomationStepResult {
 state:Exclude<AutomationRunState,'running'|'skipped'>
 summary:string;counts?:Record<string,number>;reference?:{kind:'backup'|'migration'|'sync';id:string};error?:string
}
export interface AutomationStepRun {
 id:string;name:string;type:AutomationStep['type'];state:AutomationRunState|'pending';startedAt?:number;endedAt?:number
 summary?:string;counts?:Record<string,number>;reference?:AutomationStepResult['reference'];error?:string
}
export interface AutomationRun {
 id:string;taskId:string;taskName:string;revision:string;trigger:'manual'|'schedule';state:AutomationRunState
 scheduledAt?:number;startedAt:number;endedAt?:number;steps:AutomationStepRun[];error?:string
}
export interface AutomationHistoryPage {items:AutomationRun[];total:number;offset:number;limit:number}
/** A renderer cannot create or supply an approval. Main persists these opaque bindings. */
export interface AutomationApproval {revision:string;approvedAt:number;bindings:Record<string,string>}
export interface AutomationReview {bindings:Record<string,string>;detail:string}
export interface AutomationExecutor {
 review(task:AutomationTask):Promise<AutomationReview>
 validate(task:AutomationTask,approval:AutomationApproval):Promise<void>
 execute(step:AutomationStep,context:{task:AutomationTask;approval:AutomationApproval;runId:string;signal:AbortSignal}):Promise<AutomationStepResult>
}
export const automationStepLabel=(step:AutomationStep)=>step.type==='sql'?'SQL 任务':step.type==='backup'?'定时备份':step.type==='sync'?'数据同步':step.request.mode==='schema'?'结构同步':'数据传输'
export function automationConnectionIds(task:AutomationDefinition):string[]{
 return [...new Set(task.steps.flatMap(step=>step.type==='sql'||step.type==='backup'?[step.connectionId]:step.type==='migration'?[step.request.source.connectionId,step.request.target.connectionId]:step.requests.flatMap(r=>[r.source.connectionId,r.target.connectionId])))]
}

export const automationError=(message='自动化任务参数无效')=>Error('AUTOMATION: '+message)
export function automationId(value:unknown):string{
 if(typeof value!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(value))throw automationError('任务或连接标识无效')
 return value
}
export function automationObject(value:unknown,keys:readonly string[]):Record<string,unknown>{
 if(!value||typeof value!=='object'||Array.isArray(value)||![Object.prototype,null].includes(Object.getPrototypeOf(value))||Object.keys(value).some(k=>!keys.includes(k)))throw automationError()
 return value as Record<string,unknown>
}
export function automationTime(value:unknown):number{
 if(typeof value!=='number'||!Number.isSafeInteger(value)||value<0||value>8640000000000000)throw automationError('计划时间无效')
 return value
}
function name(value:unknown):string{
 if(typeof value!=='string'||!value.trim()||value.length>200||/[\u0000-\u001f\u007f]/.test(value))throw automationError('请输入有效名称')
 return value.trim()
}
function string(value:unknown,max:number,empty=false):string{
 if(typeof value!=='string'||!empty&&!value.length||value.length>max||value.includes('\0'))throw automationError()
 return value
}
/** Syntactic validation is shared. Cron and IANA-zone validation stays in main. */
export function normalizeAutomationSchedule(input:unknown):AutomationSchedule{
 const v=automationObject(input,['kind','minutes','expression','timezone','startAt','endAt'])
 if(v.kind==='manual'){automationObject(v,['kind']);return {kind:'manual'}}
 const startAt=v.startAt===undefined?undefined:automationTime(v.startAt),endAt=v.endAt===undefined?undefined:automationTime(v.endAt)
 if(startAt!==undefined&&endAt!==undefined&&startAt>=endAt)throw automationError('结束时间必须晚于开始时间')
 const range={...(startAt!==undefined?{startAt}:{}),...(endAt!==undefined?{endAt}:{})}
 if(v.kind==='interval'){
  automationObject(v,['kind','minutes','startAt','endAt'])
  if(typeof v.minutes!=='number'||!Number.isSafeInteger(v.minutes)||v.minutes<1||!Number.isSafeInteger(v.minutes*60000))throw automationError('间隔必须为正整数分钟')
  return {kind:'interval',minutes:v.minutes,...range}
 }
 if(v.kind==='cron'){
  automationObject(v,['kind','expression','timezone','startAt','endAt'])
  const expression=string(v.expression,200).trim().replace(/\s+/g,' '),timezone=string(v.timezone,100).trim()
  if(expression.split(' ').length!==5||!/^[A-Za-z0-9*?,/#\- ]+$/.test(expression)||/\bH\b/i.test(expression)||!timezone||!/^[A-Za-z0-9_+./-]+$/.test(timezone))throw automationError('请输入五字段 Cron 和 IANA 时区')
  return {kind:'cron',expression,timezone,...range}
 }
 throw automationError('计划类型无效')
}
function query(input:unknown):QueryBatchRequest{
 const v=automationObject(input,['database','text','parameters','limit','continueOnError']),database=migrationName(v.database),text=string(v.text,512*1024)
 if(!text.trim()||new TextEncoder().encode(text).length>512*1024||typeof v.limit!=='number'||!Number.isInteger(v.limit)||v.limit<1||v.limit>500||v.continueOnError!==undefined&&typeof v.continueOnError!=='boolean')throw automationError('SQL 任务参数无效')
 const value=(item:unknown):SqlValue=>{
  if(item===null||typeof item==='boolean'||typeof item==='string'||typeof item==='number'&&Number.isFinite(item)&&(!Number.isInteger(item)||Number.isSafeInteger(item)))return item
  throw automationError('SQL 参数必须为字符串、有限数值、布尔值或 NULL')
 }
 let parameters:SqlValue[]|Record<string,SqlValue>
 if(Array.isArray(v.parameters)){
  if(v.parameters.length>1000)throw automationError('SQL 参数数量超过执行器限制')
  parameters=v.parameters.map(value)
 }else{
  if(!v.parameters||typeof v.parameters!=='object'||![Object.prototype,null].includes(Object.getPrototypeOf(v.parameters)))throw automationError('SQL 参数无效')
  const entries=Object.entries(v.parameters)
  if(entries.length>1000||entries.some(([key])=>!/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(key)||['__proto__','constructor','prototype'].includes(key)))throw automationError('SQL 参数名称无效')
  parameters=Object.fromEntries(entries.map(([key,item])=>[key,value(item)]))
 }
 if(new TextEncoder().encode(JSON.stringify(parameters)).length>2*1024*1024)throw automationError('SQL 参数大小超过执行器限制')
 return {database,text,parameters,limit:v.limit,...(v.continueOnError!==undefined?{continueOnError:v.continueOnError}:{})}
}
function strictMigration(input:unknown):MigrationRequest{
 const v=automationObject(input,['source','target','mode','objects','policy','condition','mappings','includeDependencies'])
 automationObject(v.source,['connectionId','database']);automationObject(v.target,['connectionId','database'])
 if(v.includeDependencies!==undefined&&typeof v.includeDependencies!=='boolean')throw automationError()
 if(v.condition!==undefined)automationObject(v.condition,['field','operator','type','value'])
 if(v.mappings!==undefined){
  if(!Array.isArray(v.mappings))throw automationError()
  for(const raw of v.mappings){
   const m=automationObject(raw,['source','target','fields','predicate','mongoFilter'])
   if(!Array.isArray(m.fields))throw automationError()
   for(const f of m.fields)automationObject(f,['source','target','conversion'])
   if(m.predicate!==undefined)automationObject(m.predicate,['text','parameters'])
  }
 }
 const request=normalizeMigrationRequest(v)
 if(!request.objects?.length)throw automationError('自动化迁移必须显式选择对象，不自动包含未来新增对象')
 return request
}
function strictComparisons(input:unknown):CompareRequest[]{
 if(!Array.isArray(input))throw automationError()
 for(const raw of input){const v=automationObject(raw,['source','target','keys','redisPattern']);automationObject(v.source,['connectionId','database','entity']);automationObject(v.target,['connectionId','database','entity'])}
 return normalizeCompareBatch(input)
}
export function normalizeAutomationStep(input:unknown):AutomationStep{
 const v=automationObject(input,['id','name','type','connectionId','request','write','database','entity','directory','options','redisPattern','requests','kinds']),base={id:automationId(v.id),name:name(v.name)}
 if(v.type==='sql'){
  automationObject(v,['id','name','type','connectionId','request','write'])
  if(typeof v.write!=='boolean')throw automationError('请选择 SQL 读写模式')
  const request=query(v.request)
  if(v.write&&request.continueOnError)throw automationError('写入 SQL 不支持出错后继续执行语句')
  return {...base,type:'sql',connectionId:automationId(v.connectionId),request,write:v.write}
 }
 if(v.type==='backup'){
  automationObject(v,['id','name','type','connectionId','database','entity','directory','options','redisPattern'])
  const directory=string(v.directory,32768)
  if(!/^(?:\/|[A-Za-z]:[\\/]|\\\\[^\\]+\\[^\\]+)/.test(directory)||/[\u0000-\u001f\u007f]/.test(directory))throw automationError('请选择备份输出目录')
  let options:NativeBackupOptions|undefined
  if(v.options!==undefined){
   const raw=automationObject(v.options,['kind','mode','tables','triggers','routines','events','dropTable','gzip'])
   if(raw.kind!=='sql'&&raw.kind!=='mongo')throw automationError('备份选项无效')
   options=normalizeNativeBackup(raw.kind==='mongo'?'mongo-backup':'mysql-backup',raw)
  }
  return {...base,type:'backup',connectionId:automationId(v.connectionId),database:migrationName(v.database),directory,...(v.entity!==undefined?{entity:migrationName(v.entity)}:{}),...(options?{options}:{}),...(v.redisPattern!==undefined?{redisPattern:string(v.redisPattern,1024)}:{})}
 }
 if(v.type==='migration'){
  automationObject(v,['id','name','type','request'])
  return {...base,type:'migration',request:strictMigration(v.request)}
 }
 if(v.type==='sync'){
  automationObject(v,['id','name','type','requests','kinds'])
  if(!Array.isArray(v.kinds)||!v.kinds.length||v.kinds.some(k=>!compareKinds.includes(k))||new Set(v.kinds).size!==v.kinds.length)throw automationError('请选择允许同步的差异类型')
  return {...base,type:'sync',requests:strictComparisons(v.requests),kinds:[...v.kinds] as CompareKind[]}
 }
 throw automationError('步骤类型无效')
}
export function normalizeAutomationInput(input:unknown):AutomationTaskInput{
 const v=automationObject(input,['id','revision','name','schedule','steps','onError','notification'])
 if(!Array.isArray(v.steps)||!v.steps.length||!['stop','continue'].includes(String(v.onError))||!['none','failure','all'].includes(String(v.notification)))throw automationError('请添加任务步骤并选择失败及通知策略')
 const steps=v.steps.map(normalizeAutomationStep)
 if(new Set(steps.map(s=>s.id)).size!==steps.length)throw automationError('步骤标识重复')
 const id=v.id===undefined?undefined:automationId(v.id),revision=v.revision===undefined?undefined:automationId(v.revision)
 if((id===undefined)!==(revision===undefined))throw automationError('编辑任务需要当前版本标识')
 return {...(id?{id,revision}:{}),name:name(v.name),schedule:normalizeAutomationSchedule(v.schedule),steps,onError:v.onError as AutomationDefinition['onError'],notification:v.notification as AutomationDefinition['notification']}
}
export function automationStepWrites(step:AutomationStep){return step.type==='sql'?step.write:step.type==='migration'||step.type==='sync'}
