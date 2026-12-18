import { expect, test, type Locator, type Page } from '@playwright/test'

test.use({ locale: 'zh-CN' })

/** Narrow bridge fixture for the real App entry. Catalog reads and isolated
 * data reads are recorded separately so opening a dialog cannot pass as an
 * automatic data scan. The production bridge is never replaced by app code. */
async function installSearchBridge(page: Page, kind: 'mysql' | 'mongodb' = 'mysql', transaction = false) {
  await page.addInitScript(({ kind, transaction }) => {
    localStorage.setItem('dbex.language', 'zh-CN')
    localStorage.setItem('dbex.preferences.v1', JSON.stringify({ startup: 'empty' }))
    const fixture = { id: 'search-fixture', name: 'B11 Search', kind, host: '127.0.0.1', port: kind === 'mongodb' ? 27017 : 3306, sshEnabled: false, tlsEnabled: false }
    const calls: any[] = [], session = { ...fixture, connectionId: fixture.id, displayHost: fixture.host, writable: false, transaction }
    let pending: ((value: any) => void) | undefined
    const root = (database: string) => ({ id: 'root-' + database, label: database, kind: 'database', database })
    const objects = (database: string) => ['orders', 'denied', 'later'].map(entity => ({ id: database + '-' + entity, label: entity, database, entity, kind: kind === 'mongodb' ? 'collection' : 'table' }))
    const grid = { columns: ['name'], rows: [{ name: 'A%_\\literal' }], queryReadOnly: true }
    ;(window as any).__searchCalls = calls
    ;(window as any).dbex = {
      windowChrome: 'native', workspaceWindowId: 'primary',
      async getSystemLanguage() { return 'zh-CN' }, async setLocale() {}, async restoreWorkspaceWindows() {},
      async listConnections() { return [fixture] }, async connectSaved() { return session }, async disconnect() {},
      async roots() { calls.push({ action: 'roots' }); return [root('app'), root('archive')] },
      async children(_id: string, database: string, category?: string) {
        calls.push({ action: 'children', database, category })
        return kind === 'mongodb' && category === 'views' ? [] : objects(database)
      },
      async execute(_id: string, operation: any) {
        calls.push({ channel: 'execute', ...operation })
        if (operation.action === 'mysql.structure') return { columns: ['name', 'type', 'nullable'], rows: [{ name: 'name', type: 'varchar(255)', nullable: 'YES' }, { name: 'payload', type: 'blob', nullable: 'YES' }], primaryKeys: [], objectCapabilities: { insert: false, update: false, delete: false, import: false, transactional: true } }
        if (operation.action === 'mysql.inspect' || operation.action === 'mongo.inspect') return { columns: [], rows: [], inspection: { kind: kind === 'mongodb' ? 'collection' : 'table', metrics: [] } }
        if (operation.action === 'mysql.browse' || operation.action === 'mongo.find') return grid
        return { columns: [], rows: [] }
      },
      async executeQuery(_id: string, operation: any) {
        calls.push({ channel: 'executeQuery', ...operation })
        if ((window as any).__searchHang) return new Promise(resolve => { pending = resolve })
        if (operation.sql?.includes('`denied`') || operation.entity === 'denied') throw Error('ACCESS_DENIED: denied fixture')
        if (operation.action === 'mongo.find' && !operation.filter) return { columns: ['name', 'a.b', '$value'], rows: [{ name: 'sample', 'a.b': 'sample', '$value': 'sample' }], documents: ['{"name":"sample","a.b":"sample","$value":"sample"}'] }
        return { ...grid, truncated: true, nextOffset: 1 }
      },
      async cancelQuery() { calls.push({ action: 'cancelQuery' }); pending?.(grid); pending = undefined; return true },
      async listSnippets() { return [] }, async listSavedQueries() { return [] }, async loadRecovery() { return null }, async deleteRecovery() {},
      async getCatalogOrganization() { return { groups: [], assignments: {} } }, async readClipboardText() { return '' },
    }
  }, { kind, transaction })
}

async function openSearch(page: Page) {
  await page.goto('/')
  await page.locator('.connection-item').filter({ hasText: 'B11 Search' }).getByTitle('连接', { exact: true }).click()
  await page.getByRole('button', { name: '搜索数据', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '搜索数据', exact: true })
  await expect(dialog.getByLabel('数据库', { exact: true })).toHaveValue('app')
  await expect(dialog.locator('.data-search-object-list').getByText('orders', { exact: true })).toBeVisible()
  return dialog
}
async function chooseObject(dialog: Locator, entity: string) {
  const row = dialog.locator('.data-search-object-list label').filter({ hasText: entity })
  await row.getByRole('checkbox').check()
  await expect(dialog.locator('.data-search-selection-list')).toContainText(entity)
}
async function chooseName(dialog: Locator) {
  await dialog.locator('.data-search-field-list label').filter({ hasText: 'name' }).getByRole('checkbox').check()
}

