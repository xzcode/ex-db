import assert from 'node:assert/strict'
import test from 'node:test'
import {AutomationService} from '../src/main/automation/service'
import {automationSchedulePreview,nextAutomationTime,validateAutomationSchedule} from '../src/main/automation/schedule'
import {normalizeAutomationState,type AutomationState} from '../src/main/automation/store'
import {normalizeAutomationInput,type AutomationExecutor,type AutomationStep,type AutomationTask,type AutomationTaskInput} from '../src/shared/automation'

const origin=Date.parse('2026-12-17T00:00:00Z')
const completed={state:'completed' as const,summary:'完成',counts:{statements:1}}
function deferred<T=void>(){let resolve!:(value:T|PromiseLike<T>)=>void;const promise=new Promise<T>(done=>{resolve=done});return {promise,resolve}}
const step=(id='first',write=false):AutomationStep=>({id,name:id,type:'sql',connectionId:'connection-a',write,request:{database:'app',text:write?'INSERT INTO items VALUES (1)':'SELECT 1',parameters:[],limit:100}})
const definition=(changes:Partial<AutomationTaskInput>={}):AutomationTaskInput=>({name:'Nightly maintenance',schedule:{kind:'manual'},steps:[step()],onError:'stop',notification:'none',...changes})
function edit(task:AutomationTask,changes:Partial<AutomationTaskInput>={}):AutomationTaskInput{
 return {id:task.id,revision:task.revision,name:task.name,schedule:task.schedule,steps:task.steps,onError:task.onError,notification:task.notification,...changes}
}
async function fixture(options:{initial?:AutomationState;execute?:AutomationExecutor['execute'];notify?:(task:AutomationTask,run:Awaited<ReturnType<AutomationService['wait']>>)=>void|Promise<void>}={}){
 let disk=options.initial?structuredClone(options.initial):undefined,clock=origin,binding='server-a'
 const called:string[]=[],notifications:string[]=[]
 let beforeWrite:((state:AutomationState)=>void|Promise<void>)|undefined
 const io={read:async()=>structuredClone(disk),write:async(state:AutomationState)=>{await beforeWrite?.(state);disk=structuredClone(state)}}
 const executor:AutomationExecutor={
  review:async task=>({bindings:{server:binding,definition:task.revision},detail:'Native review'}),
  validate:async(task,approval)=>{if(approval.revision!==task.revision||approval.bindings.server!==binding||approval.bindings.definition!==task.revision)throw Error('AUTOMATION_AUTHORIZATION: changed')},
  execute:async(s,c)=>{called.push(s.id);assert.equal(disk?.runs.find(r=>r.id===c.runId)?.steps.find(x=>x.id===s.id)?.state,'running','the running checkpoint must be durable before dispatch');return options.execute?options.execute(s,c):completed}
 }
 const service=new AutomationService(io,executor,{now:()=>clock,notify:async(task,run)=>{notifications.push(run.state);await options.notify?.(task,run)}})
 await service.init()
 return {service,io,executor,called,notifications,get disk(){return structuredClone(disk!)},get clock(){return clock},set clock(value:number){clock=value},set binding(value:string){binding=value},set beforeWrite(value:((state:AutomationState)=>void|Promise<void>)|undefined){beforeWrite=value}}
}
async function approved(f:Awaited<ReturnType<typeof fixture>>,input=definition()){
 const saved=await f.service.save(input),review=await f.service.review(saved.id,saved.revision)
 return f.service.authorize(saved.id,saved.revision,review)
}

