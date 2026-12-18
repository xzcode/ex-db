import {expect,test,type Locator,type Page} from '@playwright/test'

test.use({locale:'zh-CN'})

async function installAutomationBridge(page:Page,options:{locale?:string;theme?:'light'|'dark'}={}){
 await page.addInitScript(options=>{
  localStorage.setItem('dbex.language',options.locale||'zh-CN')
  localStorage.setItem('dbex.preferences.v1',JSON.stringify({startup:'empty',theme:options.theme||'light',language:options.locale||'zh-CN'}))
  const connections=[
   {id:'source',name:'Source MySQL',kind:'mysql',host:'127.0.0.1',port:3306,sshEnabled:false,tlsEnabled:false},
   {id:'target',name:'Target MySQL',kind:'mysql',host:'127.0.0.2',port:3306,sshEnabled:false,tlsEnabled:false},
   {id:'redis',name:'Redis Archive',kind:'redis',host:'127.0.0.1',port:6379,sshEnabled:false,tlsEnabled:false},
  ]
  const calls:any[]=[],tasks:any[]=[],runs:any[]=[]
  const template={id:'mapped-copy',name:'Filtered customer copy',updatedAt:new Date().toISOString(),request:{source:{connectionId:'source',database:'app'},target:{connectionId:'target',database:'archive'},mode:'data',policy:'append',objects:['customers'],mappings:[{source:'customers',target:'customers_copy',fields:[{source:'id',target:'customer_id',conversion:'integer'},{source:'name',target:'name',conversion:'text'}],predicate:{text:'id > ?',parameters:[5]}}]}}
  const preset={id:'compare-preset',name:'Customer synchronization',updatedAt:new Date().toISOString(),requests:[{source:{connectionId:'source',database:'app',entity:'customers'},target:{connectionId:'target',database:'archive',entity:'customers_copy'},keys:['id']}]}
  const copy=(value:any)=>structuredClone(value)
  const current=(id:string,revision:string)=>{const value=tasks.find(task=>task.id===id);if(!value||value.revision!==revision)throw Error('AUTOMATION: 任务已在其他窗口修改，请重新载入');return value}
  ;(window as any).__automationCalls=calls
  ;(window as any).__automationTasks=tasks
  ;(window as any).__automationRuns=runs
  ;(window as any).__finishAutomation=(state='completed')=>{const run=runs.find(value=>value.state==='running');if(!run)return;run.state=state;run.endedAt=Date.now();run.steps.forEach((step:any)=>Object.assign(step,{state,endedAt:Date.now(),summary:'执行完成',counts:{rowsRead:12},reference:step.type==='backup'?{kind:'backup',id:'backup-record-1'}:undefined}));const task=tasks.find(task=>task.id===run.taskId);delete task.runningId;task.lastState=state;if(state==='failed'||state==='uncertain'){task.enabled=false;task.authorized=false;task.pauseReason='写入需要复核并重新授权'}}
  ;(window as any).dbex={
   windowChrome:'native',workspaceWindowId:'primary',async getSystemLanguage(){return options.locale||'zh-CN'},async setLocale(){},async restoreWorkspaceWindows(){},async listConnections(){return copy(connections)},
   async listMigrationTemplates(){return [copy(template)]},async listComparePresets(){return [copy(preset)]},
   automation:{
    async list(){return copy(tasks)},
    async save(input:any){calls.push({action:'save',input:copy(input)});if(!input.steps.length||input.steps.some((step:any)=>step.type==='sql'&&step.request.limit>500))throw Error('AUTOMATION: SQL 任务参数无效');const previous=input.id?current(input.id,input.revision):undefined;if(previous?.runningId)throw Error('AUTOMATION: 运行中不能编辑');const value={...copy(input),id:previous?.id||crypto.randomUUID(),revision:crypto.randomUUID(),createdAt:previous?.createdAt||Date.now(),updatedAt:Date.now(),enabled:false,authorized:false};if(previous)tasks.splice(tasks.indexOf(previous),1,value);else tasks.push(value);return copy(value)},
    async remove(id:string,revision:string){calls.push({action:'remove',id,revision});const task=current(id,revision);tasks.splice(tasks.indexOf(task),1)},
    async authorize(id:string,revision:string){calls.push({action:'authorize',id,revision});const value=current(id,revision);value.authorized=true;value.authorizedAt=Date.now();return copy(value)},
    async setEnabled(id:string,revision:string,enabled:boolean){calls.push({action:'setEnabled',id,revision,enabled});const value=current(id,revision);if(!value.authorized)throw Error('AUTOMATION: 请先授权');value.enabled=enabled;value.nextRunAt=enabled?Date.now()+3600000:undefined;return copy(value)},
    async run(id:string,revision:string){calls.push({action:'run',id,revision});const task=current(id,revision);if(!task.authorized)throw Error('AUTOMATION: 请先授权');const run={id:crypto.randomUUID(),taskId:id,taskName:task.name,revision,trigger:'manual',state:'running',startedAt:Date.now(),steps:task.steps.map((step:any,index:number)=>({id:step.id,name:step.name,type:step.type,state:index===0?'running':'pending',startedAt:index===0?Date.now():undefined}))};runs.unshift(run);task.runningId=run.id;task.lastRunAt=run.startedAt;task.lastState='running';return copy(run)},
    async cancel(id:string){calls.push({action:'cancel',id});const run=runs.find(run=>run.id===id);run.state='cancelled';run.endedAt=Date.now();run.steps.forEach((step:any)=>step.state='cancelled');const task=tasks.find(task=>task.id===run.taskId);delete task.runningId;task.lastState='cancelled'},
    async history(taskId?:string,offset=0,limit=50){const selected=runs.filter(run=>!taskId||run.taskId===taskId);return {items:copy(selected.slice(offset,offset+limit)),total:selected.length,offset,limit}},
    async clearHistory(taskId?:string){calls.push({action:'clearHistory',taskId});for(let i=runs.length-1;i>=0;i--)if((!taskId||runs[i].taskId===taskId)&&runs[i].state!=='running')runs.splice(i,1)},
    async preview(schedule:any){calls.push({action:'preview',schedule:copy(schedule)});if(schedule.kind==='cron'&&(schedule.expression.trim().split(/\s+/).length!==5||schedule.expression==='bad cron'||schedule.timezone==='Invalid/Zone'))throw Error('AUTOMATION: Cron 表达式或 IANA 时区无效');if(schedule.kind==='interval'&&(!Number.isInteger(schedule.minutes)||schedule.minutes<1))throw Error('AUTOMATION: 间隔必须为正整数分钟');return schedule.kind==='manual'?[]:Array.from({length:5},(_,index)=>Date.now()+(index+1)*3600000)},
    async pickDirectory(){calls.push({action:'pickDirectory'});return '/backups/ex-db'},
    async queries(connectionId:string,database:string){calls.push({action:'queries',connectionId,database});return [{id:'saved-query',name:'Customer count',mode:'sql',kind:'mysql',connectionId,database,text:'SELECT COUNT(*) FROM customers WHERE id > ?',parameters:'[5]',createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),revision:'query-r1'}]},
   },
  }
 },options)
}
async function openCenter(page:Page,name='自动化中心'){
 await page.goto('/')
 await page.getByRole('button',{name,exact:true}).click()
 const center=page.getByRole('dialog',{name,exact:true})
 await expect(center).toBeVisible()
 await expect(center.getByRole('button',{name:name==='Automation center'?'New task':name==='自動化中心'?'新增工作':'新建任务',exact:true}).first()).toBeEnabled()
 return center
}
async function addStep(page:Page,center:Locator,label:string){await center.getByRole('button',{name:'添加步骤',exact:true}).click();await page.getByRole('menuitem',{name:label,exact:true}).click()}
async function sqlTask(page:Page,center:Locator){await center.getByRole('button',{name:'新建任务',exact:true}).first().click();await center.getByLabel('任务名称',{exact:true}).fill('Nightly database work');await addStep(page,center,'SQL 任务');await center.getByLabel('数据库',{exact:true}).fill('app');await center.getByLabel('SQL 文本',{exact:true}).fill('SELECT COUNT(*) FROM customers');}
async function calls(page:Page,action:string){return page.evaluate(action=>(window as any).__automationCalls.filter((call:any)=>call.action===action),action)}