test('B11 search requires an explicit scope, keeps literal values bound, reports per-object errors, and opens the object', async ({ page }) => {
  await installSearchBridge(page)
  const dialog = await openSearch(page)
  await expect(dialog.getByRole('button', { name: '开始搜索', exact: true })).toBeDisabled()
  expect(await page.evaluate(() => (window as any).__searchCalls.filter((call: any) => call.channel === 'executeQuery'))).toEqual([])
  await chooseObject(dialog, 'orders')
  await dialog.getByLabel('搜索文本', { exact: true }).fill('%_\\literal')
  await expect(dialog.getByRole('button', { name: '开始搜索', exact: true })).toBeDisabled()
  await chooseName(dialog)
  await expect(dialog.locator('.data-search-field-list label').filter({ hasText: 'payload' }).getByRole('checkbox')).toBeDisabled()
  await chooseObject(dialog, 'denied'); await chooseName(dialog)
  await dialog.getByRole('button', { name: '开始搜索', exact: true }).click()
  await expect(dialog.getByRole('status')).toContainText('已处理 2 / 2 个对象，预览 1 行')
  await expect(dialog.getByRole('alert')).toContainText('ACCESS_DENIED')
  await expect(dialog.getByText('结果已截断；显示的是预览行数，并非匹配总数。', { exact: true })).toBeVisible()
  await expect(dialog.locator('.data-search-result-table')).toContainText('A%_\\literal')
  const reads = await page.evaluate(() => (window as any).__searchCalls.filter((call: any) => call.channel === 'executeQuery'))
  expect(reads).toHaveLength(2)
  expect(reads.every((read: any) => read.action === 'mysql.query' && read.parameters[0] === '%_\\literal' && !read.sql.includes('%_\\literal'))).toBe(true)
  expect(await page.evaluate(() => (window as any).__searchCalls.filter((call: any) => call.channel === 'execute' && call.action === 'mysql.query'))).toEqual([])
  await dialog.locator('.data-search-result').filter({ hasText: 'app.orders' }).getByRole('button', { name: '打开对象', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect.poll(async () => page.evaluate(() => (window as any).__searchCalls.some((call: any) => call.action === 'mysql.browse' && call.entity === 'orders'))).toBe(true)
})

test('B11 cancellation stops pending objects, unlocks scope controls, and permits a fresh search', async ({ page }) => {
  await installSearchBridge(page)
  const dialog = await openSearch(page)
  await chooseObject(dialog, 'orders'); await chooseName(dialog)
  await chooseObject(dialog, 'later'); await chooseName(dialog)
  await dialog.getByLabel('搜索文本', { exact: true }).fill('literal')
  await page.evaluate(() => { (window as any).__searchHang = true })
  await dialog.getByRole('button', { name: '开始搜索', exact: true }).click()
  await expect(dialog.getByLabel('数据库', { exact: true })).toBeDisabled()
  await expect(dialog.getByRole('button', { name: '关闭', exact: true }).last()).toBeDisabled()
  await dialog.getByRole('button', { name: '取消搜索', exact: true }).click()
  await expect(dialog.getByRole('status')).toContainText('已取消')
  await expect(dialog.getByRole('status')).toContainText('预览 0 行')
  await expect(dialog.getByLabel('数据库', { exact: true })).toBeEnabled()
  let reads = await page.evaluate(() => (window as any).__searchCalls.filter((call: any) => call.channel === 'executeQuery'))
  expect(reads).toHaveLength(1)
  expect(await page.evaluate(() => (window as any).__searchCalls.filter((call: any) => call.action === 'cancelQuery').length)).toBe(1)
  await page.evaluate(() => { (window as any).__searchHang = false })
  await dialog.getByRole('button', { name: '开始搜索', exact: true }).click()
  await expect(dialog.getByRole('status')).toContainText('已处理 2 / 2 个对象')
  reads = await page.evaluate(() => (window as any).__searchCalls.filter((call: any) => call.channel === 'executeQuery'))
  expect(reads).toHaveLength(3)
})

test('B11 selection survives a database change and field samples are only read on request', async ({ page }) => {
  await installSearchBridge(page, 'mongodb')
  const dialog = await openSearch(page)
  await chooseObject(dialog, 'orders')
  expect(await page.evaluate(() => (window as any).__searchCalls.filter((call: any) => call.channel === 'executeQuery'))).toEqual([])
  await dialog.getByLabel('顶层字段名称', { exact: true }).fill('$value')
  await dialog.getByRole('button', { name: '添加字段', exact: true }).click()
  await dialog.getByLabel('数据库', { exact: true }).selectOption('archive')
  await chooseObject(dialog, 'orders')
  await dialog.getByRole('button', { name: '读取字段样本（20 文档）', exact: true }).click()
  await expect(dialog.locator('.data-search-field-list')).toContainText('a.b')
  await dialog.locator('.data-search-field-list label').filter({ hasText: 'a.b' }).getByRole('checkbox').check()
  await dialog.getByLabel('匹配方式', { exact: true }).selectOption('exact')
  await dialog.getByLabel('搜索文本', { exact: true }).fill('$needle.*%_')
  await dialog.getByRole('button', { name: '开始搜索', exact: true }).click()
  await expect(dialog.getByRole('status')).toContainText('已处理 2 / 2 个对象')
  const reads = await page.evaluate(() => (window as any).__searchCalls.filter((call: any) => call.channel === 'executeQuery'))
  expect(reads).toHaveLength(3)
  expect(reads[0].filter).toBeUndefined(); expect(reads[0].limit).toBe(20)
  expect(reads.slice(1).map((read: any) => read.database)).toEqual(['app', 'archive'])
  expect(JSON.parse(reads[1].filter).$expr.$or[0].$let.vars.value.$getField.field).toEqual({ $literal: '$value' })
  expect(JSON.parse(reads[2].filter).$expr.$or[0].$let.vars.value.$getField.field).toEqual({ $literal: 'a.b' })
})

test('B11 data search is unavailable inside an active transaction', async ({ page }) => {
  await installSearchBridge(page, 'mysql', true)
  await page.goto('/')
  await page.locator('.connection-item').filter({ hasText: 'B11 Search' }).getByTitle('连接', { exact: true }).click()
  await expect(page.getByRole('button', { name: '搜索数据', exact: true })).toBeDisabled()
  expect(await page.evaluate(() => (window as any).__searchCalls.filter((call: any) => call.channel === 'executeQuery'))).toEqual([])
})
