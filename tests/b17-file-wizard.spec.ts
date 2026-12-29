import { expect, test, type Page } from '@playwright/test'
import { installBridge } from './fixtures/workbench-bridge'

test.use({ locale: 'zh-CN' })

async function start(page: Page) {
  await installBridge(page)
  await page.addInitScript(() => {
    localStorage.setItem('dbex.language', 'zh-CN')
    localStorage.setItem('dbex.preferences.v1', JSON.stringify({ theme: 'classic-light', language: 'zh-CN', startup: 'empty' }))
  })
  await page.goto('/')
  await page.locator('.connection-item').filter({ hasText: 'MySQL Local' }).getByTitle('连接', { exact: true }).click()
  const tree = page.locator('.resource-list[data-active-session="true"]')
  await tree.locator('[data-object-kind="database"]').filter({ hasText: 'app' }).click()
  await tree.locator('[data-object-kind="table"]').filter({ hasText: 'users' }).click()
  await expect(page.locator('.workbench:visible .data-table tbody tr').first()).toContainText('Ada')
}

async function openWizard(page: Page, direction: 'import' | 'export' = 'import') {
  const action = direction === 'import' ? '导入' : '导出'
  await page.locator('.workbench:visible').getByRole('button', { name: action, exact: true }).click()
  await page.getByRole('menu', { name: action, exact: true }).getByRole('menuitem', { name: `流式${action}向导`, exact: true }).click()
  const dialog = page.getByRole('dialog', { name: `流式${action}向导`, exact: true })
  await expect(dialog).toBeVisible()
  return dialog
}

test('file export cannot execute after field discovery fails and can retry discovery', async ({ page }) => {
  await start(page)
  await page.evaluate(() => {
    const bridge = (window as any).dbex, execute = bridge.execute
    let first = true
    bridge.execute = async (id: string, input: any) => {
      if (input.action === 'mysql.structure' && first) { first = false; throw Error('metadata denied') }
      return execute(id, input)
    }
  })
  const dialog = await openWizard(page, 'export')
  await expect(dialog.getByRole('alert')).toContainText('metadata denied')
  await expect(dialog.getByRole('button', { name: '确认执行', exact: true })).toBeDisabled()
  await dialog.getByRole('button', { name: '重新读取字段', exact: true }).click()
  await expect(dialog.getByRole('button', { name: '确认执行', exact: true })).toBeEnabled()
  expect(await page.evaluate(() => (window as any).__dbexCalls.some((call: any) => call.action === 'startFileTransfer'))).toBe(false)
})

