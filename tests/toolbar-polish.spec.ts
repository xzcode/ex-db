import { expect, test, type Page } from '@playwright/test'
import { installBridge } from './fixtures/workbench-bridge'

test.use({locale:'zh-CN'})

async function openCollection(page:Page,theme='classic-light',language='zh-CN'){
  await installBridge(page)
  await page.addInitScript(({theme,language})=>{
    localStorage.setItem('dbex.language',language)
    localStorage.setItem('dbex.preferences.v1',JSON.stringify({theme,language,startup:'empty',layout:{showToolbarLabels:true}}))
    localStorage.setItem('dbex.inspector.v1',JSON.stringify({open:true,tab:'ddl',width:310,expanded:false}))
  },{theme,language})
  await page.goto('/')
  await page.locator('.connection-item').filter({hasText:'Mongo Local'}).getByTitle(language==='en'?'Connect':'连接',{exact:true}).click()
  const tree=page.locator('.resource-list[data-active-session="true"]')
  await tree.locator('.resource-node').filter({hasText:'app'}).first().click()
  await tree.locator('.resource-node[data-object-category="collections"]').click()
  await tree.locator('.child-node').filter({hasText:'users'}).click()
  const workbench=page.locator('.workbench:visible')
  await expect(workbench.locator('.data-table tbody tr').first()).toContainText('Ada')
  await expect(page.locator('.object-inspector:visible .inspector-definition')).toContainText('createCollection')
  return workbench
}

test('grouped data menus preserve readonly gates, native export and keyboard focus',async({page})=>{
  const workbench=await openCollection(page), actions=workbench.locator('.browser-top-toolbar')
  const importButton=actions.getByRole('button',{name:'导入',exact:true})
  await importButton.focus();await page.keyboard.press('ArrowDown')
  const importMenu=page.getByRole('menu',{name:'导入',exact:true})
  await expect(importMenu).toBeVisible()
  await expect(importMenu.getByRole('menuitem',{name:'流式导入向导',exact:true})).toBeFocused()
  await expect(importMenu.getByRole('menuitem',{name:'导入 EJSON',exact:true})).toBeDisabled()
  await expect(importMenu.getByRole('menuitem',{name:'粘贴新增记录',exact:true})).toBeDisabled()
  await page.keyboard.press('Escape');await expect(importMenu).toHaveCount(0);await expect(importButton).toBeFocused()

  const exportButton=actions.getByRole('button',{name:'导出',exact:true})
  await exportButton.focus();await page.keyboard.press('ArrowUp')
  const exportMenu=page.getByRole('menu',{name:'导出',exact:true}), csv=exportMenu.getByRole('menuitem',{name:'导出当前页 CSV',exact:true})
  await expect(csv).toBeFocused()
  await page.keyboard.press('Home');await expect(exportMenu.getByRole('menuitem',{name:'流式导出向导',exact:true})).toBeFocused()
  await page.keyboard.press('End');await expect(csv).toBeFocused()
  await page.keyboard.press('Enter');await expect(exportMenu).toHaveCount(0)
  await expect.poll(()=>page.evaluate(()=>(window as any).__dbexCalls.filter((call:any)=>call.action==='export'&&call.format==='csv').length)).toBe(1)
  expect(await page.evaluate(()=>(window as any).__dbexCalls.filter((call:any)=>['mongo.insert','mongo.replace','mongo.remove','mysql.update','mysql.delete'].includes(call.action)))).toEqual([])
})

