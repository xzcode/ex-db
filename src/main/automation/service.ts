import {randomUUID} from 'node:crypto'
import {automationConnectionIds,automationError,automationId,automationObject,automationStepWrites,automationTime,normalizeAutomationInput,type AutomationApproval,type AutomationExecutor,type AutomationHistoryPage,type AutomationReview,type AutomationRun,type AutomationRunState,type AutomationStep,type AutomationStepResult,type AutomationTask} from '../../shared/automation'
import {AutomationStore,automationStorageError,normalizeAutomationBindings,normalizeAutomationStepRun,type AutomationPersistence,type AutomationState,type AutomationStoredTask} from './store'
import {automationSchedulePreview,nextAutomationTime,validateAutomationSchedule} from './schedule'

export interface AutomationServiceOptions {
 now?:()=>number
 notify?:(task:AutomationTask,run:AutomationRun)=>void|Promise<void>
 tickMs?:number
 lateGraceMs?:number
}
interface Prepared {task:AutomationTask;approval:AutomationApproval;run:AutomationRun;generation:string}
interface Active extends Prepared {controller:AbortController;done:Promise<void>}
interface ReviewProof {id:string;revision:string;review:AutomationReview}
const clone=<T>(value:T):T=>structuredClone(value)
const authorizationError=()=>Error('AUTOMATION_AUTHORIZATION: 任务或连接配置已改变，请重新审阅并授权')
const staleError=()=>Error('AUTOMATION_STALE: 任务已在其他窗口修改，请刷新后重试')
const busyError=()=>Error('AUTOMATION_BUSY: 此任务正在运行，请等待完成或停止后再修改')
const interrupted='AUTOMATION_INTERRUPTED: 上次运行被中断，结果需要核对；任务已暂停且不会自动重放'
const uncertain='AUTOMATION_UNCERTAIN: 写入结果需要核对；任务已暂停且不会自动重试'
const partial='AUTOMATION_PARTIAL: 本次已有写入步骤完成；任务已暂停，请核对结果后重新授权'
const changed='AUTOMATION_AUTHORIZATION: 连接或工具配置已改变，请重新审阅并授权'
const failedSummary='步骤未完成，请检查对应执行记录'
const safeCodes=new Set(['AUTOMATION','AUTOMATION_AUTHORIZATION','AUTOMATION_STORAGE','AUTOMATION_CANCELLED','AUTOMATION_UNCERTAIN','AUTOMATION_STEP_FAILED','CANCELLED','TIMEOUT','CONNECTION_TIMEOUT','SESSION_CLOSED','SESSION_BUSY','READ_ONLY','AUTH_FAILED','SSH_HOST_KEY_CHANGED','SSH_HOST_KEY_UNKNOWN','SSH_ERROR','TLS_ERROR','DATABASE_ERROR','SQL_POLICY','LIMIT_EXCEEDED','INVALID_OPERATION','INVALID_TOOL_PATH','NATIVE_BACKUP','NATIVE_TOOL','NATIVE_TOOL_FAILED','BACKUP_HISTORY','BACKUP_RECOVERY','FILE_TRANSFER','MIGRATION_INPUT','MIGRATION_SCOPE','MIGRATION_DATABASE','MIGRATION_UNSUPPORTED','MIGRATION_STALE','MIGRATION_CONFIG_CHANGED','MIGRATION_SCHEMA_CHANGED','MIGRATION_CONFLICT','DATA_COMPARE','DATA_SYNC','DATA_SYNC_CONFLICT'])
/** Driver errors can include SQL values or authentication material. The
 * automation journal retains only a stable code; detailed existing executor
 * histories remain behind their own redaction rules. */
