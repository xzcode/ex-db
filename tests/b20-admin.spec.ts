import {expect,test} from '@playwright/test'
import {installBridge} from './fixtures/workbench-bridge'
test.use({locale:'zh-CN'})
test('B20 failed account directory refresh removes the old selection and retries the requested filter',async({page})=>{
 await installBridge(page)
 await page.addInitScript(()=>{localStorage.setItem('dbex.language','zh-CN');localStorage.setItem('dbex.preferences.v1',JSON.stringify({language:'zh-CN',startup:'empty'}))})
 await page.goto('/')
 await page.locator('.connection-item').filter({hasText:'MySQL Local'}).getByTitle('连接',{exact:true}).click()
 await page.getByRole('button',{name:'用户与权限',exact:true}).click()
 const panel=page.getByRole('dialog',{name:'用户与权限',exact:true})
 const rows=panel.locator('.account-list-table tbody tr')
 await rows.filter({hasText:'%'}).click()
 await expect(panel.locator('.account-grants')).toBeVisible()
 await page.evaluate(()=>{
  const api=(window as any).dbex,original=api.execute.bind(api);let fail=true
  api.execute=async(id:string,op:any)=>{if(op.action==='mysql.accounts'&&op.search==='app_reader'&&fail){fail=false;throw Error('B20 directory failed')}return original(id,op)}
 })
 await panel.getByLabel('搜索账户或 Host',{exact:true}).fill('app_reader')
 await panel.getByRole('button',{name:'搜索',exact:true}).click()
 await expect(panel.getByRole('alert')).toContainText('B20 directory failed')
 await expect(rows).toHaveCount(0)
 await expect(panel.locator('.account-grants')).toHaveCount(0)
 await panel.getByRole('button',{name:'刷新',exact:true}).click()
 await expect(rows).toHaveCount(2)
 await rows.filter({hasText:'%'}).press('Space')
 await expect(panel.locator('.account-grants')).toBeVisible()
})
test('B20 maintenance filter preserves and discloses the exact selected object scope',async({page})=>{
 await installBridge(page)
 await page.addInitScript(()=>{localStorage.setItem('dbex.language','zh-CN');localStorage.setItem('dbex.preferences.v1',JSON.stringify({language:'zh-CN',startup:'empty'}))})
 await page.goto('/')
 await page.locator('.connection-item').filter({hasText:'MySQL Local'}).getByTitle('连接',{exact:true}).click()
 await page.evaluate(()=>{(window as any).__dbexMultiFixture=true})
 await page.locator('.resource-node[data-object-kind="database"]').filter({hasText:'app'}).first().click({button:'right'})
 await page.locator('.database-context-menu:visible').getByRole('button',{name:/数据库维护/}).click()
 const panel=page.getByRole('dialog',{name:'数据库维护',exact:true})
 await panel.getByLabel('选择可见对象',{exact:true}).check()
 await panel.getByLabel('搜索',{exact:true}).fill('owners')
 await expect(panel.locator('.maintenance-selection')).toContainText('筛选隐藏 1 个已选对象')
 await expect(panel.locator('.maintenance-details pre').first()).toContainText('users')
 await panel.getByRole('button',{name:'清除选择',exact:true}).click()
 await expect(panel.getByRole('button',{name:'确认执行',exact:true})).toBeDisabled()
})

