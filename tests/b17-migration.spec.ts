import { expect, test, type Locator, type Page } from '@playwright/test'
import { installBridge } from './fixtures/workbench-bridge'

test.use({ locale: 'zh-CN' })

async function start(page: Page) {
  await installBridge(page)
  await page.addInitScript(() => {
    localStorage.setItem('dbex.language', 'zh-CN')
    localStorage.setItem('dbex.preferences.v1', JSON.stringify({ language: 'zh-CN', theme: 'classic-light', startup: 'empty' }))
  })
  await page.goto('/')
}

async function openTransfer(page: Page, targetId = 'sql2') {
  await page.getByRole('button', { name: '数据传输', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '数据库同步与迁移', exact: true })
  const source = dialog.locator('.migration-endpoint').nth(0), target = dialog.locator('.migration-endpoint').nth(1)
  await source.getByLabel('连接名称', { exact: true }).selectOption('sql')
  await source.getByLabel('数据库', { exact: true }).selectOption('app')
  await dialog.getByLabel('传输模式', { exact: true }).selectOption('data')
  await target.getByLabel('连接名称', { exact: true }).selectOption(targetId)
  if (targetId === 'mongo') {
    await target.getByLabel('数据库', { exact: true }).fill('app')
    await target.getByLabel('数据库', { exact: true }).press('Tab')
  } else await target.getByLabel('数据库', { exact: true }).selectOption('other')
  await dialog.locator('.migration-object-list label').filter({ hasText: 'users' }).getByRole('checkbox').check()
  return dialog
}

async function mappedTransfer(page: Page, targetId = 'sql2') {
  const dialog = await openTransfer(page, targetId)
  await dialog.getByLabel('启用对象及字段映射', { exact: true }).check()
  await expect(dialog.getByLabel('目标对象', { exact: true })).toHaveValue('users')
  return dialog
}

async function preview(dialog: Locator) {
  await dialog.getByRole('button', { name: '比较 / 生成计划', exact: true }).click()
  await expect(dialog.locator('.migration-plan-list tbody tr')).toHaveCount(1)
}

test('the active transfer tab and a history round trip preserve data mode, object selection and the reviewed plan', async ({ page }) => {
  await start(page)
  const dialog = await openTransfer(page)
  await preview(dialog)
  await dialog.locator('.migration-tabs').getByRole('button', { name: '数据传输', exact: true }).click()
  await expect(dialog.getByLabel('传输模式', { exact: true })).toHaveValue('data')
  await expect(dialog.locator('.migration-object-list label').filter({ hasText: 'users' }).getByRole('checkbox')).toBeChecked()
  await expect(dialog.getByRole('button', { name: '确认执行', exact: true })).toBeEnabled()
  await dialog.locator('.migration-tabs').getByRole('button', { name: '任务记录', exact: true }).click()
  await dialog.locator('.migration-tabs').getByRole('button', { name: '数据传输', exact: true }).click()
  await expect(dialog.getByLabel('传输模式', { exact: true })).toHaveValue('data')
  await expect(dialog.getByRole('button', { name: '确认执行', exact: true })).toBeEnabled()
  expect(await page.evaluate(() => (window as any).__dbexCalls.filter((c: any) => c.action === 'runMigration'))).toHaveLength(0)
})

test('a failed source catalog switch cannot expose the previous database objects as current', async ({ page }) => {
  await start(page)
  await page.evaluate(() => {
    const bridge = (window as any).dbex, original = bridge.migrationCatalog
    bridge.migrationCatalog = async (id: string, database?: string) => {
      if (id === 'sql' && database === 'unavailable') throw Error('CATALOG_UNAVAILABLE: database is offline')
      const value = await original(id, database)
      return id === 'sql' ? { ...value, databases: ['app', 'unavailable'] } : value
    }
  })
  const dialog = await openTransfer(page)
  await preview(dialog)
  await dialog.locator('.migration-endpoint').first().getByLabel('数据库', { exact: true }).selectOption('unavailable')
  await expect(dialog.getByRole('alert')).toContainText('CATALOG_UNAVAILABLE')
  await expect(dialog.locator('.migration-object-list input[type="checkbox"]')).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: '比较 / 生成计划', exact: true })).toBeDisabled()
  await expect(dialog.getByRole('button', { name: '确认执行', exact: true })).toBeDisabled()
  await dialog.locator('.migration-endpoint').first().getByLabel('数据库', { exact: true }).selectOption('app')
  await expect(dialog.locator('.migration-object-list input[type="checkbox"]')).toHaveCount(2)
})

