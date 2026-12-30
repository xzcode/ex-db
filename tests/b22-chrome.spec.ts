import {expect,test,type Page} from '@playwright/test'
import {installBridge} from './fixtures/workbench-bridge'
import {en} from '../src/shared/i18n/catalog-en'
const traditional:Record<string,string>={'连接':'連線','导出':'匯出','备份管理':'備份管理'}

async function start(page:Page,theme='classic-light',language:'en'|'zh-CN'|'zh-TW'='en',mac=false){
 await page.setViewportSize({width:1040,height:768})
 await installBridge(page)
 await page.addInitScript(({theme,language,mac})=>{
  localStorage.setItem('dbex.language',language)
  localStorage.setItem('dbex.preferences.v1',JSON.stringify({theme,language,startup:'empty',layout:{showToolbarLabels:true}}))
  localStorage.setItem('dbex.inspector.v1',JSON.stringify({open:true,tab:'info',width:290,expanded:false}))
  if(mac)Object.defineProperty(window.dbex,'windowChrome',{value:'mac-native-controls'})
 },{theme,language,mac})
 await page.goto('/')
 const label=(s:string)=>language==='en'?en[s]||s:language==='zh-TW'?traditional[s]||s:s
 await page.locator('[data-connection-id="sql"]').getByTitle(label('连接'),{exact:true}).click()
 const tree=page.locator('.resource-list[data-active-session="true"]')
 await tree.locator('[data-object-kind="database"]').first().click()
 await tree.locator('[data-object-kind="table"]').filter({hasText:'users'}).click()
 await expect(page.locator('.workbench:visible .data-table')).toContainText('Ada')
 return {workbench:page.locator('.workbench:visible'),label}
}

for(const appearance of [{theme:'classic-light',language:'en',mac:false},{theme:'dark',language:'zh-CN',mac:true},{theme:'soft-light',language:'zh-TW',mac:false}] as const)test('B22 visual workspace '+appearance.theme+' '+appearance.language,async({page},info)=>{
 const {workbench,label}=await start(page,appearance.theme,appearance.language,appearance.mac)
 const main=page.locator('.top-actions')
 await expect.poll(()=>main.evaluate(e=>e.scrollWidth-e.clientWidth)).toBeLessThanOrEqual(1)
 if(appearance.language==='zh-TW')await expect(page.locator('.resource-list[data-active-session="true"]')).toContainText('觸發程序')
 if(appearance.language==='en'){
  await expect(page.locator('.resource-list[data-active-session="true"]')).toContainText('Triggers')
  await expect.poll(()=>main.evaluate(e=>[...e.querySelectorAll<HTMLElement>('.workspace-tool-label')].filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>el.textContent))).toEqual([])
 }
 await page.evaluate(()=>document.fonts.ready)
 await page.screenshot({path:info.outputPath('workspace-light.png')})
 await workbench.locator('.browser-top-toolbar').getByRole('button',{name:label('导出'),exact:true}).click()
 await expect(page.getByRole('menu',{name:label('导出'),exact:true})).toBeVisible()
 await page.screenshot({path:info.outputPath('menu-light.png')})
 await page.keyboard.press('Escape')
 await page.getByRole('button',{name:label('备份管理'),exact:true}).click()
 const dialog=page.getByRole('dialog',{name:label('备份管理'),exact:true})
 await expect(dialog).toBeVisible()
 await expect(dialog.locator('.dialog-footer')).toBeInViewport({ratio:1})
 await page.evaluate(()=>document.fonts.ready)
 await page.screenshot({path:info.outputPath('backup-light.png')})
})