test('B13 validates exact task shapes, fixed scopes and typed parameters before storing',()=>{
 const input=definition()
 assert.deepEqual(normalizeAutomationInput(input),input)
 assert.throws(()=>normalizeAutomationInput({...input,authorized:true}))
 assert.throws(()=>normalizeAutomationInput({...input,steps:[{...step(),confirmed:true}]}))
 assert.throws(()=>normalizeAutomationInput({...input,steps:[{...step(),request:{...(step() as Extract<AutomationStep,{type:'sql'}>).request,password:'not allowed'}}]}))
 assert.throws(()=>normalizeAutomationInput({...input,steps:[step('same'),step('same')]}))
 assert.throws(()=>normalizeAutomationInput({...input,steps:[{...step(),write:true,request:{database:'app',text:'INSERT INTO x VALUES (?)',parameters:[{unsafe:true}],limit:100}}]}))
 assert.throws(()=>normalizeAutomationInput({...input,steps:[{id:'b',name:'Backup',type:'backup',connectionId:'connection-a',database:'app',directory:'relative/folder'}]}))
 const migration={id:'m',name:'Migration',type:'migration',request:{source:{connectionId:'connection-a',database:'app'},target:{connectionId:'connection-b',database:'app'},mode:'schema'}}
 assert.throws(()=>normalizeAutomationInput({...input,steps:[migration]}),/显式选择对象/)
 assert.throws(()=>normalizeAutomationInput({...input,steps:[{...migration,request:{...migration.request,objects:['items'],source:{...migration.request.source,password:'blocked'}}}]}))
 assert.throws(()=>normalizeAutomationInput({...input,steps:[{id:'shell',name:'Shell',type:'shell',command:'echo nope'}]}))
 assert.throws(()=>normalizeAutomationInput({...input,schedule:{kind:'interval',minutes:0}}))
 assert.throws(()=>normalizeAutomationInput({...input,schedule:{kind:'cron',expression:'0 0 2 * * *',timezone:'UTC'}}))
 assert.throws(()=>normalizeAutomationInput({...input,schedule:{kind:'cron',expression:'H * * * *',timezone:'UTC'}}))
 assert.throws(()=>normalizeAutomationInput({...input,id:'old-without-revision'}))
 assert.throws(()=>normalizeAutomationState({version:2,tasks:[],runs:[]}))
})

test('B13 schedule preview uses IANA wall time, DST, fixed interval anchors and end dates',()=>{
 const daily={kind:'cron' as const,expression:'0 2 * * *',timezone:'Asia/Kuala_Lumpur'}
 assert.equal(automationSchedulePreview(daily,origin)[0],Date.parse('2026-12-17T18:00:00Z'))
 const ny={kind:'cron' as const,expression:'0 9 * * *',timezone:'America/New_York'}
 assert.deepEqual(automationSchedulePreview(ny,Date.parse('2026-03-07T00:00:00Z')).slice(0,2),[Date.parse('2026-03-07T14:00:00Z'),Date.parse('2026-03-08T13:00:00Z')])
 assert.deepEqual(automationSchedulePreview(ny,Date.parse('2026-10-31T00:00:00Z')).slice(0,2),[Date.parse('2026-10-31T13:00:00Z'),Date.parse('2026-11-01T14:00:00Z')])
 assert.equal(automationSchedulePreview({kind:'cron',expression:'0 9 * * THU',timezone:'UTC'},Date.parse('2026-12-16T12:00:00Z'))[0],Date.parse('2026-12-17T09:00:00Z'))
 assert.equal(nextAutomationTime({kind:'interval',minutes:5},origin+13*60000,origin),origin+15*60000)
 assert.deepEqual(automationSchedulePreview({kind:'interval',minutes:5,startAt:origin+60000,endAt:origin+7*60000},origin),[origin+60000,origin+6*60000])
 assert.deepEqual(automationSchedulePreview({kind:'manual'},origin),[])
 assert.throws(()=>validateAutomationSchedule({kind:'cron',expression:'0 2 * * *',timezone:'Mars/Olympus'}))
 assert.throws(()=>validateAutomationSchedule({kind:'cron',expression:'0 0 31 2 *',timezone:'UTC'}))
})

