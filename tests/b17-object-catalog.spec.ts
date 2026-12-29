import {expect,test,type Page} from '@playwright/test'
import {installBridge} from './fixtures/workbench-bridge'

test.use({locale:'zh-CN'})

async function ready(page:Page){
 await installBridge(page)
 await page.addInitScript(()=>{
  localStorage.setItem('dbex.language','zh-CN')
  localStorage.setItem('dbex.preferences.v1',JSON.stringify({theme:'classic-light',language:'zh-CN',startup:'empty'}))
  localStorage.setItem('dbex.inspector.v1',JSON.stringify({open:true,tab:'ddl',width:310,expanded:false}))
 })
 await page.goto('/')
 await page.evaluate(()=>{
  const w=window as any,bridge=w.dbex,children=bridge.children.bind(bridge),execute=bridge.execute.bind(bridge)
  w.__dbexMultiFixture=true
  w.__b17Catalog={inspections:[] as string[],hold:'',pending:false,overlap:false,release:()=>{}}
  bridge.children=async(id:string,database:string,category?:string)=>{
   const result=await children(id,database,category)
   return id==='sql'?[...result,{id:database+'-audit',label:'audit',database,entity:'audit',kind:'table'}]:result
  }
  bridge.execute=async(id:string,op:any)=>{
   const state=w.__b17Catalog
   if(op.action==='mysql.inspect'){
    state.inspections.push(op.entity)
    if(state.hold===op.entity){
     state.hold='';state.pending=true
     await new Promise<void>(resolve=>{state.release=resolve})
     state.pending=false
    }
    const response=await execute(id,op)
    response.inspection.definition='CREATE TABLE '+op.entity+' (id BIGINT PRIMARY KEY);'
    return response
   }
   if(state.pending&&op.action==='mysql.query')state.overlap=true
   return execute(id,op)
  }
 })
 await page.locator('[data-connection-id="sql"]').getByRole('button',{name:'连接',exact:true}).click()
 await page.locator('.resource-list[data-active-session="true"] .resource-node[data-object-kind="database"]').first().click()
 const catalog=page.locator('.object-list-panel:visible')
 await expect(catalog.locator('tr[data-catalog-id]')).toHaveCount(3)
 return catalog
}

test('B17 filtering a multi-selection retains surviving objects and updates the detail target',async({page})=>{
 const catalog=await ready(page),owners=catalog.locator('[data-catalog-id="app-owners"]'),users=catalog.locator('[data-catalog-id="app-users"]')
 await owners.click();await users.click({modifiers:['ControlOrMeta']})
 await expect(catalog.locator('tr[aria-selected="true"]')).toHaveCount(2)
 await catalog.getByRole('textbox',{name:'查找数据库对象',exact:true}).fill('owners')
 await expect(owners).toHaveAttribute('aria-selected','true')
 await expect(catalog.getByRole('button',{name:'打开',exact:true})).toBeEnabled()
 await expect(page.locator('.object-inspector:visible .inspector-object-header strong')).toHaveText('owners')
 await expect(page.locator('.object-inspector:visible .inspector-definition')).toContainText('CREATE TABLE owners')
 await expect(page.locator('.object-tabbar:visible .object-tab')).toHaveCount(0)
 // Refresh replaces tree node objects. Returning to that same catalog must
 // preserve its filter and selection, not treat the new reference as a new scope.
 await page.locator('.connection-item[data-connection-id="sql"]').getByRole('button',{name:'连接菜单',exact:true}).click()
 await page.locator('.connection-main-menu').getByRole('button',{name:'刷新数据库',exact:true}).click()
 const database=page.locator('.resource-list[data-active-session="true"] .resource-node[data-object-kind="database"]').first()
 await expect(database).toBeEnabled();await database.click()
 await expect(catalog.getByRole('textbox',{name:'查找数据库对象',exact:true})).toHaveValue('owners')
 await expect(owners).toHaveAttribute('aria-selected','true')
 await expect(catalog.locator('tr[data-catalog-id]')).toHaveCount(1)
})

test('B17 keyboard focus moves independently of selection and Shift Space selects the visual range',async({page})=>{
 const catalog=await ready(page),audit=catalog.locator('[data-catalog-id="app-audit"]'),users=catalog.locator('[data-catalog-id="app-users"]')
 await audit.click();await audit.press('ControlOrMeta+End')
 await expect(users).toBeFocused()
 await expect(catalog.locator('tr[aria-selected="true"]')).toHaveCount(1)
 await expect(audit).toHaveAttribute('aria-selected','true')
 await users.press('Shift+Space')
 await expect(catalog.locator('tr[aria-selected="true"]')).toHaveCount(3)
 await expect(catalog.locator('tr[data-catalog-id][tabindex="0"]')).toHaveCount(1)
 await expect(page.locator('.object-tabbar:visible .object-tab')).toHaveCount(0)
})

test('B17 selecting all stays responsive during an inspection and never overlaps a data query',async({page})=>{
 const catalog=await ready(page),audit=catalog.locator('[data-catalog-id="app-audit"]')
 await page.evaluate(()=>{(window as any).__b17Catalog.hold='audit'})
 await audit.click()
 await expect.poll(()=>page.evaluate(()=>(window as any).__b17Catalog.pending)).toBe(true)
 await audit.press('ControlOrMeta+A')
 await expect(catalog.locator('tr[aria-selected="true"]')).toHaveCount(3)
 await expect(page.locator('.object-tabbar:visible .object-tab')).toHaveCount(0)
 await page.evaluate(()=>{(window as any).__b17Catalog.release()})
 await expect(page.locator('.object-inspector:visible .inspector-definition')).toContainText('CREATE TABLE audit')
 expect(await page.evaluate(()=>(window as any).__b17Catalog.overlap)).toBe(false)
})

test('B17 returning to an object before its pending preview finishes reuses the result once',async({page})=>{
 const catalog=await ready(page),users=catalog.locator('[data-catalog-id="app-users"]'),owners=catalog.locator('[data-catalog-id="app-owners"]')
 await page.evaluate(()=>{(window as any).__b17Catalog.hold='users'})
 await users.click()
 await expect.poll(()=>page.evaluate(()=>(window as any).__b17Catalog.pending)).toBe(true)
 await owners.click();await users.click()
 await page.evaluate(()=>{(window as any).__b17Catalog.release()})
 await expect(page.locator('.object-inspector:visible .inspector-definition')).toContainText('CREATE TABLE users')
 // Cross the catalog's 70 ms debounce so an accidental second read cannot pass unnoticed.
 await page.waitForTimeout(150)
 expect(await page.evaluate(()=>(window as any).__b17Catalog.inspections)).toEqual(['users'])
 await expect(catalog.locator('tr[aria-selected="true"]')).toHaveCount(1)
 await expect(page.locator('.object-tabbar:visible .object-tab')).toHaveCount(0)
})

test('B17 search hands keyboard focus to the filtered result and Enter opens that object',async({page})=>{
 const catalog=await ready(page),search=catalog.getByRole('textbox',{name:'查找数据库对象',exact:true}),owners=catalog.locator('[data-catalog-id="app-owners"]')
 await search.fill('owners');await search.press('ArrowDown')
 await expect(owners).toBeFocused()
 await expect(owners).toHaveAttribute('aria-selected','true')
 await owners.press('Enter')
 await expect(page.locator('.object-tabbar:visible .object-tab-main')).toContainText('owners')
 await expect(page.locator('.workbench:visible .data-table')).toContainText('Ada')
})