function errorCode(error:unknown):string{
 const message=error instanceof Error?error.message:''
 const match=/^([A-Z][A-Z0-9_]{1,79})(?=:|$)/.exec(message)
 return match&&safeCodes.has(match[1]!)?match[1]!:'AUTOMATION_STEP_FAILED'
}
function find(state:AutomationState,id:string,revision?:string):AutomationStoredTask{
 const row=state.tasks.find(t=>t.task.id===automationId(id))
 if(!row)throw automationError('未找到此自动化任务')
 if(revision!==undefined&&row.task.revision!==automationId(revision))throw staleError()
 return row
}
function revoke(row:AutomationStoredTask,reason:string){
 row.task.enabled=false;row.task.authorized=false;row.task.pauseReason=reason
 delete row.task.nextRunAt;delete row.task.authorizedAt;delete row.approval
}
function advance(row:AutomationStoredTask,now:number){
 const next=nextAutomationTime(row.task.schedule,now,row.task.updatedAt)
 if(next===undefined){row.task.enabled=false;delete row.task.nextRunAt}
 else row.task.nextRunAt=next
}
function pendingRun(task:AutomationTask,now:number,trigger:'manual'|'schedule',scheduledAt?:number):AutomationRun{
 return {id:randomUUID(),taskId:task.id,taskName:task.name,revision:task.revision,trigger,state:'running',...(scheduledAt!==undefined?{scheduledAt}:{}),startedAt:now,steps:task.steps.map(s=>({id:s.id,name:s.name,type:s.type,state:'pending'}))}
}
function skipped(state:AutomationState,row:AutomationStoredTask,now:number,scheduledAt:number,reason:string){
 const run:AutomationRun={...pendingRun(row.task,now,'schedule',scheduledAt),state:'skipped',endedAt:now,error:reason,steps:[]}
 state.runs.unshift(run)
 if(!row.task.runningId){row.task.lastRunAt=now;row.task.lastState='skipped'}
 advance(row,now)
}
function finishPending(run:AutomationRun,now:number){
 for(const step of run.steps)if(step.state==='pending'){step.state='skipped';step.endedAt=now;step.summary='前序步骤未完成或运行已停止'}
}
function interruptedRun(run:AutomationRun,now:number,message:string):AutomationRun{
 const result=clone(run);result.state='uncertain';result.endedAt=now;result.error=message
 for(const step of result.steps)if(step.state==='running'){step.state='uncertain';step.endedAt=now;step.error='AUTOMATION_INTERRUPTED';step.summary='步骤结果需要核对'}
 finishPending(result,now)
 return result
}
function normalizeResult(step:AutomationStep,input:unknown,startedAt:number,endedAt:number){
 const v=automationObject(input,['state','summary','counts','reference','error'])
 if(!['completed','failed','cancelled','uncertain'].includes(String(v.state)))throw automationError('执行器返回了无效终态')
 const result=normalizeAutomationStepRun({id:step.id,name:step.name,type:step.type,...v,startedAt,endedAt,...(v.error!==undefined?{error:errorCode(new Error(String(v.error)))}:{})})
 if(!result.summary)throw automationError('执行器未返回运行摘要')
 return result
}

/** Main-process owner of definitions, review capabilities, checkpoints and
 * timers. Renderer input never creates an approval or executes a DB driver. */