test('B13 native reviews are single-use capabilities bound to revision and current settings',async()=>{
 const f=await fixture()
 try{
  const saved=await f.service.save(definition()),review=await f.service.review(saved.id,saved.revision)
  await assert.rejects(f.service.authorize(saved.id,saved.revision,structuredClone(review)),/AUTOMATION_AUTHORIZATION/)
  review.bindings.server='tampered'
  await assert.rejects(f.service.authorize(saved.id,saved.revision,review),/AUTOMATION_AUTHORIZATION/)
  const oldReview=await f.service.review(saved.id,saved.revision)
  const updated=await f.service.save(edit(saved,{name:'Changed'}))
  await assert.rejects(f.service.authorize(saved.id,saved.revision,oldReview),/AUTOMATION_STALE/)
  const changedReview=await f.service.review(updated.id,updated.revision)
  f.binding='server-b'
  await assert.rejects(f.service.authorize(updated.id,updated.revision,changedReview),/AUTOMATION_AUTHORIZATION/)
  const goodReview=await f.service.review(updated.id,updated.revision)
  const task=await f.service.authorize(updated.id,updated.revision,goodReview)
  assert.equal(task.authorized,true)
  await assert.rejects(f.service.authorize(updated.id,updated.revision,goodReview),/AUTOMATION_AUTHORIZATION/)
  const edited=await f.service.save(edit(task,{notification:'all'}))
  assert.equal(edited.authorized,false);assert.equal(edited.enabled,false)
  assert.notEqual(edited.revision,task.revision)
  assert.deepEqual(f.called,[])
 }finally{await f.service.close()}
})

test('B13 concurrent manual launches claim once, wait for completion and protect active definitions',async()=>{
 const entered=deferred(),release=deferred()
 const f=await fixture({execute:async(s)=>{if(s.id==='first'){entered.resolve();await release.promise}return completed}})
 try{
  const task=await approved(f,definition({steps:[step('first'),step('second')]}))
  const launches=await Promise.allSettled([f.service.run(task.id,task.revision),f.service.run(task.id,task.revision)])
  assert.equal(launches.filter(r=>r.status==='fulfilled').length,1)
  const started=launches.find(r=>r.status==='fulfilled')!
  assert.equal(started.status,'fulfilled')
  if(started.status!=='fulfilled')return
  await entered.promise
  assert.deepEqual(f.called,['first'])
  await assert.rejects(f.service.save(edit(task)),/AUTOMATION_BUSY/)
  await assert.rejects(f.service.remove(task.id,task.revision),/AUTOMATION_BUSY/)
  let finished=false
  const waiting=f.service.wait(started.value.id).then(value=>{finished=true;return value})
  await Promise.resolve();assert.equal(finished,false)
  release.resolve()
  const result=await waiting
  assert.equal(result.state,'completed');assert.deepEqual(f.called,['first','second'])
  assert.deepEqual(result.steps.map(s=>s.state),['completed','completed'])
  assert.equal(f.service.get(task.id).runningId,undefined)
 }finally{release.resolve();await f.service.close()}
})

test('B13 schedules never overlap a task or replay after a clock rollback',async()=>{
 const entered=deferred(),release=deferred()
 const f=await fixture({execute:async()=>{entered.resolve();await release.promise;return completed}})
 try{
  let task=await approved(f,definition({schedule:{kind:'interval',minutes:1}}))
  task=await f.service.setEnabled(task.id,task.revision,true)
  f.clock=task.nextRunAt!
  await Promise.all([f.service.tick(),f.service.tick()]);await entered.promise
  const running=f.service.get(task.id).runningId!
  assert.equal(f.called.length,1)
  f.clock+=60000;await f.service.tick()
  assert.equal(f.service.get(task.id).runningId,running)
  assert.equal(f.service.history(task.id).items.filter(r=>r.state==='skipped').length,1)
  assert.match(f.service.history(task.id).items.find(r=>r.state==='skipped')!.error!,/OVERLAP/)
  release.resolve();assert.equal((await f.service.wait(running)).state,'completed')
  const next=f.service.get(task.id).nextRunAt!
  f.clock=origin+30000;await f.service.tick()
  assert.equal(f.called.length,1);assert.equal(f.service.get(task.id).nextRunAt,next)
 }finally{release.resolve();await f.service.close()}
})