test('command bars support keyboard navigation and one popup without shortcuts reaching the grid',async({page})=>{
  const workbench=await openCollection(page), main=page.getByRole('toolbar',{name:'工作区工具栏',exact:true})
  await main.getByRole('button',{name:'数据库模型',exact:true}).focus()
  await page.keyboard.press('End');await expect(main.locator('.preferences-button')).toBeFocused()
  await page.keyboard.press('Home');await expect(main.locator('.sidebar-toggle-button')).toBeFocused()
  await workbench.locator('.data-table tbody tr').first().locator('[data-grid-field="name"]').click()
  const selectionButton=workbench.getByRole('button',{name:'选区操作',exact:true})
  await selectionButton.click()
  const selectionMenu=page.getByRole('menu',{name:'选区操作',exact:true})
  await expect(selectionMenu).toBeVisible()
  await expect(selectionMenu.getByRole('menuitem',{name:'复制含 NULL 标记',exact:true})).toBeEnabled()
  // Readonly grids retain their existing omission of write-only fill actions.
  await expect(selectionMenu.getByRole('menuitem',{name:'填充选区',exact:true})).toHaveCount(0)
  const tabs=await page.locator('.object-tab:visible').count()
  await page.keyboard.press('ControlOrMeta+Shift+X')
  await expect(page.locator('.object-tab:visible')).toHaveCount(tabs)
  await expect(selectionMenu).toBeVisible()
  await workbench.locator('.browser-top-toolbar').getByRole('button',{name:'数据工具',exact:true}).click()
  await expect(selectionMenu).toHaveCount(0)
  await expect(page.locator('[data-ui-tool-menu]')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(workbench.locator('.browser-top-toolbar').getByRole('button',{name:'数据工具',exact:true})).toBeFocused()
  await selectionButton.click();await page.keyboard.press('Tab')
  await expect(page.locator('[data-ui-tool-menu]')).toHaveCount(0)
  expect(await page.evaluate(()=>document.activeElement?.closest('[data-ui-tool-menu]'))).toBeNull()
})

test('an empty query export menu retains keyboard focus when every action is disabled',async({page})=>{
  const workbench=await openCollection(page)
  await page.evaluate(()=>{
    const bridge=(window as any).dbex,execute=bridge.execute.bind(bridge)
    bridge.execute=async(id:string,operation:any)=>operation.action==='mongo.aggregate'?{columns:[],rows:[],queryReadOnly:true}:execute(id,operation)
  })
  await workbench.getByRole('button',{name:'Aggregation',exact:true}).click()
  await workbench.getByRole('button',{name:'运行 Aggregation',exact:true}).click()
  const trigger=workbench.locator('.aggregation-action-toolbar').getByRole('button',{name:'导出',exact:true})
  await trigger.click()
  const menu=page.getByRole('menu',{name:'导出',exact:true})
  await expect(menu.getByRole('menuitem',{name:'导出当前页 JSON',exact:true})).toBeDisabled()
  await expect(menu.getByRole('menuitem',{name:'导出当前页 CSV',exact:true})).toBeDisabled()
  await expect(menu).toBeFocused()
  await page.keyboard.press('Escape');await expect(menu).toHaveCount(0);await expect(trigger).toBeFocused()
  await trigger.click();await page.keyboard.press('Tab');await expect(menu).toHaveCount(0)
})

for(const variant of [{theme:'classic-light',language:'zh-CN'},{theme:'dark',language:'zh-CN'},{theme:'light',language:'en'}]){
  test(`toolbar layout stays usable with an open inspector: ${variant.theme} / ${variant.language}`,async({page},testInfo)=>{
    const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message))
    const workbench=await openCollection(page,variant.theme,variant.language)
    await workbench.locator('.data-table tbody tr').first().locator('[data-grid-field="name"]').click()
    for(const width of [1440,1120,960]){
      await page.setViewportSize({width,height:960})
      const sizes=await page.evaluate(()=>{
        const measure=(selector:string)=>{
          const node=Array.from(document.querySelectorAll<HTMLElement>(selector)).find(el=>el.getClientRects().length)!
          const rect=node.getBoundingClientRect()
          return {height:rect.height,width:rect.width,scroll:node.scrollWidth,client:node.clientWidth,left:rect.left,right:rect.right}
        }
        return {main:measure('.top-actions'),data:measure('.workbench .browser-top-toolbar'),grid:measure('.grid-command-row')}
      })
      expect(sizes.main.scroll).toBeLessThanOrEqual(sizes.main.client+1)
      expect(sizes.data.scroll).toBeLessThanOrEqual(sizes.data.client+1)
      expect(sizes.grid.scroll).toBeLessThanOrEqual(sizes.grid.client+1)
      expect(sizes.data.height).toBeLessThanOrEqual(42)
      expect(sizes.grid.height).toBeLessThanOrEqual(width===1440?34:70)
      const label=variant.language==='en'?'Data tools':'数据工具'
      await workbench.locator('.browser-top-toolbar').getByRole('button',{name:label,exact:true}).click()
      const popup=page.getByRole('menu',{name:label,exact:true})
      await expect(popup).toBeVisible()
      const bounds=await popup.boundingBox();expect(bounds).toBeTruthy()
      expect(bounds!.x).toBeGreaterThanOrEqual(7)
      expect(bounds!.x+bounds!.width).toBeLessThanOrEqual(width-7)
      expect(bounds!.y).toBeGreaterThanOrEqual(7)
      expect(bounds!.y+bounds!.height).toBeLessThanOrEqual(953)
      await page.keyboard.press('Escape')
      if(width===1440){await page.evaluate(async()=>{await document.fonts.ready});await page.screenshot({path:testInfo.outputPath(`toolbar-${variant.theme}.png`)})}
    }
    expect(errors).toEqual([])
  })
}
