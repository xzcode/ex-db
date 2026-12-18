import {automationError,automationId,automationObject,automationTime,normalizeAutomationInput,type AutomationApproval,type AutomationRun,type AutomationRunState,type AutomationStepRun,type AutomationTask} from '../../shared/automation'
import {validateAutomationSchedule} from './schedule'

export interface AutomationStoredTask {task:AutomationTask;approval?:AutomationApproval}
export interface AutomationState {version:1;tasks:AutomationStoredTask[];runs:AutomationRun[]}
export interface AutomationPersistence {read():Promise<unknown>;write(state:AutomationState):Promise<void>}
export const automationStorageError=()=>Error('AUTOMATION_STORAGE: 自动化记录无法安全保存，调度已停止；请检查磁盘及历史记录后重新打开应用')
const states:AutomationRunState[]=['running','completed','failed','cancelled','uncertain','skipped']
const empty=():AutomationState=>({version:1,tasks:[],runs:[]})
const optTime=(v:unknown)=>v===undefined?undefined:automationTime(v)
function text(v:unknown,max=1500){if(typeof v!=='string'||!v.length||v.length>max||v.includes('\0'))throw automationError('自动化记录格式无效');return v}
const optText=(v:unknown,max?:number)=>v===undefined?undefined:text(v,max)
function flag(v:unknown){if(typeof v!=='boolean')throw automationError('自动化记录格式无效');return v}
function state(v:unknown):AutomationRunState{if(!states.includes(v as AutomationRunState))throw automationError('自动化记录状态无效');return v as AutomationRunState}
export function normalizeAutomationBindings(input:unknown):Record<string,string>{
 if(!input||typeof input!=='object'||Array.isArray(input)||![Object.prototype,null].includes(Object.getPrototypeOf(input)))throw automationError('任务授权无效')
 const entries=Object.entries(input)
 if(entries.some(([k,v])=>!k||k.length>300||/[\u0000-\u001f\u007f]/.test(k)||['__proto__','prototype','constructor'].includes(k)||typeof v!=='string'||!v||v.length>4096||/[\u0000-\u001f\u007f]/.test(v)))throw automationError('任务授权无效')
 return Object.fromEntries(entries)
}
function approval(input:unknown):AutomationApproval|undefined{
 if(input===undefined)return
 const v=automationObject(input,['revision','approvedAt','bindings'])
 return {revision:automationId(v.revision),approvedAt:automationTime(v.approvedAt),bindings:normalizeAutomationBindings(v.bindings)}
}
function task(input:unknown):AutomationTask{
 const v=automationObject(input,['id','revision','name','schedule','steps','onError','notification','createdAt','updatedAt','enabled','authorized','authorizedAt','nextRunAt','lastRunAt','lastState','pauseReason','runningId'])
 const definition=normalizeAutomationInput({id:v.id,revision:v.revision,name:v.name,schedule:v.schedule,steps:v.steps,onError:v.onError,notification:v.notification})
 if(!definition.id||!definition.revision)throw automationError('自动化记录格式无效')
 return {...definition,id:definition.id,revision:definition.revision,schedule:validateAutomationSchedule(definition.schedule),createdAt:automationTime(v.createdAt),updatedAt:automationTime(v.updatedAt),enabled:flag(v.enabled),authorized:flag(v.authorized),...(v.authorizedAt!==undefined?{authorizedAt:automationTime(v.authorizedAt)}:{}),...(v.nextRunAt!==undefined?{nextRunAt:automationTime(v.nextRunAt)}:{}),...(v.lastRunAt!==undefined?{lastRunAt:automationTime(v.lastRunAt)}:{}),...(v.lastState!==undefined?{lastState:state(v.lastState)}:{}),...(v.pauseReason!==undefined?{pauseReason:text(v.pauseReason)}:{}),...(v.runningId!==undefined?{runningId:automationId(v.runningId)}:{})}
}
export function normalizeAutomationStepRun(input:unknown):AutomationStepRun{
 const v=automationObject(input,['id','name','type','state','startedAt','endedAt','summary','counts','reference','error'])
 if(!['sql','backup','migration','sync'].includes(String(v.type)))throw automationError('自动化步骤记录无效')
 let counts:Record<string,number>|undefined
 if(v.counts!==undefined){
  if(!v.counts||typeof v.counts!=='object'||Array.isArray(v.counts))throw automationError('自动化步骤计数无效')
  const entries=Object.entries(v.counts)
  if(entries.some(([k,n])=>!/^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(k)||typeof n!=='number'||!Number.isFinite(n)||n<0))throw automationError('自动化步骤计数无效')
  counts=Object.fromEntries(entries) as Record<string,number>
 }
 let reference:AutomationStepRun['reference']
 if(v.reference!==undefined){
  const r=automationObject(v.reference,['kind','id'])
  if(!['backup','migration','sync'].includes(String(r.kind)))throw automationError('自动化步骤引用无效')
  reference={kind:r.kind as NonNullable<AutomationStepRun['reference']>['kind'],id:automationId(r.id)}
 }
 return {id:automationId(v.id),name:text(v.name,200),type:v.type as AutomationStepRun['type'],state:v.state==='pending'?'pending':state(v.state),...(v.startedAt!==undefined?{startedAt:optTime(v.startedAt)}:{}),...(v.endedAt!==undefined?{endedAt:optTime(v.endedAt)}:{}),...(v.summary!==undefined?{summary:optText(v.summary)}:{}),...(counts?{counts}:{}),...(reference?{reference}:{}),...(v.error!==undefined?{error:optText(v.error)}:{})}
}
export function normalizeAutomationRun(input:unknown):AutomationRun{
 const v=automationObject(input,['id','taskId','taskName','revision','trigger','state','scheduledAt','startedAt','endedAt','steps','error'])
 if(v.trigger!=='manual'&&v.trigger!=='schedule'||!Array.isArray(v.steps))throw automationError('自动化运行记录无效')
 const steps=v.steps.map(normalizeAutomationStepRun)
 if(new Set(steps.map(s=>s.id)).size!==steps.length)throw automationError('自动化步骤记录重复')
 return {id:automationId(v.id),taskId:automationId(v.taskId),taskName:text(v.taskName,200),revision:automationId(v.revision),trigger:v.trigger,state:state(v.state),...(v.scheduledAt!==undefined?{scheduledAt:automationTime(v.scheduledAt)}:{}),startedAt:automationTime(v.startedAt),...(v.endedAt!==undefined?{endedAt:automationTime(v.endedAt)}:{}),steps,...(v.error!==undefined?{error:text(v.error)}:{})}
}
export function normalizeAutomationState(input:unknown):AutomationState{
 if(input===undefined||input===null)return empty()
 const v=automationObject(input,['version','tasks','runs'])
 if(v.version!==1||!Array.isArray(v.tasks)||!Array.isArray(v.runs))throw automationError('自动化记录版本或格式无效')
 const tasks=v.tasks.map(raw=>{
  const r=automationObject(raw,['task','approval']),t=task(r.task),a=approval(r.approval)
  if(a&&a.revision!==t.revision||t.authorized!==!!a||t.authorizedAt!==a?.approvedAt||t.enabled&&(!a||t.schedule.kind==='manual')||!t.enabled&&t.nextRunAt!==undefined)throw automationError('自动化授权记录不一致')
  return {task:t,...(a?{approval:a}:{})}
 })
 const runs=v.runs.map(normalizeAutomationRun)
 if(new Set(tasks.map(t=>t.task.id)).size!==tasks.length||new Set(runs.map(r=>r.id)).size!==runs.length)throw automationError('自动化记录重复')
 for(const row of tasks){
  const running=runs.filter(r=>r.taskId===row.task.id&&r.state==='running')
  if(running.length>1||row.task.runningId!==running[0]?.id)throw automationError('自动化运行状态不一致')
 }
 return {version:1,tasks,runs}
}