test('B13 misses are coalesced into one skipped record; restart does not catch up work',async()=>{
 const f=await fixture()
 let restart:AutomationService|undefined
 try{
  let task=await approved(f,definition({schedule:{kind:'interval',minutes:1}}))
  task=await f.service.setEnabled(task.id,task.revision,true)
  f.clock=task.nextRunAt!+10*60000
  await f.service.tick();await f.service.tick()
  assert.deepEqual(f.called,[])
  assert.equal(f.service.history(task.id).total,1)
  assert.equal(f.service.history(task.id).items[0]!.state,'skipped')
  assert(f.service.get(task.id).nextRunAt!>f.clock)
  const copy=f.disk;let restarted=copy
  const now=f.clock+24*60*60000
  restart=new AutomationService({read:async()=>restarted,write:async state=>{restarted=structuredClone(state)}},f.executor,{now:()=>now})
  await restart.init()
  assert.equal(restart.history(task.id).total,2)
  assert.equal(restart.history(task.id).items[0]!.state,'skipped')
  assert(restart.get(task.id).nextRunAt!>now)
  assert.deepEqual(f.called,[])
 }finally{await restart?.close();await f.service.close()}
})

test('B13 interrupted checkpoints become uncertain and revoke schedules on startup',async()=>{
 const entered=deferred(),release=deferred()
 const f=await fixture({execute:async()=>{entered.resolve();await release.promise;return completed}})
 let restart:AutomationService|undefined
 try{
  let task=await approved(f,definition({schedule:{kind:'interval',minutes:1},steps:[step('write',true)]}))
  task=await f.service.setEnabled(task.id,task.revision,true)
  const running=await f.service.run(task.id,task.revision);await entered.promise
  let checkpoint=f.disk
  restart=new AutomationService({read:async()=>checkpoint,write:async state=>{checkpoint=structuredClone(state)}},f.executor,{now:()=>f.clock+120000})
  await restart.init()
  const stopped=restart.get(task.id),result=restart.history(task.id).items[0]!
  assert.equal(result.id,running.id);assert.equal(result.state,'uncertain');assert.equal(result.steps[0]!.state,'uncertain')
  assert.equal(stopped.enabled,false);assert.equal(stopped.authorized,false);assert.equal(stopped.runningId,undefined)
  assert.match(stopped.pauseReason!,/INTERRUPTED/)
  await restart.tick();assert.equal(f.called.length,1)
  assert.equal(checkpoint.runs[0]!.state,'uncertain')
 }finally{release.resolve();await f.service.close();await restart?.close()}
})

test('B13 connection invalidation cancels an active run and prevents later steps',async()=>{
 const entered=deferred()
 const f=await fixture({execute:async(_s,context)=>{entered.resolve();await new Promise<void>(resolve=>context.signal.addEventListener('abort',()=>resolve(),{once:true}));return {state:'cancelled',summary:'Cancelled before changes'}}})
 try{
  const task=await approved(f,definition({steps:[step('first'),step('second')]}))
  const run=await f.service.run(task.id,task.revision);await entered.promise
  await f.service.invalidateConnection('connection-a')
  assert.equal((await f.service.wait(run.id)).state,'cancelled')
  assert.deepEqual(f.called,['first'])
  assert.equal(f.service.get(task.id).authorized,false)
  assert.equal(f.service.get(task.id).enabled,false)
 }finally{await f.service.close()}
})

test('B13 revocation during checkpoint flush cannot dispatch through the claim/launch gap',async()=>{
 const f=await fixture()
 let invalidating:Promise<void>|undefined,once=false
 try{
  const task=await approved(f)
  f.beforeWrite=state=>{
   if(!once&&state.runs.some(r=>r.state==='running')){once=true;invalidating=f.service.invalidateAll()}
  }
  const run=await f.service.run(task.id,task.revision)
  await invalidating
  assert.equal((await f.service.wait(run.id)).state,'cancelled')
  assert.deepEqual(f.called,[])
  assert.equal(f.service.get(task.id).authorized,false)
 }finally{await f.service.close()}
})

