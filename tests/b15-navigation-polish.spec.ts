import {expect,test,type Page} from '@playwright/test'
import {installBridge} from './fixtures/workbench-bridge'

test.use({locale:'zh-CN'})
async function ready(page:Page){
 await installBridge(page)
 await page.addInitScript(()=>{
  localStorage.setItem('dbex.language','zh-CN')
  localStorage.setItem('dbex.preferences.v1',JSON.stringify({theme:'classic-light',language:'zh-CN',startup:'empty'}))
 })
 await page.goto('/')
}
async function connect(page:Page,name:string){
 await page.locator('.connection-item').filter({hasText:name}).getByRole('button',{name:'连接',exact:true}).click()
}

test('navigation engine filter includes all native database identities',async({page})=>{
 await ready(page)
 await page.getByRole('button',{name:'导航筛选',exact:true}).click()
 const choices=await page.getByLabel('导航数据库类型',{exact:true}).locator('option').evaluateAll(nodes=>nodes.map(node=>(node as HTMLOptionElement).value))
 expect(choices).toEqual(expect.arrayContaining(['mysql','mariadb','mongodb','redis','sqlite','clickhouse','postgresql','oracle','sqlserver','dm','gaussdb','yashandb']))
 expect(choices).toHaveLength(13)
})

test('switching connection tabs keeps exactly one selected connection row',async({page})=>{
 await ready(page)
 await connect(page,'MySQL Local');await connect(page,'Mongo Local')
 await page.locator('.tabbar .session-tab').filter({hasText:'MySQL Local'}).locator('.tab').click()
 await expect(page.locator('.connection-item.is-selected')).toHaveCount(1)
 await expect(page.locator('.connection-item.is-selected')).toHaveAttribute('data-connection-id','sql')
 await page.locator('.connection-item[data-connection-id="redis"]').click()
 await expect(page.locator('.connection-item.is-selected')).toHaveCount(1)
 await expect(page.locator('.connection-item.is-selected')).toHaveAttribute('data-connection-id','redis')
})

test('connection menu dismissal returns focus without reconnecting or consuming the next Tab',async({page})=>{
 await ready(page)
 const row=page.locator('.connection-item[data-connection-id="sql"]')
 await row.focus();await page.keyboard.press('Shift+F10')
 await expect(page.locator('.connection-main-menu')).toBeVisible()
 await page.keyboard.press('Escape')
 await expect(page.locator('.connection-main-menu')).toHaveCount(0)
 await expect(row).toBeFocused()
 const trigger=row.getByRole('button',{name:'连接菜单',exact:true})
 await trigger.click();await page.keyboard.press('Tab')
 await expect(page.locator('.connection-main-menu')).toHaveCount(0)
 expect(await page.evaluate(()=>(window as any).__dbexCalls.filter((c:any)=>c.action==='connect'))).toEqual([])
})

test('empty navigation results explain hidden connections and clear every filter in one action',async({page})=>{
 await ready(page)
 const sidebar=page.locator('.connection-sidebar')
 await sidebar.getByRole('button',{name:'仅收藏连接',exact:true}).click()
 await expect(sidebar.getByText('没有匹配的连接',{exact:true})).toBeVisible()
 await sidebar.locator('.sidebar-empty').getByRole('button',{name:'清除筛选',exact:true}).click()
 await expect(sidebar.locator('.connection-item')).toHaveCount(6)
 await expect(sidebar.getByRole('button',{name:'仅收藏连接',exact:true})).toHaveAttribute('aria-pressed','false')
 const search=sidebar.getByRole('textbox',{name:'筛选连接',exact:true})
 await expect(search).toBeFocused()
 await search.fill('missing-object');await search.dispatchEvent('keydown',{key:'Escape',isComposing:true,bubbles:true})
 await expect(search).toHaveValue('missing-object');await search.press('Escape')
 await expect(search).toHaveValue('');await expect(search).toBeFocused()
 await expect(sidebar.locator('.connection-item')).toHaveCount(6)
})

