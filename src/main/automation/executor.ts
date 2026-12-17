import {createHash,randomUUID} from 'node:crypto'
import {chmod,mkdtemp,realpath,rm,stat} from 'node:fs/promises'
import {isAbsolute,join} from 'node:path'
import type {AutomationApproval,AutomationBackupStep,AutomationExecutor as ExecutorContract,AutomationMigrationStep,AutomationReview,AutomationSqlStep,AutomationStep,AutomationStepResult,AutomationSyncStep,AutomationTask} from '../../shared/automation'
import {automationConnectionIds} from '../../shared/automation'
import {connectionDisplayEndpoint,databaseNames,mongoUriAddress} from '../../shared/connection-form'
import {backupFormats} from '../../shared/backup-history'
import {normalizeCompareBatch,comparePairSupported,compareKinds} from '../../shared/data-compare'
import {normalizeFileTransfer,type FileTransferJob} from '../../shared/file-transfer'
import {normalizeMigrationRequest,migrationPolicyLabel,type MigrationJob} from '../../shared/migration'
import {normalizeNativeBackup,type NativeBackupOptions} from '../../shared/native-backup'
import type {ToolName} from '../../shared/preferences'
import type {ConnectionConfig,SessionInfo} from '../../shared/types'
import type {SessionManager} from '../connections/manager'
import type {DataCompareService} from '../data-compare/service'
import {transferRedisArchive} from '../file-transfer/redis-records'
import type {MigrationService} from '../migration/service'
import {checkAborted} from '../operations/common'
import {nativeTasks,nativeToolCommand,reviewNativeInput,runNativeTool} from '../operations/native-tools'
import {publishNewFile} from '../operations/publish-file'
import {planAutomationBatch,recoverableReadBatchError} from '../operations/query-batch'
import {recordedBackup,type BackupHistory} from '../storage/backup-history'