test('B13 creates an offline workflow, snapshots a saved query and backup, authorizes, runs and cancels',async({page})=>{
 await installAutomationBridge(page)
 const center=await openCenter(page)
 await sqlTask(page,center)
 await expect(center.getByLabel('允许此 SQL 步骤写入数据或修改结构')).not.toBeChecked()
 await center.getByRole('button',{name:'读取保存的查询',exact:true}).click()
 await center.getByLabel('已保存的 SQL 查询').selectOption('saved-query')
 await center.getByRole('button',{name:'载入快照',exact:true}).click()
 await expect(center.getByLabel('SQL 文本',{exact:true})).toHaveValue('SELECT COUNT(*) FROM customers WHERE id > ?')
 await center.getByLabel('运行方式',{exact:true}).selectOption('interval')
 await center.getByLabel('间隔分钟',{exact:true}).fill('90')
 await expect(center.locator('.automation-preview li')).toHaveCount(5)
 await addStep(page,center,'定时备份')
 await center.getByLabel('数据库',{exact:true}).fill('app')
 await center.getByRole('button',{name:'选择目录',exact:true}).click()
 await expect(center.getByLabel('备份输出目录')).toHaveValue('/backups/ex-db')
 await center.getByLabel('Gzip 压缩').check()
 await center.getByRole('button',{name:'上移步骤',exact:true}).click()
 await center.getByRole('button',{name:'保存任务',exact:true}).click()
 const saved=(await calls(page,'save')).at(-1).input
 expect(saved.steps.map((step:any)=>step.type)).toEqual(['backup','sql'])
 expect(saved.steps[1].write).toBe(false)
 expect(saved.steps[1].request.parameters).toEqual([5])
 expect(saved.steps[1].request.limit).toBeLessThanOrEqual(500)
 expect(saved.steps[0].directory).toBe('/backups/ex-db')
 expect(saved.steps[0].options.gzip).toBe(true)
 await expect(center.getByRole('button',{name:'立即运行',exact:true})).toBeDisabled()
 await center.getByRole('button',{name:'审查并授权',exact:true}).click()
 await center.getByRole('button',{name:'启用计划',exact:true}).click()
 await expect(center.getByRole('button',{name:'暂停计划',exact:true})).toBeEnabled()
 await center.getByRole('button',{name:'立即运行',exact:true}).click()
 await expect(center.locator('.automation-run.active')).toContainText('正在执行')
 await expect(center.getByLabel('任务名称',{exact:true})).toBeDisabled()
 await center.getByRole('button',{name:'取消运行',exact:true}).click()
 await expect(center.locator('.automation-run.active')).toContainText('已取消')
 expect(await calls(page,'authorize')).toHaveLength(1)
 expect(await calls(page,'cancel')).toHaveLength(1)
})

