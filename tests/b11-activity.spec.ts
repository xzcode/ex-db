import { expect, test, type Page } from '@playwright/test'

test.use({ locale: 'zh-CN' })
async function installActivityBridge(page: Page, kind: 'mysql' | 'redis' | 'mongodb' | 'sqlite' = 'mysql') {
  await page.addInitScript(({ kind }) => {
    localStorage.setItem('dbex.language', 'zh-CN')
    localStorage.setItem('dbex.preferences.v1', JSON.stringify({ startup: 'empty' }))
    const config = { id: 'activity-fixture', name: 'B11 Activity', kind, host: '127.0.0.1', port: 3306, sshEnabled: false, tlsEnabled: false }
    let session = { ...config, connectionId: config.id, displayHost: config.host, writable: false, transaction: false }
    const calls: any[] = []
    const row = (id: string, extra = {}) => ({ id, revision: 'b'.repeat(64), user: 'fixture-user', host: '127.0.0.1:45000', database: 'app', command: kind === 'redis' ? 'ping' : kind === 'mongodb' ? 'find' : 'Query', state: 'active', elapsedSeconds: 7, statement: kind === 'mysql' ? 'SELECT SLEEP(?), ?' : '', canQuery: kind !== 'redis', canConnection: kind === 'mysql' || kind === 'redis', ...extra })
    const nativePage = (operation: any) => ({ engine: kind, scope: 'a'.repeat(64), ...(kind === 'redis' ? { node: operation.node || '127.0.0.1:6379' } : {}), currentId: '7', observedAt: '2026-12-15T00:00:00.000Z', visibility: kind === 'mongodb' ? 'currentUser' : 'permitted', offset: operation.offset || 0, truncated: operation.offset === 0, ...(operation.offset === 0 ? { nextOffset: 100 } : {}), rows: operation.offset ? [row('101')] : [row('7', { canQuery: false, canConnection: false, protection: 'current' }), row('9', { canQuery: false, canConnection: false, protection: 'system' }), row('42')] })
    ;(window as any).__activityCalls = calls
    ;(window as any).dbex = {
      windowChrome: 'native', workspaceWindowId: 'primary',
      async getSystemLanguage() { return 'zh-CN' }, async setLocale() {}, async restoreWorkspaceWindows() {},
      async listConnections() { return [config] }, async connectSaved() { return session }, async disconnect() {},
      async roots() { return [{ id: 'app', label: 'app', kind: 'database', database: 'app' }] }, async children() { return [] },
      async setWriteAccess(_id: string, writable: boolean) { calls.push({ action: 'setWriteAccess', writable }); session = { ...session, writable }; return session },
      async execute(_id: string, operation: any) {
        calls.push(operation)
        if (operation.action === 'redis.nodes') return { columns: ['id'], rows: [{ id: '127.0.0.1:6379' }, { id: '127.0.0.2:6379' }] }
        if (operation.action === 'server.activityList') return { columns: [], rows: [], serverActivity: nativePage(operation) }
        if (operation.action === 'server.activityTerminate') {
          if ((window as any).__activityFailure) throw Error((window as any).__activityFailure)
          if ((window as any).__activityHang) await new Promise<void>(resolve => { (window as any).__finishActivity = resolve })
          return { columns: [], rows: [], serverActivityOutcome: { id: operation.target.id, mode: operation.mode, state: 'submitted' } }
        }
        return { columns: [], rows: [] }
      },
      async listSnippets() { return [] }, async listSavedQueries() { return [] }, async loadRecovery() { return null }, async deleteRecovery() {},
      async getCatalogOrganization() { return { groups: [], assignments: {} } }, async readClipboardText() { return '' },
    }
  }, { kind })
}
async function openActivity(page: Page) {
  await page.goto('/')
  await page.locator('.connection-item').filter({ hasText: 'B11 Activity' }).getByTitle('连接', { exact: true }).click()
  await page.getByRole('button', { name: '会话监控', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '活动会话与查询', exact: true })
  await expect(dialog.getByRole('button', { name: '查看活动 42', exact: true })).toBeVisible()
  return dialog
}

