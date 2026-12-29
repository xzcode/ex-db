import {expect,test,type Page,type Locator} from '@playwright/test'
import {installBridge} from './fixtures/workbench-bridge'

test.use({locale:'zh-CN'})
async function setup(page:Page){
 await installBridge(page)
 await page.addInitScript(()=>{
  localStorage.setItem('dbex.language','zh-CN')
  localStorage.setItem('dbex.preferences.v1',JSON.stringify({language:'zh-CN',theme:'classic-light',startup:'empty'}))
 })
 await page.goto('/')
 await page.getByRole('button',{name:'数据比较',exact:true}).click()
 const dialog=page.getByRole('dialog',{name:'数据差异比较',exact:true})
 await dialog.getByLabel('源连接',{exact:true}).selectOption('sql')
 await dialog.getByLabel('源数据库',{exact:true}).selectOption('app')
 await dialog.getByLabel('源对象',{exact:true}).selectOption('users')
 await dialog.getByLabel('目标连接',{exact:true}).selectOption('sql2')
 await dialog.getByLabel('目标数据库',{exact:true}).selectOption('other')
 await dialog.getByLabel('目标对象',{exact:true}).selectOption('audit')
 return dialog
}
async function compare(dialog:Locator){
 await dialog.getByRole('button',{name:'开始比较',exact:true}).click()
 await expect(dialog.locator('.compare-table tbody tr')).toHaveCount(3)
}
async function choose(dialog:Locator){
 await dialog.getByLabel('选中记录 1',{exact:true}).check()
 const panel=dialog.locator('.sync-panel')
 await panel.getByRole('checkbox',{name:/选择同步对象/}).check()
 await panel.getByRole('checkbox',{name:'更新不同记录',exact:true}).check()
 return panel
}
async function prepare(dialog:Locator){
 const panel=await choose(dialog)
 await panel.getByRole('button',{name:'生成同步计划',exact:true}).click()
 await expect(panel.getByRole('button',{name:'确认执行差异同步',exact:true})).toBeEnabled()
 return panel
}

test('a failed catalog switch cannot expose objects from the previous database and can be retried',async({page})=>{
 const dialog=await setup(page)
 await page.evaluate(()=>{
  const api=(window as any).dbex,original=api.migrationCatalog.bind(api)
  api.migrationCatalog=async(id:string,db?:string)=>{
   if(id==='sql'&&db==='broken')throw Error('B18 catalog failed')
   const result=await original(id,db)
   if(id==='sql')result.databases=['app','broken']
   return result
  }
 })
 // Refresh source profile to obtain the second database in this fixture.
 await dialog.getByLabel('源连接',{exact:true}).selectOption('')
 await dialog.getByLabel('源连接',{exact:true}).selectOption('sql')
 await dialog.getByLabel('源数据库',{exact:true}).selectOption('app')
 await dialog.getByLabel('源对象',{exact:true}).selectOption('users')
 await dialog.getByLabel('源数据库',{exact:true}).selectOption('broken')
 await expect(dialog.getByRole('alert')).toContainText('B18 catalog failed')
 await expect(dialog.getByLabel('源对象',{exact:true})).toBeDisabled()
 await expect(dialog.getByLabel('源对象',{exact:true}).locator('option')).toHaveCount(1)
 await expect(dialog.getByRole('button',{name:'开始比较',exact:true})).toBeDisabled()
 await page.evaluate(()=>{
  const api=(window as any).dbex,original=api.migrationCatalog.bind(api)
  api.migrationCatalog=async(id:string,db?:string)=>db==='broken'?{kind:'mysql',databases:['app','broken'],objects:[{name:'fresh',type:'BASE TABLE',engine:'InnoDB'}]}:original(id,db)
 })
 await dialog.getByRole('button',{name:'重新加载目录',exact:true}).click()
 await expect(dialog.getByLabel('源对象',{exact:true}).locator('option')).toHaveCount(2)
 await expect(dialog.getByLabel('源对象',{exact:true}).locator('option').last()).toHaveText('fresh')
})

test('target object changes preserve an explicitly selected source comparison key',async({page})=>{
 const dialog=await setup(page)
 await dialog.getByRole('checkbox',{name:'自定义比较键',exact:true}).check()
 const key=dialog.locator('.compare-fields label').filter({hasText:'id'}).getByRole('checkbox')
 await key.check()
 await dialog.getByLabel('目标对象',{exact:true}).selectOption('users')
 await expect(dialog.getByRole('checkbox',{name:'自定义比较键',exact:true})).toBeChecked()
 await expect(key).toBeChecked()
 await expect(dialog.getByRole('button',{name:'开始比较',exact:true})).toBeEnabled()
})