test('pending field discovery keeps its source, target and dialog view stable, then releases every control', async ({ page }) => {
  await start(page)
  const dialog = await mappedTransfer(page)
  await page.evaluate(() => {
    const bridge = (window as any).dbex, original = bridge.migrationFields
    bridge.migrationFields = (id: string, db: string, object: string) => id === 'sql'
      ? new Promise(resolve => { (window as any).__b17Fields = async () => resolve(await original(id, db, object)) })
      : original(id, db, object)
  })
  await dialog.getByRole('button', { name: '加载字段', exact: true }).click()
  await expect(dialog.locator('.migration-tabs').getByRole('button', { name: '任务记录', exact: true })).toBeDisabled()
  await expect(dialog.locator('.migration-tabs').getByRole('button', { name: '结构同步', exact: true })).toBeDisabled()
  await expect(dialog.locator('.migration-object-list input').first()).toBeDisabled()
  await expect(dialog.getByLabel('写入模式', { exact: true })).toBeDisabled()
  await expect(dialog.locator('.migration-endpoint').first().getByRole('button', { name: '刷新', exact: true })).toBeDisabled()
  await page.evaluate(() => (window as any).__b17Fields())
  await expect(dialog.getByLabel('源字段 1', { exact: true })).toHaveValue('id')
  await expect(dialog.locator('.migration-tabs').getByRole('button', { name: '任务记录', exact: true })).toBeEnabled()
  await dialog.locator('.migration-tabs').getByRole('button', { name: '任务记录', exact: true }).click()
  await dialog.locator('.migration-tabs').getByRole('button', { name: '数据传输', exact: true }).click()
  await expect(dialog.getByLabel('源字段 1', { exact: true })).toHaveValue('id')
  await expect(dialog.getByRole('button', { name: '比较 / 生成计划', exact: true })).toBeEnabled()
})

test('changing a mapping target retains an invalid SQL parameter draft until the user repairs it', async ({ page }) => {
  await start(page)
  const dialog = await mappedTransfer(page, 'mongo')
  await dialog.getByRole('button', { name: '加载字段', exact: true }).click()
  await dialog.getByLabel('SQL 条件', { exact: true }).fill('id >= ?')
  const parameters = dialog.getByLabel('SQL 参数 JSON 数组', { exact: true })
  await parameters.fill('[2')
  await dialog.getByLabel('目标对象', { exact: true }).fill('audit')
  await expect(parameters).toHaveValue('[2')
  await expect(dialog.getByRole('button', { name: '比较 / 生成计划', exact: true })).toBeDisabled()
  await dialog.locator('.migration-tabs').getByRole('button', { name: '任务记录', exact: true }).click()
  await dialog.locator('.migration-tabs').getByRole('button', { name: '数据传输', exact: true }).click()
  await expect(parameters).toHaveValue('[2')
  await parameters.fill('[2]')
  await dialog.getByRole('button', { name: '加载字段', exact: true }).click()
  await preview(dialog)
  expect(await page.evaluate(() => (window as any).__dbexCalls.filter((c: any) => c.action === 'previewMigration').at(-1).request.mappings[0])).toMatchObject({ target: 'audit', predicate: { text: 'id >= ?', parameters: [2] } })
})