type NativeBackupTask='mysql-backup'|'mariadb-backup'|'mongo-backup'
type RunContext=Parameters<ExecutorContract['execute']>[1]
type Sessions=Pick<SessionManager,'connect'|'disconnect'|'execute'|'setWriteAccess'|'backupSqlite'|'external'|'routedExternal'>
type Migrations=Pick<MigrationService,'validateRequest'|'preview'|'confirmation'|'start'|'wait'|'cancelOwner'|'closeOwner'>
type Comparisons=Pick<DataCompareService,'startBatch'|'wait'|'prepare'|'confirmation'|'apply'|'waitSync'|'cancelOwner'|'closeOwner'>
export interface AutomationExecutorDependencies {
 getConfig(id:string):ConnectionConfig
 /** A dedicated manager, never the interactive explorer's sessions. */
 sessions:Sessions
 /** Share these instances with the interactive tools to retain target locks. */
 migrations:Migrations
 comparisons:Comparisons
 backupHistory:BackupHistory
 getToolPath(name:ToolName):string|undefined
 checkTool(name:ToolName,path:string):Promise<boolean>
 runNativeTool?:typeof runNativeTool
 transferRedisArchive?:typeof transferRedisArchive
 translate?:(key:string,values?:readonly unknown[])=>string
}
interface DirectoryBinding {path:string;dev:string;ino:string}
interface ToolBinding extends DirectoryBinding {requested:string;size:string;modified:string}
let nextOwner=-1
const allocateOwner=()=>{if(nextOwner<=Number.MIN_SAFE_INTEGER)throw Error('AUTOMATION_LIMIT: 自动任务标识已用尽');return nextOwner--}
const invalid=(message='自动任务参数无效')=>Error('AUTOMATION_INPUT: '+message)
const stale=()=>Error('AUTOMATION_APPROVAL: 任务、连接、原生工具或输出目录已变化，请重新审阅授权')
function stable(value:unknown):string{
 if(value===undefined)return 'null'
 if(value===null||typeof value!=='object')return JSON.stringify(value)
 if(Array.isArray(value))return '['+value.map(stable).join(',')+']'
 const object=value as Record<string,unknown>
 return '{'+Object.keys(object).filter(k=>object[k]!==undefined).sort().map(k=>JSON.stringify(k)+':'+stable(object[k])).join(',')+'}'
}
const digest=(value:unknown)=>createHash('sha256').update(stable(value)).digest('hex')
function configDigest(config:ConnectionConfig){
 const {name:_,group:__,color:___,starred:____,...identity}=config
 return digest(identity)
}
function definition(task:AutomationTask){
 const {id,revision,name,schedule,steps,onError,notification}=task
 return {id,revision,name,schedule,steps,onError,notification}
}
const publicErrors=new Set(['AUTOMATION_INPUT','AUTOMATION_APPROVAL','AUTOMATION_LIMIT','SQL_POLICY','READ_ONLY','DATABASE_ERROR','SESSION_CLOSED','SESSION_BUSY','SESSION_LIMIT','TIMEOUT','CANCELLED','WRITE_CONFIRMATION_REQUIRED','CONFIRMATION_REQUIRED','INVALID_OPERATION','INVALID_CONNECTION','LIMIT_EXCEEDED','CONNECTION_FAILED','MIGRATION_INPUT','MIGRATION_STALE','MIGRATION_BUSY','MIGRATION_HISTORY','MIGRATION_LIMIT','MIGRATION_UNSUPPORTED','MIGRATION_MAPPING','MIGRATION_DEPENDENCY','MIGRATION_DATABASE','MIGRATION_DATABASE_ERROR','MIGRATION_SAME_TARGET','MIGRATION_CONDITION','DATA_COMPARE','DATA_SYNC','DATA_SYNC_CONFLICT','BACKUP_HISTORY','BACKUP_RECOVERY','NATIVE_BACKUP','NATIVE_TOOL_CONNECTION','INVALID_TOOL_PATH','OUTPUT_EXISTS','OUTPUT_FILESYSTEM','FILE_TRANSFER'])
function safeFailure(error:unknown):string{
 // Driver errors and user SQL can contain credentials and row values. Only
 // retain a stable category in automation history, never their raw message.
 const message=error instanceof Error?error.message:''
 const match=/^([A-Z][A-Z0-9_]{1,63})(?=:|$)/.exec(message)
 const code=match?.[1]&&publicErrors.has(match[1])?match[1]:'AUTOMATION_STEP'
 return code+': 步骤未完成，请核对结果后再运行'
}
function outcomeError(error:unknown,signal:AbortSignal,uncertain=false):AutomationStepResult{
 const state=uncertain?'uncertain':signal.aborted?'cancelled':'failed'
 return {state,summary:uncertain?'步骤可能已提交修改，请先核对结果':signal.aborted?'步骤已停止':'步骤未完成',error:safeFailure(error)}
}
async function directoryBinding(path:string):Promise<DirectoryBinding>{
 if(typeof path!=='string'||!isAbsolute(path)||/[\u0000-\u001f]/.test(path))throw invalid('请选择本机备份目录')
 const resolved=await realpath(path),entry=await stat(resolved,{bigint:true})
 if(!entry.isDirectory())throw invalid('请选择本机备份目录')
 return {path:resolved,dev:String(entry.dev),ino:String(entry.ino)}
}
async function toolBinding(path:string):Promise<ToolBinding>{
 if(!isAbsolute(path)||/[\u0000-\u001f]/.test(path))throw invalid('原生工具必须使用绝对路径')
 const resolved=await realpath(path),entry=await stat(resolved,{bigint:true})
 if(!entry.isFile())throw invalid('原生工具不可用')
 return {requested:path,path:resolved,dev:String(entry.dev),ino:String(entry.ino),size:String(entry.size),modified:String(entry.mtimeNs)}
}
function nativeTask(config:ConnectionConfig):NativeBackupTask|undefined{
 return config.kind==='mysql'?'mysql-backup':config.kind==='mariadb'?'mariadb-backup':config.kind==='mongodb'?'mongo-backup':undefined
}
function backupOptions(task:NativeBackupTask,step:AutomationBackupStep):NativeBackupOptions{
 return normalizeNativeBackup(task,step.options??(task==='mongo-backup'?{kind:'mongo',gzip:false}:{kind:'sql',mode:'full',tables:[],triggers:true,routines:false,events:false,dropTable:false,gzip:false}))!
}
function backupStatic(step:AutomationBackupStep,config:ConnectionConfig){
 if(typeof step.database!=='string'||!step.database||/[\u0000-\u001f]/.test(step.database))throw invalid('备份数据库无效')
 if(config.kind==='clickhouse')throw invalid('ClickHouse 不支持定时本地备份，请使用服务器备份管理')
 const task=nativeTask(config)
 if(task){
  if(step.redisPattern!==undefined||config.kind!=='mongodb'&&step.entity!==undefined)throw invalid('备份范围与数据库类型不匹配')
  const options=backupOptions(task,step)
  const routed=config.ssh.enabled||config.proxy?.enabled
  const route=routed?{host:'127.0.0.1',port:1,...(config.kind==='mongodb'&&config.tls.enabled?{tlsVerified:true as const}:{})}:undefined
  // Pure argument planning only: no executable or database is contacted here.
  nativeToolCommand(task,config,step.database,step.entity,'credentials','output',route,options)
  return {task,options}
 }
 if(step.options!==undefined||step.entity!==undefined)throw invalid('此备份类型不接受原生工具选项或对象名称')
 if(config.kind==='sqlite'){
  if(step.database!=='main'||step.redisPattern!==undefined)throw invalid('SQLite 备份范围必须为 main')
 }else if(config.kind==='redis'){
  if(config.redisMode&&config.redisMode!=='standalone'||String(config.redisDb||0)!==step.database)throw invalid('Redis 备份仅支持独立节点的当前数据库')
  normalizeFileTransfer({direction:'export',database:step.database,entity:'keyspace',format:'jsonl',delimiter:',',redisPattern:step.redisPattern},'redis')
 }else throw invalid('不支持此数据库的定时备份')
 return undefined
}
type Translator=(key:string,values?:readonly unknown[])=>string
function connectionDetail(id:string,config:ConnectionConfig,t:Translator){
 const address=connectionDisplayEndpoint(config)
 const uriAddress=config.uri?mongoUriAddress(config.uri):undefined
 return `${id} · ${config.name} · ${databaseNames[config.kind]}\n${t('地址')}: ${uriAddress||(address.host+(address.port?':'+address.port:''))}\n${t('用户')}: ${config.uri?t('URI 中配置的身份'):config.username||t('默认身份')} · SSH: ${t(config.ssh.enabled?'启用':'关闭')} · TLS: ${t(config.tls.enabled?'启用':'关闭')} · ${t('代理')}: ${t(config.proxy?.enabled?'启用':'关闭')}${config.nodes?.length?'\n'+t('节点')+': '+config.nodes.map(node=>node.host+':'+node.port).join(', '):''}`
}