test('B11 activity UI separates query and connection termination with write unlock, explicit ID and consequences', async ({ page }) => {
  await installActivityBridge(page)
  const dialog = await openActivity(page)
  await expect(dialog).toBeFocused()
  await dialog.getByRole('button', { name: '查看活动 7', exact: true }).click()
  await expect(dialog.getByText('当前检查连接受到保护', { exact: true })).toBeVisible()
  await expect(dialog.getByLabel('终止方式', { exact: true })).toHaveCount(0)
  await dialog.getByRole('button', { name: '查看活动 42', exact: true }).click()
  await expect(dialog.getByLabel('终止方式', { exact: true })).toBeDisabled()
  await dialog.getByRole('button', { name: '启用写入', exact: true }).click()
  await dialog.getByLabel('终止方式', { exact: true }).selectOption('query')
  await expect(dialog.locator('pre').last()).toContainText('KILL QUERY 42')
  await expect(dialog.getByRole('button', { name: '确认终止', exact: true })).toBeDisabled()
  await dialog.getByLabel('输入目标 ID 以确认', { exact: true }).fill('4')
  await expect(dialog.getByRole('checkbox')).toBeDisabled()
  await dialog.getByLabel('输入目标 ID 以确认', { exact: true }).fill('42')
  await dialog.getByRole('checkbox', { name: '我已核对目标、终止方式和影响' }).check()
  await expect(dialog.getByRole('button', { name: '确认终止', exact: true })).toBeEnabled()
  await dialog.getByLabel('终止方式', { exact: true }).selectOption('connection')
  await expect(dialog.getByLabel('输入目标 ID 以确认', { exact: true })).toHaveValue('')
  await expect(dialog.getByRole('checkbox')).not.toBeChecked()
  await expect(dialog.locator('pre').last()).toContainText('KILL CONNECTION 42')
  await dialog.getByLabel('输入目标 ID 以确认', { exact: true }).fill('42')
  await dialog.getByRole('checkbox').check()
  await dialog.getByRole('button', { name: '确认终止', exact: true }).click()
  await expect(dialog.getByRole('status')).toContainText('终止请求已提交')
  await expect(dialog.getByRole('button', { name: '确认终止', exact: true })).toBeDisabled()
  await expect(dialog.getByText('此快照已失效，请刷新后继续。', { exact: true })).toBeVisible()
  const writes = await page.evaluate(() => (window as any).__activityCalls.filter((call: any) => call.action === 'server.activityTerminate'))
  expect(writes).toHaveLength(1)
  expect(writes[0]).toMatchObject({ engine: 'mysql', mode: 'connection', typedId: '42', confirmed: true, scope: 'a'.repeat(64), target: { id: '42', revision: 'b'.repeat(64) } })
  await dialog.getByRole('button', { name: '刷新', exact: true }).click()
  await expect(dialog.getByText('选择活动查看详情', { exact: true })).toBeVisible()
  await dialog.getByRole('button', { name: '下一页', exact: true }).click()
  await expect(dialog.getByRole('button', { name: '查看活动 101', exact: true })).toBeVisible()
  await expect(dialog.getByRole('button', { name: '下一页', exact: true })).toBeDisabled()
  await dialog.getByRole('button', { name: '关闭', exact: true }).last().click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('button', { name: '会话监控', exact: true })).toBeFocused()
})

