import { expect, test, type Page } from '@playwright/test'
import { installBridge } from './fixtures/workbench-bridge'

test.use({ locale: 'zh-CN' })

async function ready(page: Page) {
  await installBridge(page)
  await page.addInitScript(() => {
    localStorage.setItem('dbex.language', 'zh-CN')
    localStorage.setItem('dbex.preferences.v1', JSON.stringify({ theme: 'classic-light', language: 'zh-CN', startup: 'empty' }))
    localStorage.setItem('dbex.inspector.v1', JSON.stringify({ open: true, tab: 'ddl', width: 310, expanded: false }))
  })
  await page.goto('/')
  await page.evaluate(() => {
    const bridge = (window as any).dbex, roots = bridge.roots, execute = bridge.execute
    bridge.roots = async (id: string) => [...await roots(id), { id: id + '-archive', label: 'archive', kind: 'database', database: 'archive' }]
    bridge.execute = async (id: string, operation: any) => {
      const response = await execute(id, operation)
      if (operation.action === 'mysql.inspect') response.inspection.definition = 'CREATE TABLE ' + operation.database + '.' + operation.entity + ' (id BIGINT PRIMARY KEY);'
      return response
    }
  })
  await page.locator('[data-connection-id="sql"]').getByRole('button', { name: '连接', exact: true }).click()
  await page.locator('.resource-node[data-object-kind="database"]').filter({ hasText: 'app' }).click()
  await page.locator('.object-list-panel:visible [data-catalog-id="app-users"]').click()
  const inspector = page.locator('.object-inspector:visible')
  await expect(inspector.locator('.inspector-definition')).toContainText('app.users')
  return inspector
}

async function deferOutput(page: Page, method: 'copyText' | 'exportFile') {
  await page.evaluate(method => {
    const w = window as any
    w.__b17Outputs = []
    w.dbex[method] = (...args: any[]) => {
      w.__b17Outputs.push(args)
      return new Promise((resolve, reject) => {
        w.__b17FinishOutput = (fail: boolean) => fail ? reject(Error('DDL_SOURCE_ERROR')) : resolve(method === 'exportFile' ? false : undefined)
      })
    }
  }, method)
}

for (const output of [{ method: 'copyText' as const, label: '复制语句' }, { method: 'exportFile' as const, label: '导出语句' }]) {
  test(`B17 ${output.method} completion stays with its original database even for same-named tables`, async ({ page }) => {
    const inspector = await ready(page)
    await deferOutput(page, output.method)
    await inspector.getByRole('button', { name: output.label, exact: true }).click()
    await page.locator('.resource-node[data-object-kind="database"]').filter({ hasText: 'archive' }).click()
    await page.locator('.object-list-panel:visible [data-catalog-id="archive-users"]').click()
    await expect(inspector.locator('.inspector-definition')).toContainText('archive.users')
    await page.evaluate(async () => {
      ;(window as any).__b17FinishOutput(true)
      await new Promise(requestAnimationFrame)
    })
    await expect(inspector.getByText('DDL_SOURCE_ERROR', { exact: true })).toHaveCount(0)
    const calls = await page.evaluate(() => (window as any).__b17Outputs)
    expect(calls).toHaveLength(1)
    expect(calls[0][output.method === 'copyText' ? 0 : 1]).toContain('app.users')
    expect(await page.evaluate(() => (window as any).__dbexCalls.some((c: any) => /\.(insert|update|delete|query)$/.test(c.action)))).toBe(false)
  })

  test(`B17 ${output.method} rejects duplicate submission and preserves cancellation semantics`, async ({ page }) => {
    const inspector = await ready(page)
    await deferOutput(page, output.method)
    const button = inspector.getByRole('button', { name: output.label, exact: true })
    await button.click()
    await expect(button).toBeDisabled()
    // A native dialog may already be opening: the handler must guard too.
    await button.dispatchEvent('click')
    expect(await page.evaluate(() => (window as any).__b17Outputs.length)).toBe(1)
    await page.evaluate(() => (window as any).__b17FinishOutput(false))
    await expect(button).toBeEnabled()
    if (output.method === 'exportFile') {
      await expect(inspector.getByText('语句已导出', { exact: true })).toHaveCount(0)
    } else {
      await expect(inspector.getByRole('status')).toHaveText('已复制到剪贴板')
    }
    await button.click()
    await page.evaluate(() => (window as any).__b17FinishOutput(true))
    await expect(inspector.getByRole('alert')).toHaveText('DDL_SOURCE_ERROR')
    await expect(button).toBeEnabled()
  })
}

test('B17 returning to the DDL tab cannot resurrect a completed action from an earlier visit', async ({ page }) => {
  const inspector = await ready(page)
  await deferOutput(page, 'copyText')
  await inspector.getByRole('button', { name: '复制语句', exact: true }).click()
  await inspector.getByRole('button', { name: '对象信息', exact: true }).click()
  await inspector.getByRole('button', { name: 'DDL', exact: true }).click()
  await page.evaluate(async () => { (window as any).__b17FinishOutput(true); await new Promise(requestAnimationFrame) })
  await expect(inspector.getByText('DDL_SOURCE_ERROR', { exact: true })).toHaveCount(0)
  await expect(inspector.locator('.inspector-definition')).toContainText('app.users')
})

test('B17 detail commands support keyboard movement without consuming IME composition', async ({ page }) => {
  const inspector = await ready(page)
  const info = inspector.getByRole('button', { name: '对象信息', exact: true })
  const ddl = inspector.getByRole('button', { name: 'DDL', exact: true })
  const close = inspector.getByRole('button', { name: '关闭', exact: true })
  await info.focus()
  await info.dispatchEvent('keydown', { key: 'ArrowRight', isComposing: true, bubbles: true })
  await expect(info).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(ddl).toBeFocused()
  await page.keyboard.press('End')
  await expect(close).toBeFocused()
  await page.keyboard.press('Home')
  await expect(info).toBeFocused()
  await page.evaluate(() => { document.documentElement.dir = 'rtl' })
  await page.keyboard.press('ArrowLeft')
  await expect(ddl).toBeFocused()
  await expect(inspector.locator('.inspector-definition')).toContainText('app.users')
})