test('B13 preserves explicit mapping filters and comparison keys, with target-only deletes opt-in',async({page})=>{
 await installAutomationBridge(page)
 const center=await openCenter(page)
 await center.getByRole('button',{name:'新建任务',exact:true}).first().click()
 await addStep(page,center,'数据传输')
 await center.getByLabel('迁移模板',{exact:true}).selectOption('mapped-copy')
 await center.getByRole('button',{name:'应用迁移模板',exact:true}).click()
 await expect(center.getByLabel('源对象',{exact:true})).toHaveValue('customers')
 await expect(center.getByLabel('目标对象',{exact:true})).toHaveValue('customers_copy')
 await center.locator('summary').filter({hasText:'字段映射与筛选'}).click()
 await expect(center.getByText('id > ?',{exact:true})).toBeVisible()
 await addStep(page,center,'数据同步')
 await expect(center.getByLabel('删除仅目标端记录')).not.toBeChecked()
 await center.getByLabel('比较预设',{exact:true}).selectOption('compare-preset')
 await center.getByRole('button',{name:'应用比较预设',exact:true}).click()
 await center.getByRole('button',{name:'保存任务',exact:true}).click()
 const saved=(await calls(page,'save')).at(-1).input
 expect(saved.steps[0].request.mappings[0].predicate).toEqual({text:'id > ?',parameters:[5]})
 expect(saved.steps[0].request.mappings[0].fields).toHaveLength(2)
 expect(saved.steps[1].requests[0].keys).toEqual(['id'])
 expect(saved.steps[1].kinds).toEqual(['source-only','changed'])
 await center.locator('.automation-editor-scroll').evaluate(element=>{element.scrollTop=0})
 await page.screenshot({path:'test-results/b13-automation-light.png',fullPage:true})
 await center.getByRole('button',{name:'审查并授权',exact:true}).click()
 await center.getByRole('button',{name:'立即运行',exact:true}).click()
 await page.evaluate(()=>(window as any).__finishAutomation('uncertain'))
 await center.getByRole('button',{name:'刷新任务',exact:true}).click()
 await expect(center.locator('.automation-run.active')).toContainText('结果不确定')
 await expect(center.getByRole('button',{name:'立即运行',exact:true})).toBeDisabled()
 await expect(center.getByRole('button',{name:'审查并授权',exact:true})).toBeEnabled()
 await expect(center.getByText('rowsRead',{exact:true}).first()).toBeVisible()
})