export class AutomationService {
 private readonly store:AutomationStore
 private readonly now:()=>number
 private readonly tickMs:number
 private readonly grace:number
 private readonly reviews=new WeakMap<AutomationReview,ReviewProof>()
 private readonly generations=new Map<string,string>()
 private readonly revoking=new Map<string,number>()
 private readonly active=new Map<string,Active>()
 private readonly claims=new Set<Promise<AutomationRun>>()
 private readonly volatileRuns=new Map<string,AutomationRun>()
 private timer?:ReturnType<typeof setInterval>
 private initialization?:Promise<void>
 private ticking?:Promise<void>
 private closing?:Promise<void>
 private initialized=false
 private closed=false
 private fault=false
 constructor(io:AutomationPersistence,private readonly executor:AutomationExecutor,private readonly options:AutomationServiceOptions={}){
  this.now=()=>automationTime((options.now??Date.now)())
  this.tickMs=options.tickMs??10000;this.grace=options.lateGraceMs??60000
  if(!Number.isSafeInteger(this.tickMs)||this.tickMs<1||!Number.isSafeInteger(this.grace)||this.grace<0)throw automationError('调度器参数无效')
  this.store=new AutomationStore(io,()=>this.failClosed())
 }
 private failClosed(){
  this.fault=true;this.stopTimer()
  for(const current of this.active.values())current.controller.abort()
 }
 private ready(){if(!this.initialized)throw automationStorageError()}
 private writable(){this.ready();if(this.fault)throw automationStorageError();if(this.closed)throw Error('AUTOMATION_CLOSED: 应用正在退出')}
 private stopTimer(){if(this.timer){clearInterval(this.timer);this.timer=undefined}}
 init():Promise<void>{
  if(!this.initialization)this.initialization=this.initialize()
  return this.initialization
 }
 private async initialize(){
  await this.store.init()
  const state=this.store.snapshot(),now=this.now()
  let dirty=false
  for(let i=0;i<state.runs.length;i++){
   const run=state.runs[i]!
   if(run.state!=='running')continue
   state.runs[i]=interruptedRun(run,now,interrupted);dirty=true
   const row=state.tasks.find(t=>t.task.id===run.taskId)
   if(row){delete row.task.runningId;row.task.lastState='uncertain';revoke(row,interrupted)}
  }
  for(const row of state.tasks){
   if(row.approval){
    try{await this.executor.validate(clone(row.task),clone(row.approval))}
    catch{revoke(row,changed);dirty=true}
   }
   if(!row.task.enabled)continue
   if(row.task.nextRunAt!==undefined&&row.task.nextRunAt<=now){
    skipped(state,row,now,row.task.nextRunAt,'AUTOMATION_MISSED: 应用未运行期间的计划已跳过');dirty=true
   }else if(row.task.nextRunAt===undefined){advance(row,now);dirty=true}
  }
  if(dirty)await this.store.change(next=>{next.tasks=state.tasks;next.runs=state.runs})
  this.initialized=true
 }
 start(){
  this.writable()
  if(this.timer)return
  this.timer=setInterval(()=>{try{void this.tick().catch(()=>{})}catch{this.stopTimer()}},this.tickMs)
  this.timer.unref?.()
 }
 list():AutomationTask[]{
  this.ready()
  return this.store.snapshot().tasks.map(row=>this.publicTask(row)).sort((a,b)=>b.updatedAt-a.updatedAt||a.name.localeCompare(b.name))
 }
 private publicTask(row:AutomationStoredTask):AutomationTask{
  const task=clone(row.task)
  if(this.fault){task.enabled=false;task.authorized=false;task.pauseReason=automationStorageError().message;delete task.nextRunAt;delete task.authorizedAt;if(task.runningId&&this.volatileRuns.has(task.runningId)){delete task.runningId;task.lastState='uncertain'}}
  return task
 }
 get(id:string):AutomationTask{this.ready();return this.publicTask(find(this.store.snapshot(),id))}
 preview(schedule:unknown,from=this.now()):number[]{this.ready();return automationSchedulePreview(schedule,from)}
 save(input:unknown):Promise<AutomationTask>{
  this.writable()
  const value=normalizeAutomationInput(input),schedule=validateAutomationSchedule(value.schedule)
  return this.store.change(state=>{
   this.writable()
   const old=value.id?find(state,value.id,value.revision):undefined
   if(old?.task.runningId)throw busyError()
   const now=Math.max(this.now(),old?old.task.updatedAt+1:0),id=old?.task.id??randomUUID()
   const task:AutomationTask={name:value.name,schedule,steps:value.steps,onError:value.onError,notification:value.notification,id,revision:randomUUID(),createdAt:old?.task.createdAt??now,updatedAt:now,enabled:false,authorized:false}
   if(old){old.task=task;delete old.approval}
   else state.tasks.push({task})
   return task
  })
 }
 remove(id:string,revision:string):Promise<void>{
  this.writable()
  return this.store.change(state=>{this.writable();const row=find(state,id,revision);if(row.task.runningId)throw busyError();state.tasks=state.tasks.filter(t=>t.task.id!==row.task.id)})
 }
 async review(id:string,revision:string):Promise<AutomationReview>{
  this.writable()
  const row=find(this.store.snapshot(),id,revision)
  if(row.task.runningId)throw busyError()
  const result=await this.executor.review(clone(row.task))
  this.writable()
  const current=find(this.store.snapshot(),id,revision)
  if(current.task.runningId)throw busyError()
  if(!result||typeof result.detail!=='string'||!result.detail.trim())throw automationError('无法生成任务审阅内容')
  const review={bindings:normalizeAutomationBindings(result.bindings),detail:result.detail}
  this.reviews.set(review,{id,revision,review:clone(review)})
  return review
 }
 authorize(id:string,revision:string,review:AutomationReview):Promise<AutomationTask>{
  this.writable()
  const proof=this.reviews.get(review)
  this.reviews.delete(review)
  if(!proof||proof.id!==id||proof.revision!==revision||JSON.stringify(review)!==JSON.stringify(proof.review))return Promise.reject(authorizationError())
  return this.store.change(async state=>{
   this.writable()
   const row=find(state,id,revision)
   if(row.task.runningId)throw busyError()
   if(this.revoking.has(id))throw authorizationError()
   const approval:AutomationApproval={revision,approvedAt:this.now(),bindings:clone(proof.review.bindings)}
   await this.executor.validate(clone(row.task),clone(approval))
   this.writable()
   if(this.revoking.has(id))throw authorizationError()
   this.generations.set(id,randomUUID())
   row.approval=approval;row.task.authorized=true;row.task.authorizedAt=approval.approvedAt;delete row.task.pauseReason
   return row.task
  })
 }
 setEnabled(id:string,revision:string,enabled:boolean):Promise<AutomationTask>{
  this.writable()
  if(typeof enabled!=='boolean')return Promise.reject(automationError())
  return this.store.change(async state=>{
   this.writable()
   const row=find(state,id,revision)
   if(enabled){
    if(!row.approval||!row.task.authorized)throw authorizationError()
    if(row.task.schedule.kind==='manual')throw automationError('手动任务通过立即运行执行')
    try{await this.executor.validate(clone(row.task),clone(row.approval))}
    catch{revoke(row,changed);return {error:true,task:row.task}}
    this.writable()
    if(this.revoking.has(id)){revoke(row,changed);return {error:true,task:row.task}}
    const next=nextAutomationTime(row.task.schedule,this.now(),row.task.updatedAt)
    if(next===undefined)throw automationError('此计划没有未来的运行时间')
    row.task.enabled=true;row.task.nextRunAt=next;delete row.task.pauseReason
   }else{row.task.enabled=false;delete row.task.nextRunAt}
   return {error:false,task:row.task}
  }).then(result=>{if(result.error)throw authorizationError();return result.task})
 }
 invalidateConnection(id:string):Promise<void>{automationId(id);return this.invalidate(row=>automationConnectionIds(row.task).includes(id),changed)}
 invalidateAll(reason=changed):Promise<void>{return this.invalidate(()=>true,reason===changed?reason:changed)}
 private async invalidate(predicate:(row:AutomationStoredTask)=>boolean,reason:string){
  this.writable()
  const rows=this.store.snapshot().tasks.filter(predicate)
  if(!rows.length)return
  // Revoke in memory immediately, including a claim whose running checkpoint
  // is still being flushed. Persisting the revocation may queue behind it.
  for(const row of rows){this.generations.set(row.task.id,randomUUID());this.revoking.set(row.task.id,(this.revoking.get(row.task.id)??0)+1);if(row.task.runningId)this.active.get(row.task.runningId)?.controller.abort()}
  try{
   const running=await this.store.change(state=>{this.writable();const ids:string[]=[];for(const row of state.tasks)if(predicate(row)){revoke(row,reason);if(row.task.runningId)ids.push(row.task.runningId)}return ids})
   for(const id of running)this.active.get(id)?.controller.abort()
  }finally{
   for(const row of rows){const count=(this.revoking.get(row.task.id)??1)-1;if(count)this.revoking.set(row.task.id,count);else this.revoking.delete(row.task.id)}
  }
 }
 run(id:string,revision:string):Promise<AutomationRun>{
  this.writable()
  const claim=this.runManual(id,revision)
  this.claims.add(claim)
  void claim.finally(()=>this.claims.delete(claim)).catch(()=>{})
  return claim
 }
 private async runManual(id:string,revision:string):Promise<AutomationRun>{
  const result=await this.store.change(async state=>{
   this.writable()
   const row=find(state,id,revision)
   if(row.task.runningId)throw busyError()
   if(!row.approval||!row.task.authorized)throw authorizationError()
   const now=this.now()
   try{await this.executor.validate(clone(row.task),clone(row.approval))}
   catch{revoke(row,changed);return {error:true as const}}
   this.writable()
   if(this.revoking.has(id)){revoke(row,changed);return {error:true as const}}
   const prepared=this.claim(state,row,now,'manual')
   return {error:false as const,prepared}
  })
  if(result.error)throw authorizationError()
  this.launch(result.prepared)
  return clone(result.prepared.run)
 }
 private claim(state:AutomationState,row:AutomationStoredTask,now:number,trigger:'manual'|'schedule',scheduledAt?:number):Prepared{
  const run=pendingRun(row.task,now,trigger,scheduledAt)
  state.runs.unshift(run);row.task.runningId=run.id;row.task.lastRunAt=now;row.task.lastState='running'
  return {task:clone(row.task),approval:clone(row.approval!),run:clone(run),generation:this.generations.get(row.task.id)??''}
 }
 /** Public for deterministic clock tests; the application uses start(). */
 tick():Promise<void>{
  this.writable()
  if(this.ticking)return this.ticking
  this.ticking=this.tickNow().finally(()=>{this.ticking=undefined})
  return this.ticking
 }
 private async tickNow(){
  const due=(row:AutomationStoredTask,now:number)=>row.task.enabled&&row.task.nextRunAt!==undefined&&row.task.nextRunAt<=now
  if(!this.store.snapshot().tasks.some(row=>due(row,this.now())))return
  const result=await this.store.change(async state=>{
   this.writable()
   const now=this.now(),ready:Prepared[]=[],failed:{task:AutomationTask;run:AutomationRun}[]=[]
   for(const row of state.tasks){
    if(!due(row,now))continue
    const deadline=row.task.nextRunAt!
    if(row.task.runningId){skipped(state,row,now,deadline,'AUTOMATION_OVERLAP: 上次运行尚未结束，本次计划已跳过');continue}
    if(now-deadline>this.grace||row.task.schedule.kind!=='manual'&&row.task.schedule.endAt!==undefined&&now>row.task.schedule.endAt){skipped(state,row,now,deadline,'AUTOMATION_MISSED: 休眠或延迟期间的计划已跳过');continue}
    try{
     if(!row.approval||!row.task.authorized||this.revoking.has(row.task.id))throw authorizationError()
     await this.executor.validate(clone(row.task),clone(row.approval))
     if(this.revoking.has(row.task.id))throw authorizationError()
    }catch{
     const run={...pendingRun(row.task,now,'schedule',deadline),state:'failed' as const,endedAt:now,error:'AUTOMATION_AUTHORIZATION'}
     finishPending(run,now);state.runs.unshift(run);row.task.lastRunAt=now;row.task.lastState='failed';revoke(row,changed)
     failed.push({task:clone(row.task),run:clone(run)})
     continue
    }
    this.writable()
    advance(row,now)
    ready.push(this.claim(state,row,now,'schedule',deadline))
   }
   return {ready,failed}
  })
  for(const current of result.ready)this.launch(current)
  // The failure and revocation are durable before notifying, including when
  // the app has no visible window. A failed journal write sends nothing.
  await Promise.all(result.failed.map(({task,run})=>this.notifyTerminal(task,run)))
 }
 private launch(prepared:Prepared){
  const controller=new AbortController()
  if(this.closed||this.fault||!this.hasApproval(prepared))controller.abort()
  const current:Active={...prepared,controller,done:Promise.resolve()}
  this.active.set(prepared.run.id,current)
  current.done=Promise.resolve().then(()=>this.perform(current)).finally(()=>{this.active.delete(prepared.run.id)})
 }
 private hasApproval(prepared:Prepared){
  if(this.revoking.has(prepared.task.id)||(this.generations.get(prepared.task.id)??'')!==prepared.generation)return false
  const row=this.store.snapshot().tasks.find(t=>t.task.id===prepared.task.id)
  return !!row?.task.authorized&&row.task.revision===prepared.task.revision&&!!row.approval&&JSON.stringify(row.approval)===JSON.stringify(prepared.approval)
 }
 private async patchStep(current:Active,index:number,result:ReturnType<typeof normalizeAutomationStepRun>){
  if(this.fault)throw automationStorageError()
  await this.store.change(state=>{
   if(this.fault)throw automationStorageError()
   const run=state.runs.find(r=>r.id===current.run.id)
   if(!run||run.state!=='running')throw automationError('运行记录已改变')
   run.steps[index]=result
  })
 }
 private async perform(current:Active){
  let finalState:Exclude<AutomationRunState,'running'|'skipped'>='completed',failure:string|undefined,wrote=false,forcePause=false
  const {task,approval,controller}=current
  try{
   for(let index=0;index<task.steps.length;index++){
    const step=task.steps[index]!,startedAt=this.now()
    if(controller.signal.aborted){finalState=wrote?'uncertain':'cancelled';failure='AUTOMATION_CANCELLED';break}
    if(!this.hasApproval(current)){controller.abort();finalState=wrote?'uncertain':'cancelled';failure='AUTOMATION_AUTHORIZATION';forcePause=true;break}
    try{await this.executor.validate(clone(task),clone(approval))}
    catch{
     finalState=wrote?'uncertain':'failed';failure='AUTOMATION_AUTHORIZATION';forcePause=true
     await this.patchStep(current,index,{id:step.id,name:step.name,type:step.type,state:'failed',startedAt,endedAt:this.now(),summary:'任务授权已失效，步骤未执行',error:failure})
     break
    }
    if(controller.signal.aborted){finalState=wrote?'uncertain':'cancelled';failure='AUTOMATION_CANCELLED';break}
    await this.patchStep(current,index,{id:step.id,name:step.name,type:step.type,state:'running',startedAt})
    if(controller.signal.aborted||!this.hasApproval(current)){controller.abort();finalState=wrote?'uncertain':'cancelled';failure='AUTOMATION_CANCELLED';await this.patchStep(current,index,{id:step.id,name:step.name,type:step.type,state:'cancelled',startedAt,endedAt:this.now(),summary:'步骤开始前已停止'});break}
    let result:ReturnType<typeof normalizeAutomationStepRun>
    try{
     const output=await this.executor.execute(clone(step),{task:clone(task),approval:clone(approval),runId:current.run.id,signal:controller.signal})
     result=normalizeResult(step,output,startedAt,this.now())
    }catch(error){
     const uncertain=automationStepWrites(step)
     result={id:step.id,name:step.name,type:step.type,state:uncertain?'uncertain':controller.signal.aborted?'cancelled':'failed',startedAt,endedAt:this.now(),summary:uncertain?'写入结果需要核对':failedSummary,error:errorCode(error)}
    }
    if(result.state==='completed'&&automationStepWrites(step)||result.state==='uncertain')wrote=true
    await this.patchStep(current,index,result)
    if(result.state!=='completed'){
     if(result.state==='uncertain'){finalState='uncertain';failure=result.error??'AUTOMATION_UNCERTAIN';break}
     if(result.state==='cancelled'){finalState=wrote?'uncertain':'cancelled';failure=result.error??'AUTOMATION_CANCELLED';break}
     if(wrote){finalState='uncertain';failure=result.error??'AUTOMATION_PARTIAL';break}
     finalState='failed';failure=result.error??'AUTOMATION_STEP_FAILED'
     if(task.onError==='stop')break
    }
   }
   if(finalState==='failed'&&wrote)finalState='uncertain'
   const pause=forcePause||finalState==='uncertain'||finalState!=='completed'&&wrote,now=this.now()
   if(this.fault)throw automationStorageError()
   const run=await this.store.change(state=>{
    if(this.fault)throw automationStorageError()
    const record=state.runs.find(r=>r.id===current.run.id)
    if(!record||record.state!=='running')throw automationError('运行记录已改变')
    record.state=finalState;record.endedAt=now;if(failure)record.error=failure;finishPending(record,now)
    const row=find(state,task.id,task.revision)
    delete row.task.runningId;row.task.lastState=finalState
    if(pause)revoke(row,forcePause?changed:finalState==='uncertain'?uncertain:partial)
    return record
   })
   await this.notifyTerminal(task,run)
  }catch{
   // A journal failure after a step started must never permit the next step.
   // Keep the durable running checkpoint for restart recovery and expose the
   // conservative outcome in memory for this process.
   this.failClosed()
   const record=this.store.snapshot().runs.find(r=>r.id===current.run.id)
   if(record)this.volatileRuns.set(record.id,interruptedRun(record,this.now(),automationStorageError().message))
  }
 }
 private async notifyTerminal(task:AutomationTask,run:AutomationRun){
  if(task.notification==='all'||task.notification==='failure'&&(run.state==='failed'||run.state==='uncertain')){
   try{await this.options.notify?.(clone(task),clone(run))}catch{/* Local notification failure never changes the committed DB result. */}
  }
 }
 async wait(runId:string):Promise<AutomationRun>{
  this.ready();automationId(runId)
  await this.active.get(runId)?.done
  const run=this.volatileRuns.get(runId)??this.store.snapshot().runs.find(r=>r.id===runId)
  if(!run)throw automationError('未找到运行记录')
  return clone(run)
 }
 async cancel(runId:string):Promise<void>{
  this.ready();automationId(runId)
  const active=this.active.get(runId)
  if(active){active.controller.abort();await active.done;return}
  if(!this.store.snapshot().runs.some(r=>r.id===runId))throw automationError('未找到运行记录')
 }
 history(taskId?:string,offset=0,limit=50):AutomationHistoryPage{
  this.ready()
  if(taskId!==undefined)automationId(taskId)
  if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1||limit>500)throw automationError('历史分页参数无效')
  const rows=this.store.snapshot().runs.filter(r=>taskId===undefined||r.taskId===taskId).map(r=>this.volatileRuns.get(r.id)??r).sort((a,b)=>b.startedAt-a.startedAt)
  return {items:clone(rows.slice(offset,offset+limit)),total:rows.length,offset,limit}
 }
 clearHistory(taskId?:string):Promise<void>{
  this.ready()
  if(taskId!==undefined)automationId(taskId)
  if(this.closed)return Promise.reject(Error('AUTOMATION_CLOSED: 应用正在退出'))
  return this.store.change(state=>{
   if(this.fault){
    if(this.active.size)throw busyError()
    for(let i=0;i<state.runs.length;i++)if(state.runs[i]!.state==='running')state.runs[i]=interruptedRun(state.runs[i]!,this.now(),interrupted)
    for(const row of state.tasks){delete row.task.runningId;revoke(row,automationStorageError().message)}
   }
   state.runs=state.runs.filter(run=>run.state==='running'||taskId!==undefined&&run.taskId!==taskId)
  }).then(()=>{for(const [id,run] of this.volatileRuns)if(taskId===undefined||run.taskId===taskId)this.volatileRuns.delete(id)})
 }
 close():Promise<void>{
  if(!this.closing)this.closing=this.shutdown()
  return this.closing
 }
 private async shutdown(){
  this.closed=true;this.stopTimer()
  for(const current of this.active.values())current.controller.abort()
  await Promise.allSettled([...(this.ticking?[this.ticking]:[]),...this.claims])
  for(const current of this.active.values())current.controller.abort()
  await Promise.allSettled([...this.active.values()].map(current=>current.done))
  await this.store.drain()
 }
}