test('B22 object tab navigation keeps keyboard focus separate from activation and restores it after close',async({page})=>{
 const {label}=await start(page)
 const tree=page.locator('.resource-list[data-active-session="true"]')
 await page.evaluate(()=>{(window as any).__dbexMultiFixture=true})
 // Create a second tab using the normal workspace command.
 await tree.locator('[data-object-kind="database"]').first().click({button:'right'})
 await page.locator('.database-context-menu:visible').getByRole('button',{name:label('新建查询'),exact:true}).click()
 const tabs=page.locator('.object-tabbar:visible'),objects=tabs.locator('.object-tab-main')
 await expect(objects).toHaveCount(2)
 const query=objects.last(),table=objects.first()
 await query.focus();await query.press('ArrowLeft')
 await expect(table).toBeFocused()
 await expect(query).toHaveAttribute('aria-pressed','true')
 await table.press('Enter')
 await expect(table).toHaveAttribute('aria-pressed','true')
 await table.press('End')
 await expect(query).toBeFocused()
 await expect(table).toHaveAttribute('aria-pressed','true')
 await query.press('Enter')
 await expect(query).toHaveAttribute('aria-pressed','true')
 await tabs.locator('.object-tab.active .tab-close').click()
 await expect(table).toBeFocused()
 await expect(table).toHaveAttribute('aria-pressed','true')
})

test('B22 toolbar popup closes when its anchor scrolls out or focus deliberately leaves',async({page})=>{
 const {workbench,label}=await start(page)
 const button=workbench.locator('.browser-top-toolbar').getByRole('button',{name:label('导出'),exact:true})
 const menu=page.getByRole('menu',{name:label('导出'),exact:true})
 await button.click();await expect(menu).toBeVisible()
 const other=page.locator('.preferences-button')
 await other.focus()
 await expect(menu).toHaveCount(0);await expect(other).toBeFocused()
 await button.click();await expect(menu).toBeVisible()
 await button.evaluate(el=>{
  // This models a toolbar hidden by a workspace/tab switch while the
  // teleported popup is still alive. Trigger the same resize observer path.
  const host=el.closest<HTMLElement>('.browser-top-toolbar')!
  host.style.display='none'
  window.dispatchEvent(new Event('resize'))
 })
 await expect(menu).toHaveCount(0)
})

test('B22 IME Escape does not dismiss a command popup and normal Escape returns focus',async({page})=>{
 const {workbench,label}=await start(page)
 const button=workbench.locator('.browser-top-toolbar').getByRole('button',{name:label('导出'),exact:true})
 const menu=page.getByRole('menu',{name:label('导出'),exact:true})
 await button.click();await expect(menu).toBeVisible()
 await page.evaluate(()=>document.activeElement?.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',isComposing:true,bubbles:true,cancelable:true})))
 await expect(menu).toBeVisible()
 await page.keyboard.press('Escape');await expect(menu).toHaveCount(0);await expect(button).toBeFocused()
})

test('B22 query resize cancels a partial drag without persisting an incorrect ratio',async({page})=>{
 const {label}=await start(page)
 const tree=page.locator('.resource-list[data-active-session="true"]')
 await tree.locator('[data-object-kind="database"]').first().click({button:'right'})
 await page.locator('.database-context-menu:visible').getByRole('button',{name:label('新建查询'),exact:true}).click()
 const handle=page.locator('.saved-query-editor:visible .query-split-handle')
 await expect(handle).toBeVisible()
 const ratio=await handle.getAttribute('aria-valuenow'),saved=await page.evaluate(()=>localStorage.getItem('dbex.query-split.v1'))
 await handle.evaluate(el=>{
  const rect=el.getBoundingClientRect(),x=rect.left+3,y=rect.top+3
  el.dispatchEvent(new PointerEvent('pointerdown',{pointerId:11,button:0,clientX:x,clientY:y,bubbles:true,cancelable:true}))
  window.dispatchEvent(new PointerEvent('pointermove',{pointerId:11,clientX:x,clientY:y+75}))
 })
 await expect(handle).not.toHaveAttribute('aria-valuenow',ratio!)
 await page.evaluate(()=>window.dispatchEvent(new PointerEvent('pointercancel',{pointerId:11})))
 await expect(handle).toHaveAttribute('aria-valuenow',ratio!)
 expect(await page.evaluate(()=>localStorage.getItem('dbex.query-split.v1'))).toBe(saved)
 expect(await page.locator('body').evaluate(e=>e.classList.contains('query-resizing'))).toBe(false)
})
