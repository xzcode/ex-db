import {expect,test,type Page} from '@playwright/test'
import {installBridge} from './fixtures/workbench-bridge'

async function ready(page:Page,theme='classic-light',language='zh-CN'){
 await installBridge(page)
 await page.addInitScript(({theme,language})=>{localStorage.setItem('dbex.language',language);localStorage.setItem('dbex.preferences.v1',JSON.stringify({startup:'empty',theme,language}))},{theme,language})
 await page.goto('/')
}
async function createConnection(page:Page,kind='MySQL'){
 await page.locator('.sidebar-label').getByRole('button',{name:'＋ 新建连接',exact:true}).click()
 await page.getByRole('dialog',{name:'选择数据库类型',exact:true}).getByRole('button',{name:kind,exact:true}).click()
 return page.getByRole('dialog',{name:'创建数据库连接',exact:true})
}

test('B16 connection Escape respects IME composition and returns focus to its opener',async({page})=>{
 await ready(page)
 const opener=page.locator('.sidebar-label').getByRole('button',{name:'＋ 新建连接',exact:true})
 const dialog=await createConnection(page),name=dialog.getByLabel('连接名称',{exact:true})
 await name.fill('Composition draft')
 await name.dispatchEvent('keydown',{key:'Escape',isComposing:true,bubbles:true})
 await expect(dialog).toBeVisible();await expect(name).toHaveValue('Composition draft')
 await name.press('Escape');await expect(dialog).toHaveCount(0)
 await expect(opener).toBeFocused()
})

test('B16 a pending connection test locks the submitted fields and rejects duplicate submission',async({page})=>{
 await ready(page)
 await page.evaluate(()=>{(window as any).__connectionTests=[];(window as any).dbex.testConnection=(config:any)=>{(window as any).__connectionTests.push(structuredClone(config));return new Promise(resolve=>(window as any).__finishConnectionTest=resolve)}})
 const dialog=await createConnection(page),host=dialog.getByLabel('主机',{exact:true})
 await dialog.getByLabel('连接名称',{exact:true}).fill('Pending test')
 await dialog.getByRole('button',{name:'测试连接',exact:true}).click()
 await expect(host).toBeDisabled()
 await expect(dialog.getByLabel('连接名称',{exact:true})).toBeDisabled()
 await expect(dialog.getByRole('button',{name:'关闭弹窗',exact:true})).toBeDisabled()
  await page.keyboard.press('Tab')
  await expect(dialog).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(dialog).toBeFocused()
 await dialog.locator('form').dispatchEvent('submit')
 expect(await page.evaluate(()=>(window as any).__dbexCalls.filter((call:any)=>call.action==='saveConnection'))).toEqual([])
 expect(await page.evaluate(()=>(window as any).__connectionTests.length)).toBe(1)
 await page.evaluate(()=>(window as any).__finishConnectionTest('连接成功'))
 await expect(host).toBeEnabled();await expect(dialog.getByRole('status')).toContainText('连接成功')
})

test('B16 connection test success is invalidated when the tested configuration changes',async({page})=>{
 await ready(page)
 const dialog=await createConnection(page)
 await dialog.getByRole('button',{name:'测试连接',exact:true}).click()
 await expect(dialog.getByRole('status')).toContainText('连接成功')
 await dialog.getByLabel('主机',{exact:true}).fill('changed.example.test')
 await expect(dialog.getByRole('status')).toHaveCount(0)
 expect(await page.evaluate(()=>(window as any).__dbexCalls.filter((call:any)=>call.action==='testConnection').length)).toBe(1)
})

test('B16 connection category navigation is reachable by keyboard and keeps the active section explicit',async({page})=>{
 await ready(page)
 const dialog=await createConnection(page)
 const basic=dialog.getByRole('button',{name:'基本设置',exact:true})
 await basic.focus();await basic.press('ArrowRight')
 await expect(dialog.getByRole('button',{name:'TLS / SSL',exact:true})).toBeFocused()
 await expect(dialog.getByRole('button',{name:'TLS / SSL',exact:true})).toHaveAttribute('aria-pressed','true')
 await expect(dialog.getByLabel('启用 TLS / SSL')).toBeVisible()
 await page.keyboard.press('End')
 await expect(dialog.getByRole('button',{name:'高级设置',exact:true})).toBeFocused()
 await page.keyboard.press('Home');await expect(basic).toBeFocused()
})

test('B16 designer commit shortcut ignores IME composition and a consumed child key',async({page})=>{
 await ready(page)
 await page.locator('[data-connection-id="sql"]').getByRole('button',{name:'连接',exact:true}).click()
 await page.locator('.resource-node[data-object-kind="database"]').first().click({button:'right'})
 await page.locator('.database-context-menu').getByRole('button',{name:'新建表',exact:true}).click()
 const dialog=page.getByRole('dialog',{name:'新建表',exact:true}),name=dialog.getByLabel('表名称',{exact:true})
 await name.fill('composition_table')
 await dialog.getByRole('button',{name:'解锁此会话',exact:true}).click()
 await expect(dialog.getByRole('button',{name:'创建表',exact:true})).toBeEnabled()
 await name.dispatchEvent('keydown',{key:'Enter',ctrlKey:true,isComposing:true,bubbles:true})
 await expect(dialog).toBeVisible()
  await name.evaluate(el=>{
   const consume=(event:Event)=>{if((event as KeyboardEvent).key==='Enter'){event.preventDefault();el.removeEventListener('keydown',consume)}}
   el.addEventListener('keydown',consume)
  })
 await name.press('ControlOrMeta+Enter');await expect(dialog).toBeVisible()
 expect(await page.evaluate(()=>(window as any).__dbexCalls.filter((call:any)=>call.action==='mysql.createTable'))).toEqual([])
 await name.press('ControlOrMeta+Enter')
 await expect(dialog).toHaveCount(0)
 expect(await page.evaluate(()=>(window as any).__dbexCalls.filter((call:any)=>call.action==='mysql.createTable').length)).toBe(1)
})

for(const [theme,language] of [['classic-light','zh-CN'],['dark','zh-CN'],['light','en']])test(`B16 connection choice and settings fit a compact window: ${theme}/${language}`,async({page},info)=>{
 await page.setViewportSize({width:960,height:800});await ready(page,theme,language)
 await page.locator('.sidebar-label button').nth(1).click()
 const picker=page.locator('.connection-picker-dialog')
 await expect(picker.locator('.connection-choice')).toHaveCount(13)
 for(const item of await picker.locator('.connection-choice').all())await expect(item).toBeInViewport({ratio:1})
 await picker.getByRole('button',{name:'MySQL',exact:true}).click()
 const dialog=page.locator('.connection-dialog')
 for(const button of await dialog.locator('.subtabs button').all()){
  await button.click()
  const bounds=await dialog.boundingBox();expect(bounds).toBeTruthy();expect(bounds!.x).toBeGreaterThanOrEqual(0);expect(bounds!.y).toBeGreaterThanOrEqual(0);expect(bounds!.x+bounds!.width).toBeLessThanOrEqual(961);expect(bounds!.y+bounds!.height).toBeLessThanOrEqual(801)
  expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
  for(const action of await dialog.locator('.dialog-footer button').all())await expect(action).toBeInViewport({ratio:1})
 }
 await dialog.locator('.subtabs button').first().click()
 await page.screenshot({path:info.outputPath('connection-settings.png')})
})