test('B13 revocation while a manual claim validates cannot adopt the revoked generation',async()=>{
 const f=await fixture(),entered=deferred(),release=deferred()
 try{
  const task=await approved(f),validate=f.executor.validate
  f.executor.validate=async(t,a)=>{await validate(t,a);entered.resolve();await release.promise}
  const starting=f.service.run(task.id,task.revision)
  await entered.promise
  const invalidating=f.service.invalidateAll()
  release.resolve()
  await assert.rejects(starting,/AUTOMATION_AUTHORIZATION/)
  await invalidating
  assert.deepEqual(f.called,[])
  assert.equal(f.service.get(task.id).authorized,false)
  assert.equal(f.service.history().total,0)
 }finally{release.resolve();await f.service.close()}
})

test('B13 journal failure before dispatch stops work; failure after work prevents the next step',async()=>{
 const before=await fixture()
 try{
  const task=await approved(before)
  before.beforeWrite=state=>{if(state.runs.length)throw Error('disk full')}
  await assert.rejects(before.service.run(task.id,task.revision),/AUTOMATION_STORAGE/)
  assert.deepEqual(before.called,[])
  assert.equal(before.service.get(task.id).authorized,false)
  assert.throws(()=>before.service.run(task.id,task.revision),/AUTOMATION_STORAGE/)
 }finally{await before.service.close()}
 const after=await fixture()
 try{
  const task=await approved(after,definition({steps:[step('write',true),step('must-not-run',true)]}))
  after.beforeWrite=state=>{if(state.runs[0]?.steps[0]?.state==='completed')throw Error('disk full after SQL')}
  const started=await after.service.run(task.id,task.revision)
  const result=await after.service.wait(started.id)
  assert.equal(result.state,'uncertain');assert.deepEqual(after.called,['write'])
  assert.equal(after.disk.runs[0]!.state,'running')
  assert.equal(after.disk.runs[0]!.steps[0]!.state,'running')
  assert.equal(after.service.get(task.id).authorized,false)
  // A failed cleanup attempt must not erase the in-memory uncertain outcome.
  after.beforeWrite=()=>{throw Error('still full')}
  await assert.rejects(after.service.clearHistory(),/AUTOMATION_STORAGE/)
  assert.equal(after.service.history().items[0]!.state,'uncertain')
 }finally{await after.service.close()}
})

test('B13 partial pipelines ignore continue policy, pause, and keep secrets out of history',async()=>{
 const f=await fixture({execute:async s=>{if(s.id==='read-fails')throw Error('SECRET_PASSWORD: SQL includes private-value');return completed}})
 try{
  let task=await approved(f,definition({steps:[step('write',true),step('read-fails'),step('must-not-run',true)],onError:'continue',notification:'failure',schedule:{kind:'interval',minutes:1}}))
  task=await f.service.setEnabled(task.id,task.revision,true)
  const started=await f.service.run(task.id,task.revision),result=await f.service.wait(started.id)
  assert.equal(result.state,'uncertain');assert.deepEqual(f.called,['write','read-fails'])
  assert.equal(result.steps[1]!.error,'AUTOMATION_STEP_FAILED')
  assert.equal(result.steps[2]!.state,'skipped')
  assert.equal(f.service.get(task.id).enabled,false);assert.equal(f.service.get(task.id).authorized,false)
  assert(!JSON.stringify(f.service.history()).includes('SECRET_PASSWORD'))
  assert(!JSON.stringify(f.service.history()).includes('private-value'))
  assert(!JSON.stringify(f.service.history()).includes('INSERT INTO'))
  assert.deepEqual(f.notifications,['uncertain'])
  f.clock+=600000;await f.service.tick();assert.equal(f.called.length,2)
 }finally{await f.service.close()}
})