test('B13 saves disable authorization and polling never replaces a dirty draft after a concurrent revision',async({page})=>{
 await installAutomationBridge(page)
 const center=await openCenter(page)
 await sqlTask(page,center)
 await center.getByRole('button',{name:'保存任务',exact:true}).click()
 await center.getByRole('button',{name:'审查并授权',exact:true}).click()
 await center.getByLabel('SQL 文本',{exact:true}).fill('SELECT 2')
 await expect(center.getByRole('button',{name:'立即运行',exact:true})).toBeDisabled()
 await center.getByRole('button',{name:'保存任务',exact:true}).click()
 await expect(center.getByRole('button',{name:'立即运行',exact:true})).toBeDisabled()
 const last=(await calls(page,'save')).at(-1)
 expect(last.input.revision).toBeTruthy()
 await center.getByLabel('SQL 文本',{exact:true}).fill('SELECT 3 /* local draft */')
 await page.evaluate(()=>{const task=(window as any).__automationTasks[0];task.revision=crypto.randomUUID();task.steps[0].request.text='SELECT 9 /* other window */'})
 await center.getByRole('button',{name:'刷新任务',exact:true}).click()
 await expect(center.getByRole('alert')).toContainText('其他窗口')
 await expect(center.getByLabel('SQL 文本',{exact:true})).toHaveValue('SELECT 3 /* local draft */')
 await expect(center.getByRole('button',{name:'保存任务',exact:true})).toBeDisabled()
 page.once('dialog',dialog=>dialog.accept())
 await center.getByRole('button',{name:'重新载入任务',exact:true}).click()
 await expect(center.getByLabel('SQL 文本',{exact:true})).toHaveValue('SELECT 9 /* other window */')
})