test('object search has a reversible empty state even when local groups exist',async({page})=>{
 await ready(page);await connect(page,'MySQL Local')
 await page.locator('.resource-node[data-object-kind="database"]').first().click()
 const catalog=page.locator('.object-list-panel:visible')
 await expect(catalog.locator('tr[data-catalog-id]')).toHaveCount(1)
 await catalog.getByRole('button',{name:'新建对象分组',exact:true}).click()
 const group=page.getByRole('dialog',{name:'对象分组管理',exact:true})
 await group.getByLabel('分组名称',{exact:true}).fill('Local group')
 await group.getByRole('button',{name:'确认',exact:true}).click()
 const search=catalog.getByRole('textbox',{name:'查找数据库对象',exact:true})
 await search.fill('missing_object')
 await expect(catalog.getByText('无可见对象',{exact:true})).toBeVisible()
 await catalog.locator('.catalog-empty-state').getByRole('button',{name:'清除搜索',exact:true}).click()
 await expect(search).toHaveValue('');await expect(search).toBeFocused()
 await expect(catalog.locator('tr[data-catalog-id]')).toHaveCount(1)
 await search.fill('again');await search.dispatchEvent('keydown',{key:'Escape',isComposing:true,bubbles:true})
 await expect(search).toHaveValue('again');await search.press('Escape')
 await expect(search).toHaveValue('');await expect(catalog.locator('tr[data-catalog-id]')).toHaveCount(1)
 expect(await page.evaluate(()=>(window as any).__dbexCalls.some((call:any)=>['mysql.objectBatch','mysql.renameTable','mysql.alterTable'].includes(call.action)))).toBe(false)
})

for(const variant of [{theme:'classic-light',language:'zh-CN'},{theme:'dark',language:'zh-CN'},{theme:'light',language:'en'}]){
 test(`catalog controls remain usable with the inspector: ${variant.theme} / ${variant.language}`,async({page},testInfo)=>{
  const english=variant.language==='en',errors:string[]=[];page.on('pageerror',error=>errors.push(error.message))
  await installBridge(page)
  await page.addInitScript(variant=>{
   localStorage.setItem('dbex.language',variant.language)
   localStorage.setItem('dbex.preferences.v1',JSON.stringify({...variant,startup:'empty',layout:{showToolbarLabels:true}}))
   localStorage.setItem('dbex.inspector.v1',JSON.stringify({open:true,tab:'ddl',width:310,expanded:false}))
  },variant)
  await page.goto('/')
  await page.locator('.connection-item').filter({hasText:'MySQL Local'}).getByRole('button',{name:english?'Connect':'连接',exact:true}).click()
  await page.locator('.resource-node[data-object-kind="database"]').first().click()
  const catalog=page.locator('.object-list-panel:visible'),row=catalog.locator('tr[data-catalog-id]').first()
  await expect(row).toContainText('users');await row.click()
  for(const width of [1440,1120,960]){
   await page.setViewportSize({width,height:960})
   const toolbar=catalog.getByRole('toolbar',{name:english?'Object toolbar':'对象工具栏',exact:true})
   const bounds=await toolbar.evaluate(node=>({scroll:node.scrollWidth,client:node.clientWidth,height:node.getBoundingClientRect().height}))
   expect(bounds.scroll).toBeLessThanOrEqual(bounds.client+1);expect(bounds.height).toBeLessThanOrEqual(78)
   const search=catalog.getByRole('textbox',{name:english?'Find Database Objects':'查找数据库对象',exact:true})
   // Locate by the stable control if an existing translation differs in case.
   const input=await search.count()?search:catalog.locator('.object-list-search input')
   await input.fill('users');await expect(row).toBeVisible()
   const first=toolbar.getByRole('button',{name:english?'Open':'打开',exact:true})
   await first.focus();await page.keyboard.press('End');await expect(toolbar.getByRole('button').last()).toBeFocused()
   await page.keyboard.press('Home');await expect(first).toBeFocused()
   await page.screenshot({path:testInfo.outputPath(`catalog-${variant.theme}-${width}.png`)})
  }
  expect(errors).toEqual([])
 })
}