test('B13 harmless failures can continue while notifications never change execution state',async()=>{
 const f=await fixture({execute:async s=>s.id==='fails'?{state:'failed',summary:'Read did not complete',error:'DATABASE_ERROR: redacted'}:completed,notify:async()=>{throw Error('desktop notifications unavailable')}})
 try{
  const task=await approved(f,definition({steps:[step('fails'),step('continues')],onError:'continue',notification:'all'}))
  const started=await f.service.run(task.id,task.revision),result=await f.service.wait(started.id)
  assert.equal(result.state,'failed');assert.deepEqual(f.called,['fails','continues'])
  assert.equal(f.service.get(task.id).authorized,true)
  assert.deepEqual(f.notifications,['failed'])
  await f.service.clearHistory(task.id);assert.equal(f.service.history(task.id).total,0)
 }finally{await f.service.close()}
})

test('B13 scheduled authorization failures notify only after durable history and honor notification policy',async()=>{
 const observed:{name:string;state:string;persisted:string|undefined;journal:string}[]=[]
 let f!:Awaited<ReturnType<typeof fixture>>
 f=await fixture({notify:async(task,run)=>{
  observed.push({name:task.name,state:run.state,persisted:f.disk.runs.find(r=>r.id===run.id)?.state,journal:JSON.stringify(run)})
  throw Error('desktop notifications unavailable')
 }})
 try{
  for(const notification of ['failure','all','none'] as const){
   const query=step() as Extract<AutomationStep,{type:'sql'}>
   query.request.text='SELECT ?';query.request.parameters=['private-notification-value']
   const task=await approved(f,definition({name:notification,notification,schedule:{kind:'interval',minutes:1},steps:[query]}))
   await f.service.setEnabled(task.id,task.revision,true)
  }
  f.binding='server-changed';f.clock+=60000
  await f.service.tick()
  assert.deepEqual(f.called,[])
  assert.deepEqual(observed.map(r=>r.name).sort(),['all','failure'])
  assert(observed.every(r=>r.state==='failed'&&r.persisted==='failed'))
  assert(!JSON.stringify(observed).includes('SELECT ?'))
  assert(!JSON.stringify(observed).includes('private-notification-value'))
  assert.equal(f.service.history().items.filter(r=>r.state==='failed').length,3)
  assert(f.service.list().every(t=>!t.enabled&&!t.authorized))
 }finally{await f.service.close()}
 const failedStore=await fixture()
 try{
  const task=await approved(failedStore,definition({notification:'failure',schedule:{kind:'interval',minutes:1}}))
  await failedStore.service.setEnabled(task.id,task.revision,true)
  failedStore.beforeWrite=state=>{if(state.runs.some(r=>r.state==='failed'))throw Error('disk full')}
  failedStore.binding='server-changed';failedStore.clock+=60000
  await assert.rejects(failedStore.service.tick(),/AUTOMATION_STORAGE/)
  assert.deepEqual(failedStore.notifications,[])
  assert.deepEqual(failedStore.called,[])
 }finally{await failedStore.service.close()}
})

test('B13 close waits for cancellation cleanup and never reuses a mutable task input',async()=>{
 const entered=deferred(),released=deferred()
 let observed=''
 const f=await fixture({execute:async(s,context)=>{
  observed=(s as Extract<AutomationStep,{type:'sql'}>).request.text;entered.resolve()
  await new Promise<void>(resolve=>context.signal.addEventListener('abort',()=>resolve(),{once:true}))
  released.resolve();return {state:'cancelled',summary:'Stopped'}
 }})
 const input=definition(),task=await approved(f,input)
 ;(input.steps[0] as Extract<AutomationStep,{type:'sql'}>).request.text='mutated after approval'
 const run=await f.service.run(task.id,task.revision);await entered.promise
 await f.service.clearHistory();assert.equal(f.service.history().items[0]!.id,run.id)
 await f.service.close();await released.promise
 assert.equal(observed,'SELECT 1')
 assert.equal((await f.service.wait(run.id)).state,'cancelled')
 assert.throws(()=>f.service.run(task.id,task.revision),/AUTOMATION_CLOSED/)
})