test('a failed replacement preview cannot execute the previous file token', async ({ page }) => {
  await start(page)
  const dialog = await openWizard(page)
  await dialog.getByRole('button', { name: '选择数据文件', exact: true }).click()
  await dialog.getByRole('button', { name: '启用写入', exact: true }).click()
  await expect(dialog.getByRole('button', { name: '确认执行', exact: true })).toBeEnabled()
  await page.evaluate(() => { (window as any).dbex.pickDataFile = async () => { throw Error('new file is malformed') } })
  await dialog.getByRole('button', { name: '选择数据文件', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('new file is malformed')
  await expect(dialog.getByRole('button', { name: '确认执行', exact: true })).toBeDisabled()
  await expect(dialog.locator('.file-sample')).toHaveCount(0)
  expect(await page.evaluate(() => (window as any).__dbexCalls.some((call: any) => call.action === 'startFileTransfer'))).toBe(false)
})

test('cancelled file selection preserves its preview but rejected worksheets require a fresh preview', async ({ page }) => {
  await start(page)
  const dialog = await openWizard(page)
  await dialog.getByLabel('格式', { exact: true }).selectOption('xlsx')
  await dialog.getByRole('button', { name: '选择数据文件', exact: true }).click()
  await dialog.getByRole('button', { name: '启用写入', exact: true }).click()
  await page.evaluate(() => {
    ;(window as any).dbex.pickDataFile = async () => undefined
    ;(window as any).dbex.selectFileWorksheet = async () => { throw Error('worksheet has incompatible headings') }
  })
  await dialog.getByRole('button', { name: '选择数据文件', exact: true }).click()
  await expect(dialog.locator('.file-sample')).toContainText('New record')
  await expect(dialog.getByRole('button', { name: '确认执行', exact: true })).toBeEnabled()
  await dialog.getByLabel('Excel 工作表', { exact: true }).selectOption('Second')
  await expect(dialog.getByRole('alert')).toContainText('worksheet has incompatible headings')
  await expect(dialog.getByRole('button', { name: '确认执行', exact: true })).toBeDisabled()
  expect(await page.evaluate(() => (window as any).__dbexCalls.some((call: any) => call.action === 'startFileTransfer'))).toBe(false)
})

test('pending execution freezes all configuration and keeps keyboard focus inside the wizard', async ({ page }) => {
  await start(page)
  const dialog = await openWizard(page)
  await dialog.getByRole('button', { name: '选择数据文件', exact: true }).click()
  await dialog.getByRole('button', { name: '启用写入', exact: true }).click()
  await page.evaluate(() => {
    ;(window as any).__b17SubmittedFiles = []
    ;(window as any).dbex.startFileTransfer = (_id: string, request: any) => new Promise(resolve => {
      ;(window as any).__b17SubmittedFiles.push(JSON.parse(JSON.stringify(request)))
      ;(window as any).__b17FinishFileStart = () => resolve(undefined)
    })
  })
  await dialog.getByRole('button', { name: '确认执行', exact: true }).click()
  await expect(dialog.getByLabel('写入模式', { exact: true })).toBeDisabled()
  await expect(dialog.getByLabel('配置名称', { exact: true })).toBeDisabled()
  await expect(dialog.locator('.file-mapping tbody select').first()).toBeDisabled()
  // Native disabled state is complemented by a handler guard.
  await dialog.getByRole('button', { name: '确认执行', exact: true }).dispatchEvent('click')
  await page.keyboard.press('Tab')
  expect(await dialog.evaluate(el => el.contains(document.activeElement))).toBe(true)
  await page.keyboard.press('Escape')
  await expect(dialog).toBeVisible()
  await page.evaluate(() => (window as any).__b17FinishFileStart())
  await expect(dialog.getByLabel('写入模式', { exact: true })).toBeEnabled()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  expect(await page.evaluate(() => (window as any).__b17SubmittedFiles)).toEqual([expect.objectContaining({ direction: 'import', database: 'app', entity: 'users', policy: 'append', mapping: [{ source: 'name', target: 'name', conversion: 'auto' }] })])
})

test('an immediately completed import refreshes its source exactly once', async ({ page }) => {
  await start(page)
  const dialog = await openWizard(page)
  await dialog.getByRole('button', { name: '选择数据文件', exact: true }).click()
  await dialog.getByRole('button', { name: '启用写入', exact: true }).click()
  const before = await page.evaluate(() => (window as any).__dbexCalls.filter((call: any) => call.action === 'mysql.browse').length)
  await page.evaluate(() => {
    ;(window as any).dbex.startFileTransfer = async () => ({ id: 'immediate-file', direction: 'import', state: 'completed', read: 2, committed: 2, skipped: 0, bytes: 120, file: 'done.jsonl' })
  })
  await dialog.getByRole('button', { name: '确认执行', exact: true }).click()
  await expect(dialog).toContainText('操作已完成')
  await expect.poll(() => page.evaluate(() => (window as any).__dbexCalls.filter((call: any) => call.action === 'mysql.browse').length)).toBe(before + 1)
})

test('mapping actions expose unmapped and duplicate targets before any write', async ({ page }) => {
  await start(page)
  await page.evaluate(() => {
    const bridge = (window as any).dbex, execute = bridge.execute
    bridge.execute = async (id: string, input: any) => {
      const result = await execute(id, input)
      return input.action === 'mysql.structure' ? { ...result, rows: [...result.rows, { name: 'email', type: 'varchar', key: '' }] } : result
    }
    ;(window as any).dbex.pickDataFile = async () => ({ token: crypto.randomUUID(), name: 'two-fields.csv', size: 50, format: 'csv', delimiter: ',', fields: ['name', 'legacy_email'], sample: [{ name: 'New user', legacy_email: 'new@example.test' }] })
  })
  const dialog = await openWizard(page)
  await dialog.getByLabel('格式', { exact: true }).selectOption('csv')
  await dialog.getByRole('button', { name: '选择数据文件', exact: true }).click()
  await dialog.getByRole('button', { name: '启用写入', exact: true }).click()
  await expect(dialog.getByLabel('目标字段 · name', { exact: true })).toHaveValue('name')
  await expect(dialog.getByLabel('目标字段 · legacy_email', { exact: true })).toHaveValue('')
  await dialog.getByRole('button', { name: '按顺序映射', exact: true }).click()
  await expect(dialog.getByLabel('目标字段 · name', { exact: true })).toHaveValue('id')
  await expect(dialog.getByLabel('目标字段 · legacy_email', { exact: true })).toHaveValue('name')
  await dialog.getByRole('button', { name: '按名称映射', exact: true }).click()
  await dialog.getByLabel('目标字段 · legacy_email', { exact: true }).selectOption('name')
  await expect(dialog.getByRole('alert')).toContainText('多个源字段不能写入同一个目标字段')
  await expect(dialog.getByRole('button', { name: '确认执行', exact: true })).toBeDisabled()
  await dialog.getByRole('button', { name: '清除映射', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('请至少映射一个目标字段')
  await dialog.getByRole('button', { name: '按名称映射', exact: true }).click()
  await dialog.getByLabel('目标字段 · legacy_email', { exact: true }).selectOption('email')
  await expect(dialog.getByRole('button', { name: '确认执行', exact: true })).toBeEnabled()
  await expect(dialog.locator('.file-execution-summary')).toContainText('app / users')
  expect(await page.evaluate(() => (window as any).__dbexCalls.some((call: any) => call.action === 'startFileTransfer'))).toBe(false)
})

test('export includes generated values but rejects incomplete field metadata', async ({ page }) => {
  await start(page)
  await page.evaluate(() => {
    const bridge = (window as any).dbex, execute = bridge.execute
    bridge.execute = async (id: string, input: any) => {
      const result = await execute(id, input)
      if (input.action !== 'mysql.structure') return result
      return { ...result, rows: [...result.rows, { Field: 'display_label', Type: 'varchar(200)', Extra: 'VIRTUAL GENERATED' }] }
    }
  })
  let dialog = await openWizard(page, 'export')
  await dialog.getByLabel('格式', { exact: true }).selectOption('csv')
  await expect(dialog.getByLabel('display_label', { exact: true })).toBeChecked()
  await dialog.getByRole('button', { name: '关闭', exact: true }).click()
  await page.evaluate(() => {
    const bridge = (window as any).dbex, execute = bridge.execute
    bridge.execute = async (id: string, input: any) => {
      const result = await execute(id, input)
      return input.action === 'mysql.structure' ? { ...result, truncated: true } : result
    }
  })
  dialog = await openWizard(page, 'export')
  await expect(dialog.getByRole('alert')).toContainText('字段信息不完整')
  await expect(dialog.getByRole('button', { name: '确认执行', exact: true })).toBeDisabled()
})