test('B11 activity UI prevents busy close, requires refresh after uncertainty and never retries a native write', async ({ page }) => {
  await installActivityBridge(page)
  const dialog = await openActivity(page)
  await dialog.getByLabel('筛选本页活动', { exact: true }).fill('42')
  await expect(dialog.locator('tbody tr')).toHaveCount(1)
  await dialog.getByRole('button', { name: '查看活动 42', exact: true }).click()
  await dialog.getByRole('button', { name: '启用写入', exact: true }).click()
  await dialog.getByLabel('终止方式', { exact: true }).selectOption('query')
  await dialog.getByLabel('输入目标 ID 以确认', { exact: true }).fill('42')
  await dialog.getByRole('checkbox').check()
  await page.evaluate(() => { (window as any).__activityFailure = 'SERVER_ACTIVITY_UNCERTAIN: fixture acknowledgement unavailable' })
  await dialog.getByRole('button', { name: '确认终止', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('SERVER_ACTIVITY_UNCERTAIN')
  await expect(dialog.getByRole('button', { name: '确认终止', exact: true })).toBeDisabled()
  await dialog.getByRole('button', { name: '刷新', exact: true }).click()
  await dialog.getByRole('button', { name: '查看活动 42', exact: true }).click()
  await dialog.getByLabel('终止方式', { exact: true }).selectOption('query')
  await dialog.getByLabel('输入目标 ID 以确认', { exact: true }).fill('42')
  await dialog.getByRole('checkbox').check()
  await page.evaluate(() => { (window as any).__activityFailure = ''; (window as any).__activityHang = true })
  await dialog.getByRole('button', { name: '确认终止', exact: true }).click()
  await expect(dialog.getByRole('button', { name: '关闭', exact: true }).last()).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeVisible()
  await page.evaluate(() => { (window as any).__finishActivity() })
  await expect(dialog.getByRole('status')).toContainText('终止请求已提交')
  expect(await page.evaluate(() => (window as any).__activityCalls.filter((call: any) => call.action === 'server.activityTerminate').length)).toBe(2)
})

test('B11 Redis activity uses selected node and exposes only disconnect semantics', async ({ page }) => {
  await installActivityBridge(page, 'redis')
  const dialog = await openActivity(page)
  await dialog.getByLabel('节点', { exact: true }).selectOption('127.0.0.2:6379')
  await dialog.getByRole('button', { name: '查看活动 42', exact: true }).click()
  await dialog.getByRole('button', { name: '启用写入', exact: true }).click()
  await expect(dialog.getByLabel('终止方式', { exact: true }).locator('option[value=query]')).toHaveCount(0)
  await dialog.getByLabel('终止方式', { exact: true }).selectOption('connection')
  await expect(dialog.locator('pre').last()).toContainText('CLIENT KILL ID 42 TYPE NORMAL SKIPME YES')
  await expect(dialog.locator('pre').last()).toContainText('127.0.0.2:6379')
  await dialog.getByLabel('输入目标 ID 以确认', { exact: true }).fill('42')
  await dialog.getByRole('checkbox').check()
  await dialog.getByRole('button', { name: '确认终止', exact: true }).click()
  const write = await page.evaluate(() => (window as any).__activityCalls.find((call: any) => call.action === 'server.activityTerminate'))
  expect(write).toMatchObject({ engine: 'redis', node: '127.0.0.2:6379', mode: 'connection' })
})

test('B11 SQLite has no server activity action', async ({ page }) => {
  await installActivityBridge(page, 'sqlite')
  await page.goto('/')
  await page.locator('.connection-item').filter({ hasText: 'B11 Activity' }).getByTitle('连接', { exact: true }).click()
  await expect(page.getByRole('button', { name: '会话监控', exact: true })).toHaveCount(0)
  expect(await page.evaluate(() => (window as any).__activityCalls.filter((call: any) => call.action === 'server.activityList'))).toEqual([])
})

test('B20 activity filter clears the inspected row when it becomes hidden', async ({ page }) => {
  await installActivityBridge(page)
  const dialog = await openActivity(page)
  await dialog.getByRole('button', { name: '查看活动 42', exact: true }).click()
  await expect(dialog.locator('.activity-details')).toContainText('42')
  await dialog.getByLabel('活动能力筛选', { exact: true }).selectOption('protected')
  await expect(dialog.locator('tbody tr')).toHaveCount(2)
  await expect(dialog.getByText('选择活动查看详情', { exact: true })).toBeVisible()
  await expect(dialog.getByRole('button', { name: '确认终止', exact: true })).toBeDisabled()
  await dialog.getByLabel('活动能力筛选', { exact: true }).selectOption('actionable')
  await expect(dialog.locator('tbody tr')).toHaveCount(1)
  await expect(dialog.getByText('选择活动查看详情', { exact: true })).toBeVisible()
})