test('mapping filters reject lossy numeric parameters without replacing their original digits', async ({ page }) => {
  await start(page)
  const dialog = await mappedTransfer(page, 'mongo')
  await dialog.getByRole('button', { name: '加载字段', exact: true }).click()
  await dialog.getByLabel('SQL 条件', { exact: true }).fill('id >= ?')
  const parameters = dialog.getByLabel('SQL 参数 JSON 数组', { exact: true })
  for (const source of ['[123456789012.12345678]', '[9007199254740993]', '[1e-999]', '[-0]']) {
    await parameters.fill(source)
    await expect(parameters).toHaveValue(source)
    await expect(dialog.getByRole('button', { name: '比较 / 生成计划', exact: true })).toBeDisabled()
    await expect(dialog.getByRole('alert')).toContainText('数值无法无损表示')
  }
  await parameters.fill('["123456789012.12345678"]')
  await preview(dialog)
  expect(await page.evaluate(() => (window as any).__dbexCalls.filter((c: any) => c.action === 'previewMigration').at(-1).request.mappings[0].predicate.parameters)).toEqual(['123456789012.12345678'])
})

test('an expired migration plan requires another preview before execution', async ({ page }) => {
  await start(page)
  const dialog = await openTransfer(page)
  await page.evaluate(() => {
    const bridge = (window as any).dbex, original = bridge.previewMigration
    bridge.previewMigration = async (request: unknown) => ({ ...await original(request), expiresAt: Date.now() + 1800 })
  })
  await preview(dialog)
  await expect(dialog.getByRole('button', { name: '确认执行', exact: true })).toBeEnabled()
  await expect(dialog.getByRole('button', { name: '确认执行', exact: true })).toBeDisabled({ timeout: 5000 })
  await expect(dialog.locator('.migration-plan-status')).toContainText('计划已过期')
  expect(await page.evaluate(() => (window as any).__dbexCalls.filter((c: any) => c.action === 'runMigration'))).toHaveLength(0)
})

test('a catalog poll started before submission cannot erase the newly running migration', async ({ page }) => {
  await start(page)
  const dialog = await openTransfer(page)
  await preview(dialog)
  await page.evaluate(() => {
    const bridge = (window as any).dbex, original = bridge.listMigrationJobs
    bridge.listMigrationJobs = async () => {
      const snapshot = await original()
      bridge.listMigrationJobs = original
      return new Promise(resolve => { (window as any).__b17OldJobs = () => resolve(snapshot) })
    }
  })
  await expect.poll(() => page.evaluate(() => typeof (window as any).__b17OldJobs)).toBe('function')
  await dialog.getByRole('button', { name: '确认执行', exact: true }).click()
  await expect(dialog.locator('.migration-progress')).toContainText('正在执行')
  await page.evaluate(async () => {
    ;(window as any).__b17OldJobs()
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  })
  // Inspect this render directly: a later polling retry must not conceal a
  // transient disappearance that incorrectly re-enables another submission.
  expect(await dialog.locator('.migration-progress').count()).toBe(1)
  await expect(dialog.getByRole('button', { name: '新建迁移', exact: true })).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: '取消任务', exact: true })).toBeVisible()
})

test('migration cancellation cannot be submitted twice while its first request is pending', async ({ page }) => {
  await start(page)
  const dialog = await openTransfer(page)
  await preview(dialog)
  await dialog.getByRole('button', { name: '确认执行', exact: true }).click()
  await page.evaluate(() => {
    const bridge = (window as any).dbex, original = bridge.cancelMigration
    bridge.cancelMigration = (id: string) => new Promise(resolve => {
      ;(window as any).__b17CancelRequests = ((window as any).__b17CancelRequests || 0) + 1
      ;(window as any).__b17Cancel = async () => resolve(await original(id))
    })
  })
  const cancel = dialog.getByRole('button', { name: '取消任务', exact: true })
  await cancel.click()
  await expect(cancel).toBeDisabled()
  await cancel.evaluate((button: HTMLButtonElement) => button.click())
  expect(await page.evaluate(() => (window as any).__b17CancelRequests)).toBe(1)
  await page.evaluate(() => (window as any).__b17Cancel())
  await expect(dialog.locator('.migration-progress')).toContainText('已取消')
})