test('a failed filter request removes obsolete rows, retries the same filter and retains the other selection',async({page})=>{
 const dialog=await setup(page)
 await compare(dialog)
 await dialog.getByLabel('选中记录 1',{exact:true}).check()
 await page.evaluate(()=>{
  const api=(window as any).dbex,original=api.listDataDifferences.bind(api)
  let fail=true
  api.listDataDifferences=async(...args:any[])=>{
   if(args[1]==='source-only'&&fail){fail=false;throw Error('B18 page failed')}
   return original(...args)
  }
 })
 await dialog.locator('.compare-counts button').filter({hasText:'仅源端存在'}).click()
 await expect(dialog.getByRole('alert')).toContainText('B18 page failed')
 await expect(dialog.locator('.compare-table tbody tr')).toHaveCount(0)
 await dialog.getByRole('button',{name:'重试加载差异',exact:true}).click()
 await expect(dialog.locator('.compare-table tbody tr')).toHaveCount(1)
 await expect(dialog.locator('.compare-selection')).toContainText('选中记录 1')
 await dialog.getByLabel('选中记录 2',{exact:true}).check()
 await expect(dialog.locator('.compare-selection')).toContainText('选中记录 2')
 await dialog.getByRole('button',{name:'清除记录选择',exact:true}).click()
 await expect(dialog.locator('.compare-selection')).toContainText('选中记录 0')
})

test('obsolete details disappear while a new record loads; stale details cannot replace it',async({page})=>{
 const dialog=await setup(page)
 await compare(dialog)
 await page.evaluate(()=>{
  const api=(window as any).dbex,original=api.getDataDifference.bind(api)
  api.getDataDifference=async(id:string,row:number)=>{
   const result=await original(id,row)
   if(row===2)await new Promise(r=>setTimeout(r,900))
   if(row===3)await new Promise(r=>setTimeout(r,100))
   return {...result,key:'row-'+row,source:'record-'+row}
  }
 })
 const rows=dialog.locator('.compare-table tbody tr')
 await rows.nth(0).click()
 await expect(dialog.locator('.compare-detail pre').first()).toHaveText('record-1')
 await rows.nth(1).click()
 await expect(dialog.getByRole('status').filter({hasText:'正在加载差异详情'})).toBeVisible()
 await expect(dialog.locator('.compare-detail')).toHaveCount(0)
 await rows.nth(2).click()
 await expect(dialog.locator('.compare-detail pre').first()).toHaveText('record-3')
 await page.waitForTimeout(950)
 await expect(dialog.locator('.compare-detail pre').first()).toHaveText('record-3')
})

test('history round trip preserves selections and the exact existing plan',async({page})=>{
 const dialog=await setup(page)
 await compare(dialog)
 const panel=await prepare(dialog)
 await dialog.getByRole('button',{name:'同步历史',exact:true}).click()
 await expect(panel).not.toBeVisible()
 await dialog.getByRole('button',{name:'返回比较',exact:true}).click()
 await expect(panel.getByRole('checkbox',{name:/选择同步对象/})).toBeChecked()
 await expect(panel.getByRole('checkbox',{name:'更新不同记录',exact:true})).toBeChecked()
 await expect(panel.getByRole('button',{name:'确认执行差异同步',exact:true})).toBeEnabled()
 await expect(panel.locator('.sync-summary')).toContainText('更新 1')
})

test('an expired plan cannot be executed or exported',async({page})=>{
 const dialog=await setup(page)
 await compare(dialog)
 await page.evaluate(()=>{
  const api=(window as any).dbex,original=api.prepareDataSync.bind(api)
  api.prepareDataSync=async(input:any)=>({...await original(input),expiresAt:Date.now()+1200})
 })
 const panel=await prepare(dialog)
 await expect(panel.getByRole('button',{name:'确认执行差异同步',exact:true})).toBeDisabled({timeout:5000})
 await expect(panel.getByRole('button',{name:'导出差异审核计划',exact:true})).toBeDisabled()
 await expect(panel).toContainText('计划已过期，请重新生成。')
 await expect(panel.getByRole('button',{name:'生成同步计划',exact:true})).toBeEnabled()
 expect(await page.evaluate(()=>((window as any).__dbexCalls as any[]).filter(c=>c.action==='applyDataSync'||c.action==='exportDataSyncPlan'))).toHaveLength(0)
})