/** One atomic encrypted envelope keeps task deadlines and run checkpoints in
 * the same commit. It has no task-count/history-count truncation. Main's
 * existing encrypted-file size guard fails closed rather than dropping work. */
export class AutomationStore {
 private state:AutomationState=empty()
 private ready=false
 private serial:Promise<unknown>=Promise.resolve()
 constructor(private readonly io:AutomationPersistence,private readonly onWriteFailure:()=>void=()=>{}){}
 async init(){
  if(this.ready)return
  try{this.state=normalizeAutomationState(await this.io.read());this.ready=true}
  catch{throw Error('AUTOMATION_STORAGE: 自动化记录无法读取；原文件已保留，未启动任何任务')}
 }
 snapshot():AutomationState{if(!this.ready)throw automationStorageError();return structuredClone(this.state)}
 change<T>(mutation:(next:AutomationState)=>T|Promise<T>):Promise<T>{
  const run=this.serial.then(async()=>{
   const next=this.snapshot(),value=await mutation(next),normalized=normalizeAutomationState(next)
   try{await this.io.write(structuredClone(normalized))}
   catch{this.onWriteFailure();throw automationStorageError()}
   this.state=normalized
   return structuredClone(value)
  })
  this.serial=run.catch(()=>{})
  return run
 }
 async drain(){await this.serial}
}