/** Only main can create an approval after its native review. This executor
 * accepts neither renderer session IDs nor arbitrary executable arguments. */
export class AutomationExecutor implements ExecutorContract {
 constructor(private readonly dependencies:AutomationExecutorDependencies){}
 private translate(key:string,values:readonly unknown[]=[]){
  return this.dependencies.translate?.(key,values)??key.replace(/\{(\d+)\}/g,(_match,index)=>String(values[Number(index)]??''))
 }
 private config(id:string,approval?:AutomationApproval){
  const config=structuredClone(this.dependencies.getConfig(id))
  if(approval&&approval.bindings['connection:'+id]!==configDigest(config))throw stale()
  return config
 }
 async review(task:AutomationTask):Promise<AutomationReview>{
  if(!task||typeof task.id!=='string'||!task.id||typeof task.revision!=='string'||!task.revision||!Array.isArray(task.steps)||!task.steps.length||new Set(task.steps.map(s=>s.id)).size!==task.steps.length)throw invalid()
  const configs=new Map(automationConnectionIds(task).map(id=>[id,this.config(id)]))
  const bindings:Record<string,string>={task:digest(definition(task)),revision:task.revision}
  for(const [id,config] of configs)bindings['connection:'+id]=configDigest(config)
  const t:Translator=(key,values)=>this.translate(key,values),field=(key:string,value:unknown)=>t(key)+': '+String(value)
  const schedule=task.schedule
  const timing=schedule.kind==='manual'?t('手动运行'):(schedule.kind==='interval'?t('每 {0} 分钟',[schedule.minutes]):field('Cron',schedule.expression)+' · '+field('时区',schedule.timezone))+'\n'+field('开始时间（UTC）',schedule.startAt===undefined?t('未设置'):new Date(schedule.startAt).toISOString())+'\n'+field('结束时间（UTC）',schedule.endAt===undefined?t('不设结束时间'):new Date(schedule.endAt).toISOString())
  const details=[[
   field('任务',task.name),field('版本',task.revision),field('调度',timing),
   field('失败处理',t(task.onError==='continue'?'可确定未写入的失败后继续；部分提交或结果不确定时停止':'停止后续步骤')),
   field('通知',t(task.notification==='none'?'不通知':task.notification==='failure'?'仅失败时通知':'每次运行后通知')),
  ].join('\n'),t('连接配置')+'\n'+[...configs].map(([id,config])=>connectionDetail(id,config,t)).join('\n\n')]
  for(const [index,step] of task.steps.entries()){
   const title=`${index+1}. ${step.name}`
   if(step.type==='sql'){
    const plan=planAutomationBatch(configs.get(step.connectionId)!.kind,step.request,step.write)
    details.push([title+' · '+t(step.write?'读写 SQL':'只读 SQL'),field('连接',step.connectionId),field('数据库',step.request.database),field('语句',plan.length)+' · '+field('写入语句',plan.filter(p=>p.write).length),t('SQL 全文')+':\n'+step.request.text,t('参数')+':\n'+JSON.stringify(step.request.parameters,null,2),t('每条语句独立执行；已提交的写入不会因后续失败而回滚。')].join('\n'))
   }else if(step.type==='backup'){
    const config=configs.get(step.connectionId)!,native=backupStatic(step,config)
    const directory=await directoryBinding(step.directory)
    bindings['directory:'+step.id]=digest(directory)
    let tool=t('内置备份')
    if(native){
     const name=nativeTasks[native.task].tool,path=this.dependencies.getToolPath(name)
     if(!path||!await this.dependencies.checkTool(name,path))throw invalid('请先配置可用的备份原生工具')
     bindings['tool:'+step.id]=digest(await toolBinding(path));tool=name+' · '+path
    }
    details.push([title+' · '+t('定时备份'),field('连接',step.connectionId),field('范围',step.database+(step.entity?'.'+step.entity:'')),field('目录',directory.path),field('工具',tool),field('选项',JSON.stringify(native?.options||{})),
     ...(native?.options.kind==='sql'&&!native.options.tables.length?[t('空表范围表示备份整个数据库，包括以后新增的对象。')]:[]),
     ...(native?.options.kind==='mongo'&&step.entity===undefined?[t('未指定集合表示备份整个数据库，包括以后新增的集合。')]:[]),
     ...(config.kind==='redis'?[field('SCAN 匹配',step.redisPattern),t('SCAN 存档不是一致性快照。')]:[]),
     t('每次创建独立私有目录和新文件，不覆盖或自动删除旧备份。')].join('\n'))
   }else if(step.type==='migration'){
    const request=normalizeMigrationRequest(step.request)
    if(!request.objects?.length)throw invalid('自动传输或同步必须指定固定对象范围')
    this.dependencies.migrations.validateRequest(request)
    details.push([title+' · '+t(request.mode==='schema'?'结构同步':'数据传输'),field('源',request.source.connectionId+' / '+request.source.database),field('目标',request.target.connectionId+' / '+request.target.database),field('对象',request.objects.join(', ')),field('模式',t(request.mode==='schema'?'仅结构':request.mode==='data'?'仅数据':'结构和数据'))+' · '+field('策略',t(migrationPolicyLabel(request.policy||'append',configs.get(request.target.connectionId)!.kind))),t('完整范围和映射')+':\n'+JSON.stringify(request,null,2),t('授权在固定对象范围内，按每次运行的新比较结果{0}。依赖不得扩大对象范围；需人工审核的结构会停止执行。',[t(request.mode==='schema'?'创建或修改结构':request.mode==='structure-data'?'创建或修改结构并传输数据':'传输当时的数据')])].join('\n'))
   }else if(step.type==='sync'){
    const requests=normalizeCompareBatch(step.requests)
    if(!step.kinds?.length||step.kinds.some(k=>!compareKinds.includes(k))||new Set(step.kinds).size!==step.kinds.length)throw invalid('请选择明确的数据同步类型')
    for(const request of requests){
     const a=configs.get(request.source.connectionId)!,b=configs.get(request.target.connectionId)!
     if(!comparePairSupported(a.kind,b.kind)||a.kind==='clickhouse')throw invalid('此数据库组合不支持自动写入同步')
    }
    details.push([title+' · '+t('数据同步'),t('对象范围')+':\n'+JSON.stringify(requests,null,2),field('插入源端新增记录',t(step.kinds.includes('source-only')?'允许':'不允许')),field('更新差异记录',t(step.kinds.includes('changed')?'允许':'不允许')),field('删除目标独有记录',t(step.kinds.includes('target-only')?'明确允许':'不允许')),t('授权同步未来每次比较在上述范围内产生的差异；每次写入仍检查原值与对象结构。')].join('\n'))
   }else throw invalid('不支持的自动任务步骤')
  }
  details.push(t('此授权仅适用于以上任务版本和连接配置。修改任务、连接、备份工具或目录后必须重新审阅。仅在应用运行时调度；不补跑已错过的周期，不自动重试写入。'))
  return {bindings,detail:details.join('\n\n')}
 }
 async validate(task:AutomationTask,approval:AutomationApproval):Promise<void>{
  if(!approval||approval.revision!==task.revision||!Number.isFinite(approval.approvedAt)||!approval.bindings)throw stale()
  const current=await this.review(task)
  if(stable(current.bindings)!==stable(approval.bindings))throw stale()
 }
 async execute(input:AutomationStep,context:RunContext):Promise<AutomationStepResult>{
  // Freeze caller-owned data before any await, then require exact membership
  // in the authorized task so an approved ID cannot substitute another step.
  const task=structuredClone(context.task),approval=structuredClone(context.approval),step=structuredClone(input)
  const run={...context,task,approval}
  checkAborted(context.signal)
  if(!task.steps.some(item=>item.id===step.id&&stable(item)===stable(step)))throw stale()
  await this.validate(task,approval)
  checkAborted(context.signal)
  if(step.type==='sql')return this.sql(step,run)
  if(step.type==='backup')return this.backup(step,run)
  if(step.type==='migration')return this.migration(step,run)
  return this.sync(step,run)
 }
 private async session<T>(connectionId:string,context:RunContext,work:(info:SessionInfo,config:ConnectionConfig)=>Promise<T>):Promise<T>{
  const config=this.config(connectionId,context.approval)
  checkAborted(context.signal)
  const info=await this.dependencies.sessions.connect(config,connectionId)
  let closing:Promise<void>|undefined
  const close=()=>closing??=this.dependencies.sessions.disconnect(info.id)
  const cancel=()=>{void close().catch(()=>{})}
  context.signal.addEventListener('abort',cancel,{once:true})
  try{checkAborted(context.signal);return await work(info,config)}
  finally{context.signal.removeEventListener('abort',cancel);await close()}
 }
 private async sql(step:AutomationSqlStep,context:RunContext):Promise<AutomationStepResult>{
  let attempted=false,completed=0,affectedRows=0,failed=0,firstError:string|undefined
  try{return await this.session(step.connectionId,context,async(info,config)=>{
   const plan=planAutomationBatch(config.kind,step.request,step.write)
   if(step.write)await this.dependencies.sessions.setWriteAccess(info.id,true)
   for(const item of plan){
    checkAborted(context.signal)
    if(item.write)attempted=true
    try{
     const result=await this.dependencies.sessions.execute(info.id,item.operation)
     if(result.disconnected)throw Error('SESSION_CLOSED: 自动任务连接已关闭')
     checkAborted(context.signal)
     completed++;affectedRows+=result.affectedRows||0
    }catch(error){
     if(!step.write&&step.request.continueOnError&&recoverableReadBatchError(error instanceof Error?error.message:'')){failed++;firstError??=safeFailure(error);continue}
     throw error
    }
   }
   return {state:failed?'failed':'completed',summary:failed?'部分只读语句执行失败':'SQL 执行完成',counts:{statements:plan.length,completed,failed,affectedRows},...(firstError?{error:firstError}:{})}
  })}catch(error){return {...outcomeError(error,context.signal,attempted),counts:{completed,failed:failed+1,affectedRows}}}
 }
 private async backup(step:AutomationBackupStep,context:RunContext):Promise<AutomationStepResult>{
  let directory:string|undefined,file:string|undefined,published=false,reference:AutomationStepResult['reference']
  try{return await this.session(step.connectionId,context,async(info,config)=>{
   const native=backupStatic(step,config),current=await directoryBinding(step.directory)
   if(digest(current)!==context.approval.bindings['directory:'+step.id])throw stale()
   const timestamp=new Date().toISOString().replace(/[-:]/g,'').replace(/\.\d{3}Z$/,'Z')
   directory=await mkdtemp(join(current.path,'ex-db-backup-'+timestamp+'-'))
   await chmod(directory,0o700)
   if(digest(await directoryBinding(step.directory))!==context.approval.bindings['directory:'+step.id])throw stale()
   const extension=native?nativeTasks[native.task].extension+(native.options.gzip?'.gz':''):config.kind==='sqlite'?'sqlite':'jsonl'
   file=join(directory,'backup.'+extension)
   const draft={kind:config.kind,connectionId:step.connectionId,sessionId:info.id,connectionName:info.name,host:info.displayHost,database:step.database,entity:step.entity,direction:'backup' as const,format:backupFormats[config.kind],file,options:native?.options,pattern:step.redisPattern}
   const counts=await recordedBackup<Record<string,number>>(this.dependencies.backupHistory,draft,async():Promise<{value:Record<string,number>;patch:Parameters<BackupHistory['update']>[1]}>=>{
    checkAborted(context.signal)
    await this.validate(context.task,context.approval)
    if(native){
     const tool=nativeTasks[native.task].tool,path=this.dependencies.getToolPath(tool)
     if(!path||digest(await toolBinding(path))!==context.approval.bindings['tool:'+step.id])throw stale()
     const review=await this.dependencies.sessions.routedExternal(info.id,false,(active,signal,route)=>(this.dependencies.runNativeTool||runNativeTool)(path,native.task,active,step.database,step.entity,file!,AbortSignal.any([signal,context.signal]),route,native.options))
     published=true
     return {value:{bytes:review?.bytes||0},patch:{review}}
    }
    if(config.kind==='sqlite'){
     const temp=join(directory!,'snapshot.sqlite')
     await this.dependencies.sessions.backupSqlite(info.id,temp)
     checkAborted(context.signal);await chmod(temp,0o600)
     const review=await reviewNativeInput(temp,context.signal)
     await publishNewFile(temp,file!,context.signal);published=true
     await rm(temp)
     return {value:{bytes:review.bytes},patch:{review}}
    }
    const plan=normalizeFileTransfer({direction:'export',database:step.database,entity:'keyspace',format:'jsonl',delimiter:',',redisPattern:step.redisPattern},'redis')
    const job:FileTransferJob={id:randomUUID(),direction:'export',state:'running',file:'backup.jsonl',read:0,committed:0,skipped:0,bytes:0}
    await this.dependencies.sessions.external(info.id,false,(active,signal)=>(this.dependencies.transferRedisArchive||transferRedisArchive)(active,plan,file!,undefined,job,AbortSignal.any([signal,context.signal]),()=>{},()=>{}))
    published=true
    const review=await reviewNativeInput(file!,context.signal,undefined,true)
    return {value:{bytes:review.bytes,read:job.read,committed:job.committed,skipped:job.skipped},patch:{review,read:job.read,committed:job.committed,skipped:job.skipped}}
   })
   const record=this.dependencies.backupHistory.list().find(item=>item.file===file&&item.sessionId===info.id)
   if(record)reference={kind:'backup',id:record.id}
   return {state:'completed',summary:'已创建新备份文件',counts,reference}
  })}catch(error){
   let record:ReturnType<BackupHistory['list']>[number]|undefined
   try{record=file?this.dependencies.backupHistory.list().find(item=>item.file===file):undefined}catch{}
   if(record)reference={kind:'backup',id:record.id}
   return {...outcomeError(error,context.signal,published),reference}
  }finally{
   // Preserve any published artifact even when terminal history persistence
   // fails. Empty failed-run directories can be safely removed.
   if(directory&&file&&!published){
    try{await stat(file)}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')await rm(directory,{recursive:true,force:true}).catch(()=>{})}
   }else if(directory&&!file)await rm(directory,{recursive:true,force:true}).catch(()=>{})
  }
 }
 private async migration(step:AutomationMigrationStep,context:RunContext):Promise<AutomationStepResult>{
  const owner=allocateOwner(),service=this.dependencies.migrations
  const cancel=()=>service.cancelOwner(owner)
  context.signal.addEventListener('abort',cancel,{once:true})
  let started:MigrationJob|undefined
  try{
   checkAborted(context.signal)
   const request=normalizeMigrationRequest(step.request),approved=new Set(request.objects)
   if(!approved.size)throw invalid('自动任务必须指定固定对象范围')
   const plan=await service.preview(owner,request)
   checkAborted(context.signal)
   const selected=[] as string[]
   for(const entry of plan.steps){
    const target=request.mappings?.find(m=>m.source===entry.name)?.target??entry.name
    if(!approved.has(entry.name)||(entry.targetName??entry.name)!==target)throw invalid('依赖或映射超出已授权对象范围')
    if(entry.action==='same')continue
    if(!entry.executable||entry.action==='review'||entry.action==='target-only')throw invalid('当前对象需要人工审核，自动任务已停止')
    selected.push(entry.id)
   }
   if(!selected.length)return {state:'completed',summary:'结构没有需要执行的变化',counts:{objects:0,committed:0}}
   service.confirmation(owner,plan.id,selected)
   await this.validate(context.task,context.approval)
   checkAborted(context.signal)
   started=service.start(owner,plan.id,selected)
   const job=await service.wait(owner,started.id)
   // A zero-row replace may still have cleared the target. Completed objects
   // therefore count as committed effects even when rowsCommitted is zero.
   // A terminal child-history error also stops the outer pipeline.
   const uncertain=job.state==='uncertain'||job.state==='completed'&&!!job.error||job.state!=='completed'&&(job.rowsCommitted>0||job.created.length>0||job.rowsPending>0||job.completed.length>0)
   const state=uncertain?'uncertain':job.state==='running'?'uncertain':job.state
   return {state,summary:state==='completed'?'迁移步骤完成':state==='uncertain'?'目标可能已部分修改，请核对后再运行':'迁移步骤未完成',counts:{objects:job.total,completed:job.completed.length,created:job.created.length,read:job.rowsRead,committed:job.rowsCommitted,pending:job.rowsPending},reference:{kind:'migration',id:job.id},...(job.error?{error:safeFailure(Error(job.error))}:{})}
  }catch(error){return {...outcomeError(error,context.signal,!!started),...(started?{reference:{kind:'migration' as const,id:started.id}}:{})}}
  finally{context.signal.removeEventListener('abort',cancel);await service.closeOwner(owner)}
 }
 private async sync(step:AutomationSyncStep,context:RunContext):Promise<AutomationStepResult>{
  const owner=allocateOwner(),service=this.dependencies.comparisons
  const cancel=()=>service.cancelOwner(owner)
  context.signal.addEventListener('abort',cancel,{once:true})
  let startedId:string|undefined
  try{
   checkAborted(context.signal)
   service.startBatch(owner,step.requests)
   const jobs=await service.wait(owner)
   checkAborted(context.signal)
   if(jobs.some(job=>job.state!=='completed'))throw Error('DATA_COMPARE: 数据比较未完成')
   const changed=jobs.filter(job=>step.kinds.some(kind=>job.counts[kind==='source-only'?'sourceOnly':kind==='target-only'?'targetOnly':'changed']>0))
   if(!changed.length)return {state:'completed',summary:'没有需要同步的数据差异',counts:{objects:jobs.length,committed:0}}
   const plan=service.prepare(owner,{selections:changed.map(job=>({comparisonId:job.id,kinds:step.kinds}))})
   if(!plan.writable)throw invalid('当前对象仅支持人工审核，不能自动同步')
   service.confirmation(owner,plan.id)
   await this.validate(context.task,context.approval)
   checkAborted(context.signal)
   startedId=service.apply(owner,plan.id).id
   const job=await service.waitSync(owner,startedId)
   const uncertain=job.state==='partial'||job.state==='uncertain'||job.state==='completed'&&!!job.error||job.state!=='completed'&&(job.committed>0||job.pending>0)
   const state=uncertain||job.state==='running'?'uncertain':job.state==='partial'?'uncertain':job.state
   return {state,summary:state==='completed'?'数据同步完成':state==='uncertain'?'目标可能已部分修改，请核对后再运行':'数据同步未完成',counts:{objects:job.objects.length,total:job.total,committed:job.committed,pending:job.pending},reference:{kind:'sync',id:job.id},...(job.error?{error:safeFailure(Error(job.error))}:{})}
  }catch(error){return {...outcomeError(error,context.signal,!!startedId),...(startedId?{reference:{kind:'sync' as const,id:startedId}}:{})}}
  finally{context.signal.removeEventListener('abort',cancel);await service.closeOwner(owner)}
 }
}