test('B13 validates Cron and time zone, supports keyboard menus, and fits a dark narrow window',async({page})=>{
 await page.setViewportSize({width:760,height:780})
 await installAutomationBridge(page,{theme:'dark'})
 const center=await openCenter(page)
 await sqlTask(page,center)
 await center.getByLabel('运行方式',{exact:true}).selectOption('cron')
 const defaultZone=await center.getByLabel('IANA 时区',{exact:true}).inputValue()
 expect(defaultZone).not.toBe('Etc/Unknown')
 expect(await page.evaluate(zone=>{try{new Intl.DateTimeFormat('en',{timeZone:zone}).format(0);return !!zone}catch{return false}},defaultZone)).toBe(true)
 await center.getByLabel('Cron 表达式',{exact:true}).fill('bad cron')
 await expect(center.locator('.automation-preview [role="alert"]')).toContainText('Cron')
 await expect(center.getByRole('button',{name:'保存任务',exact:true})).toBeDisabled()
 await center.getByLabel('Cron 表达式',{exact:true}).fill('0 9 * * 1-5')
 await center.getByLabel('IANA 时区',{exact:true}).fill('Invalid/Zone')
 await expect(center.locator('.automation-preview [role="alert"]')).toContainText('时区')
 await center.getByLabel('IANA 时区',{exact:true}).fill('Asia/Kuala_Lumpur')
 await expect(center.locator('.automation-preview li')).toHaveCount(5)
 await center.getByRole('button',{name:'添加步骤',exact:true}).focus()
 await page.keyboard.press('ArrowDown')
 await expect(page.getByRole('menuitem',{name:'SQL 任务',exact:true})).toBeFocused()
 await page.keyboard.press('ArrowDown')
 await expect(page.getByRole('menuitem',{name:'定时备份',exact:true})).toBeFocused()
 await page.keyboard.press('Escape')
 await expect(center.getByRole('button',{name:'添加步骤',exact:true})).toBeFocused()
 await expect(page.getByRole('menu')).toHaveCount(0)
 const layout=await center.evaluate(element=>({left:element.getBoundingClientRect().left,right:element.getBoundingClientRect().right,width:window.innerWidth,scroll:element.scrollWidth,client:element.clientWidth,theme:document.documentElement.dataset.theme}))
 expect(layout.left).toBeGreaterThanOrEqual(0)
 expect(layout.right).toBeLessThanOrEqual(layout.width)
 expect(layout.scroll).toBeLessThanOrEqual(layout.client+1)
 expect(layout.theme).toBe('dark')
 await center.locator('.automation-editor-scroll').evaluate(element=>{element.scrollTop=0})
 await page.screenshot({path:'test-results/b13-automation-dark.png',fullPage:true})
 await center.getByLabel('SQL 文本',{exact:true}).focus()
 await page.keyboard.press(process.platform==='darwin'?'Meta+s':'Control+s')
 await expect(center.getByRole('button',{name:'保存任务',exact:true})).toBeDisabled()
 expect((await calls(page,'save')).at(-1).input.schedule).toMatchObject({kind:'cron',expression:'0 9 * * 1-5',timezone:'Asia/Kuala_Lumpur'})
})

test('B13 cancelling from all history targets the displayed run, not a different selected task',async({page})=>{
 await installAutomationBridge(page)
 const center=await openCenter(page)
 await sqlTask(page,center)
 await center.getByRole('button',{name:'保存任务',exact:true}).click()
 await page.evaluate(()=>{
  const tasks=(window as any).__automationTasks,runs=(window as any).__automationRuns,first=tasks[0]
  const second={...structuredClone(first),id:'second-task',revision:'second-revision',name:'Second task',runningId:'second-run'}
  first.runningId='first-run';tasks.push(second)
  for(const task of [first,second])runs.unshift({id:task.runningId,taskId:task.id,taskName:task.name,revision:task.revision,trigger:'manual',state:'running',startedAt:Date.now(),steps:task.steps.map((step:any)=>({id:step.id,name:step.name,type:step.type,state:'running'}))})
 })
 await center.getByRole('button',{name:'刷新任务',exact:true}).click()
 await center.getByRole('button',{name:'全部运行历史',exact:true}).click()
 await expect(center.locator('.automation-run-title')).toContainText('Second task')
 await center.getByRole('button',{name:'取消运行',exact:true}).click()
 expect((await calls(page,'cancel')).at(-1).id).toBe('second-run')
 expect(await page.evaluate(()=>(window as any).__automationTasks[0].runningId)).toBe('first-run')
 await expect(center.locator('.automation-run.active')).toContainText('已取消')
})

for(const locale of ['en','zh-TW'])test(`B13 exposes translated offline automation controls in ${locale}`,async({page})=>{
 await installAutomationBridge(page,{locale,theme:'light'})
 const english=locale==='en',center=await openCenter(page,english?'Automation center':'自動化中心')
 await center.getByRole('button',{name:english?'New task':'新增工作',exact:true}).first().click()
 await expect(center.getByLabel(english?'Task name':'工作名稱',{exact:true})).toBeVisible()
 await expect(center.getByRole('button',{name:english?'Review and authorize':'審查並授權',exact:true})).toBeDisabled()
 await expect(center.getByText(english?'Schedule':'排程計畫',{exact:true})).toBeVisible()
})