test('changed field preview is searchable, distinguishes missing from null and retains raw records',async({page})=>{
 const dialog=await setup(page)
 await compare(dialog)
 await page.evaluate(()=>{
  const api=(window as any).dbex,original=api.getDataDifference.bind(api)
  api.getDataDifference=async(...args:any[])=>({...await original(...args),changedFields:['nullable','amount'],fieldPreviews:[
   {name:'nullable',source:'null',sourceTruncated:false,targetTruncated:false},
   {name:'amount',source:'{"$numberLong":"9223372036854775807"}',target:'{"$numberDecimal":"9223372036854775807.00"}',sourceTruncated:false,targetTruncated:false}
  ],fieldsTruncated:false})
 })
 await dialog.locator('.compare-table tbody tr').first().click()
 const table=dialog.locator('.compare-field-table')
 await expect(table).toContainText('字段不存在')
 await expect(table).toContainText('null')
 await expect(table).toContainText('9223372036854775807.00')
 await dialog.getByLabel('查找差异字段',{exact:true}).fill('amount')
 await expect(table.locator('tbody tr')).toHaveCount(1)
 await dialog.getByRole('button',{name:'原始记录',exact:true}).click()
 await expect(dialog.locator('.compare-detail pre').first()).toContainText('source')
 await dialog.getByRole('button',{name:'字段对照',exact:true}).click()
 await expect(table.locator('tbody tr')).toHaveCount(1)
})

test('a new preparation failure removes the previous executable plan',async({page})=>{
 const dialog=await setup(page)
 await compare(dialog)
 const panel=await prepare(dialog)
 await page.evaluate(()=>{(window as any).dbex.prepareDataSync=async()=>{throw Error('B18 plan failed')}})
 await panel.getByRole('button',{name:'生成同步计划',exact:true}).click()
 await expect(dialog.getByRole('alert')).toContainText('B18 plan failed')
 await expect(panel.getByRole('button',{name:'确认执行差异同步',exact:true})).toHaveCount(0)
})


async function structure(page:Page){
 await installBridge(page)
 await page.addInitScript(()=>{localStorage.setItem('dbex.language','zh-CN');localStorage.setItem('dbex.preferences.v1',JSON.stringify({language:'zh-CN',theme:'classic-light',startup:'empty'}))})
 await page.goto('/')
 await page.getByRole('button',{name:'结构同步',exact:true}).click()
 const dialog=page.getByRole('dialog',{name:'数据库同步与迁移',exact:true})
 await dialog.locator('.migration-endpoint').first().locator('select').first().selectOption('sql')
 await dialog.locator('.migration-endpoint').first().locator('select').nth(1).selectOption('app')
 await dialog.locator('.migration-endpoint').last().locator('select').first().selectOption('sql2')
 await dialog.locator('.migration-endpoint').last().locator('select').nth(1).selectOption('other')
 return dialog
}

test('structure plan filters do not hide the selected execution scope or authorize manual steps',async({page})=>{
 const dialog=await structure(page)
 await dialog.getByRole('button',{name:'比较 / 生成计划',exact:true}).click()
 const rows=dialog.locator('.migration-plan-list tbody tr')
 await expect(rows).toHaveCount(3)
 await dialog.getByLabel('筛选计划步骤',{exact:true}).selectOption('review')
 await expect(rows).toHaveCount(2)
 await expect(dialog.locator('.migration-review-tools')).toContainText('筛选隐藏 1 个已选步骤')
 await expect(rows.first().getByRole('checkbox')).toBeDisabled()
 await expect(dialog.getByLabel('选择可见步骤',{exact:true})).toBeDisabled()
 await expect(dialog.locator('.migration-script textarea')).toHaveValue('CREATE TABLE other.users (id INT);')
 await dialog.getByLabel('筛选计划步骤',{exact:true}).selectOption('all')
 await dialog.getByLabel('查找计划对象',{exact:true}).fill('users')
 await expect(rows).toHaveCount(1)
 await rows.first().click()
 await expect(dialog.locator('.migration-step-inspector pre')).toHaveText('CREATE TABLE other.users (id INT);')
 await dialog.getByLabel('选择可见步骤',{exact:true}).uncheck()
 await expect(dialog.getByRole('button',{name:'确认执行',exact:true})).toBeDisabled()
 await expect(dialog.locator('.migration-script textarea')).toHaveValue('')
})

test('structure review selection includes dependencies and removing a dependency removes its dependants',async({page})=>{
 const dialog=await structure(page)
 await page.evaluate(()=>{
  const api=(window as any).dbex,original=api.previewMigration.bind(api)
  api.previewMigration=async(request:any)=>({...await original(request),steps:[
   {id:'parent',name:'parent',action:'create',changes:[],sql:['CREATE TABLE parent (id INT)'],executable:true,transfer:false},
   {id:'child',name:'child',action:'create',changes:[],sql:['CREATE TABLE child (id INT)'],executable:true,transfer:false,dependsOn:['parent']},
   {id:'manual',name:'manual',action:'review',changes:[],sql:[],executable:false,transfer:false},
   {id:'invalid',name:'invalid',action:'alter',changes:[],sql:['ALTER TABLE invalid ADD x INT'],executable:true,transfer:false,dependsOn:['manual']}
  ]})
 })
 await dialog.getByRole('button',{name:'比较 / 生成计划',exact:true}).click()
 const rows=dialog.locator('.migration-plan-list tbody tr')
 await expect(rows).toHaveCount(4)
 await expect(rows.filter({hasText:'invalid'}).getByRole('checkbox')).not.toBeChecked()
 await rows.filter({hasText:'parent'}).getByRole('checkbox').uncheck()
 await expect(rows.filter({hasText:'child'}).getByRole('checkbox')).not.toBeChecked()
 await rows.filter({hasText:'child'}).getByRole('checkbox').check()
 await expect(rows.filter({hasText:'parent'}).getByRole('checkbox')).toBeChecked()
 await rows.filter({hasText:'child'}).click()
 await expect(dialog.locator('.migration-step-inspector')).toContainText('依赖步骤：parent')
 await expect(dialog.locator('.migration-script textarea')).toHaveValue('CREATE TABLE parent (id INT);\n\nCREATE TABLE child (id INT);')
})

test('B18 compact comparison field review and plan remain reachable at 1024x768',async({page},info)=>{
 await page.setViewportSize({width:1024,height:768})
 const dialog=await setup(page)
 await compare(dialog)
 await page.evaluate(()=>{
  const api=(window as any).dbex,original=api.getDataDifference.bind(api)
  api.getDataDifference=async(...args:any[])=>({...await original(...args),changedFields:['amount','name','status'],fieldPreviews:[
   {name:'amount',source:'{"$numberLong":"9223372036854775807"}',target:'{"$numberDecimal":"9223372036854775807.00"}',sourceTruncated:false,targetTruncated:false},
   {name:'name',source:'"Ada Lovelace"',target:'"Ada"',sourceTruncated:false,targetTruncated:false},
   {name:'status',source:'null',sourceTruncated:false,targetTruncated:false}
  ]})
 })
 await dialog.locator('.compare-table tbody tr').first().click()
 await expect(dialog.locator('.compare-field-table tbody tr')).toHaveCount(3)
 const footer=dialog.locator('.dialog-footer')
 await expect(footer).toBeInViewport({ratio:1})
 const bounds=await dialog.boundingBox()
 expect(bounds!.x).toBeGreaterThanOrEqual(0);expect(bounds!.y).toBeGreaterThanOrEqual(0)
 expect(bounds!.x+bounds!.width).toBeLessThanOrEqual(1025)
 expect(bounds!.y+bounds!.height).toBeLessThanOrEqual(769)
 await dialog.locator('.compare-field-table').scrollIntoViewIfNeeded()
 await page.screenshot({path:info.outputPath('compare-fields.png')})
 const panel=await prepare(dialog)
 await panel.getByRole('button',{name:'确认执行差异同步',exact:true}).scrollIntoViewIfNeeded()
 await expect(panel.getByRole('button',{name:'确认执行差异同步',exact:true})).toBeInViewport()
 await expect(footer).toBeInViewport({ratio:1})
 await page.screenshot({path:info.outputPath('compare-plan.png')})
 // This Linux runner may have no CJK fonts. Also capture a fully rendered
 // English dark view using the same task and its still-valid plan.
 await page.evaluate(()=>{
  const key='dbex.preferences.v1',prefs=JSON.parse(localStorage.getItem(key)||'{}')
  const value=JSON.stringify({...prefs,language:'en',theme:'dark'})
  localStorage.setItem(key,value)
  window.dispatchEvent(new StorageEvent('storage',{key,newValue:value}))
 })
 await expect(page.locator('html')).toHaveAttribute('lang','en')
 await expect(page.locator('html')).toHaveAttribute('data-theme','dark')
 const englishDialog=page.getByRole('dialog',{name:'Data difference comparison',exact:true})
 const englishPanel=englishDialog.locator('.sync-panel')
 await expect(englishDialog.locator('.dialog-footer')).toBeInViewport({ratio:1})
 await expect(englishPanel.locator('.sync-plan-table')).toContainText('Executable')
 await expect(englishPanel.getByRole('button',{name:'Confirm difference synchronization',exact:true})).toBeEnabled()
 await englishPanel.getByRole('button',{name:'Confirm difference synchronization',exact:true}).scrollIntoViewIfNeeded()
 await page.screenshot({path:info.outputPath('compare-plan-en-dark.png')})

})

