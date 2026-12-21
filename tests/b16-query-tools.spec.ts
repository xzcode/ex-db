import { expect, test, type Page } from '@playwright/test'
import { installBridge } from './fixtures/workbench-bridge'

test.use({ locale: 'zh-CN' })

async function start(page: Page, connection = 'MySQL Local', theme = 'classic-light', language = 'zh-CN') {
  await installBridge(page)
  await page.addInitScript(({ theme, language }) => {
    localStorage.setItem('dbex.language', language)
    localStorage.setItem('dbex.preferences.v1', JSON.stringify({ theme, language, startup: 'empty', layout: { showToolbarLabels: true } }))
    ;(window as any).__dbexForeignFixture = true
  }, { theme, language })
  await page.goto('/')
  await page.locator('.connection-item').filter({ hasText: connection }).getByTitle(language === 'en' ? 'Connect' : '连接', { exact: true }).click()
  const tree = page.locator('.resource-list[data-active-session="true"]')
  await tree.locator('[data-object-kind="database"]').first().click()
  return tree
}

async function openQuery(page: Page, connection = 'MySQL Local', theme = 'classic-light', language = 'zh-CN') {
  const tree = await start(page, connection, theme, language)
  await tree.locator('[data-object-kind="query-folder"]').click()
  await page.locator('.object-list-panel:visible').getByRole('button', { name: language === 'en' ? /New query/ : /新建查询/ }).click()
  const editor = page.locator('.saved-query-editor:visible')
  await expect(editor.getByRole('button', { name: language === 'en' ? 'Parameter editor' : '参数编辑器', exact: true })).toBeEnabled()
  return editor
}

async function seedHistory(page: Page) {
  await page.evaluate(async () => {
    const bridge = (window as any).dbex
    for (const item of [
      { id: 'h-success', name: 'Latest accounts', text: 'SELECT 1 AS recent_accounts', execution: { status: 'success', executedAt: '2026-12-21T01:03:00Z', durationMs: 12, returnedRows: 2 }, parameters: '["",null,false,0]' },
      { id: 'h-failed', name: 'Failed lookup', text: 'SELECT 2 AS failed_lookup', favorite: true, execution: { status: 'failed', executedAt: '2026-12-21T01:02:00Z', durationMs: 5, errorCode: 'SQL_POLICY' } },
      { id: 'h-cancelled', name: 'Cancelled lookup', text: 'SELECT 3 AS cancelled_lookup', execution: { status: 'cancelled', executedAt: '2026-12-21T01:01:00Z', durationMs: 22 } },
    ]) await bridge.saveSnippet({ ...item, kind: 'mysql', database: 'app', connectionId: 'sql' })
    await bridge.saveSnippet({ id: 'other-scope', name: 'Other connection', text: 'SELECT private_scope', kind: 'mysql', database: 'other', connectionId: 'sql2' })
  })
}

test('query history filtering selects a visible record and keeps the chosen record through refresh', async ({ page }) => {
  const editor = await openQuery(page)
  await seedHistory(page)
  const trigger = editor.getByRole('button', { name: '查询执行历史', exact: true })
  await trigger.click()
  const dialog = page.getByRole('dialog', { name: '查询执行历史', exact: true })
  await expect(dialog.locator('tbody tr')).toHaveCount(3)
  await dialog.getByLabel('执行状态', { exact: true }).selectOption('failed')
  await expect(dialog.locator('tbody tr')).toHaveCount(1)
  await expect(dialog.getByRole('button', { name: '载入到编辑器', exact: true })).toBeEnabled()
  await expect(dialog.locator('.history-preview')).toContainText('failed_lookup')
  await dialog.getByLabel('执行状态', { exact: true }).selectOption('all')
  await dialog.getByRole('button', { name: '刷新', exact: true }).click()
  await expect(dialog.locator('.history-preview')).toContainText('failed_lookup')
  await dialog.getByLabel('搜索查询', { exact: true }).fill('does-not-exist')
  await expect(dialog.getByRole('button', { name: '载入到编辑器', exact: true })).toBeDisabled()
  await dialog.getByRole('button', { name: '清除筛选', exact: true }).click()
  const row = dialog.locator('tbody tr').filter({ hasText: 'Latest accounts' })
  await row.focus()
  await page.keyboard.press('ArrowDown')
  await expect(dialog.locator('tbody tr').filter({ hasText: 'Failed lookup' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(dialog).toHaveCount(0)
  await expect(editor.locator('.view-lines').first()).toContainText('failed_lookup')
  await expect(trigger).toBeFocused()
  expect(await page.evaluate(() => (window as any).__dbexCalls.some((c: any) => c.action === 'mysql.query'))).toBe(false)
})

test('query history row loading and closing cannot bypass an in-flight deletion', async ({ page }) => {
  const editor = await openQuery(page)
  await seedHistory(page)
  await editor.getByRole('button', { name: '查询执行历史', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '查询执行历史', exact: true })
  const row = dialog.locator('tbody tr').filter({ hasText: 'Latest accounts' })
  await expect(row).toBeVisible()
  await page.evaluate(() => {
    const bridge = (window as any).dbex, original = bridge.deleteSnippet
    bridge.deleteSnippet = (id: string) => new Promise<void>(resolve => {
      ;(window as any).__b16FinishDelete = async () => { await original(id); resolve() }
    })
  })
  await dialog.getByRole('button', { name: '删除', exact: true }).click()
  // A table row has no native disabled property, so its event handler must guard too.
  await row.dblclick({ force: true })
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('.dialog-footer').getByRole('button', { name: '关闭', exact: true })).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeVisible()
  await page.evaluate(() => (window as any).__b16FinishDelete())
  await expect(row).toHaveCount(0)
  await expect(dialog.locator('.history-preview')).toContainText('failed_lookup')
  await expect(dialog.locator('tbody tr').filter({ hasText: 'Failed lookup' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  expect(await page.evaluate(() => (window as any).__dbexCalls.some((c: any) => c.action === 'mysql.query'))).toBe(false)
})

test('invalid parameter input cannot be replaced with an empty parameter list', async ({ page }) => {
  const editor = await openQuery(page)
  const raw = editor.getByLabel('SQL 参数 JSON 数组', { exact: true })
  for (const source of ['["keep",{"nested":1}]', '["unfinished"', '[9007199254740993]']) {
    await raw.fill(source)
    await editor.getByRole('button', { name: '参数编辑器', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '参数编辑器', exact: true })
    await expect(dialog.getByRole('alert')).toBeVisible()
    await expect(dialog.getByRole('button', { name: '应用', exact: true })).toBeDisabled()
    await dialog.getByRole('button', { name: '取消', exact: true }).click()
    await expect(raw).toHaveValue(source)
  }
})

test('named parameters allocate an unused name after deletion instead of creating a duplicate', async ({ page }) => {
  const editor = await openQuery(page, 'ClickHouse Local')
  const raw = editor.getByLabel('ClickHouse 参数 JSON 对象', { exact: true })
  const oversized = JSON.stringify(Object.fromEntries(Array.from({ length: 101 }, (_, i) => ['p' + i, i])))
  await raw.fill(oversized)
  await editor.getByRole('button', { name: '参数编辑器', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '参数编辑器', exact: true })
  await expect(dialog.getByRole('alert')).toContainText('100')
  await expect(dialog.locator('.parameter-row')).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: '应用', exact: true })).toBeDisabled()
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await expect(raw).toHaveValue(oversized)
  await raw.fill('{"param1":"Alpha","param3":"Gamma"}')
  await editor.getByRole('button', { name: '参数编辑器', exact: true }).click()
  await dialog.getByRole('button', { name: '添加参数', exact: true }).click()
  const names = dialog.getByLabel('参数名称', { exact: true })
  await expect(names.nth(2)).toHaveValue('param2')
  await dialog.getByLabel('参数值', { exact: true }).nth(2).fill('Beta')
  await dialog.getByRole('button', { name: '应用', exact: true }).click()
  await expect(raw).toHaveValue('{"param1":"Alpha","param3":"Gamma","param2":"Beta"}')
  expect(await page.evaluate(() => (window as any).__dbexCalls.some((c: any) => c.action === 'clickhouse.query'))).toBe(false)
})

test('typed parameter edits preserve empty strings, NULL, exact text and focused row identity', async ({ page }) => {
  const editor = await openQuery(page)
  const raw = editor.getByLabel('SQL 参数 JSON 数组', { exact: true }), trigger = editor.getByRole('button', { name: '参数编辑器', exact: true })
  await raw.fill('["",null,false,0,"9223372036854775807"]')
  await trigger.click()
  const dialog = page.getByRole('dialog', { name: '参数编辑器', exact: true })
  const rows = dialog.locator('.parameter-row')
  await expect(rows.nth(0).getByLabel('参数值', { exact: true })).toHaveValue('')
  await expect(rows.nth(1).getByLabel('参数值', { exact: true })).toBeDisabled()
  await rows.nth(4).getByRole('button', { name: '上移参数', exact: true }).click()
  await expect(rows.nth(3).getByLabel('参数值', { exact: true })).toHaveValue('9223372036854775807')
  await expect(rows.nth(3).getByLabel('参数值', { exact: true })).toBeFocused()
  await rows.nth(0).getByLabel('参数值', { exact: true }).fill('draft text')
  await rows.nth(0).getByLabel('类型', { exact: true }).selectOption('null')
  await rows.nth(0).getByLabel('类型', { exact: true }).selectOption('string')
  await expect(rows.nth(0).getByLabel('参数值', { exact: true })).toHaveValue('draft text')
  await rows.nth(0).getByLabel('参数值', { exact: true }).fill('')
  await rows.nth(4).getByLabel('参数值', { exact: true }).fill(' ')
  await dialog.getByRole('button', { name: '应用', exact: true }).click()
  await expect(dialog.getByRole('alert')).toBeVisible()
  await expect(rows.nth(4).getByLabel('参数值', { exact: true })).toBeFocused()
  await rows.nth(4).getByLabel('参数值', { exact: true }).fill('0')
  await page.keyboard.press('ControlOrMeta+Enter')
  await expect(dialog).toHaveCount(0)
  await expect(raw).toHaveValue('["",null,false,"9223372036854775807",0]')
  await expect(trigger).toBeFocused()
  await trigger.click()
  await dialog.getByLabel('参数值', { exact: true }).first().fill('discard this draft')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(raw).toHaveValue('["",null,false,"9223372036854775807",0]')
  expect(await page.evaluate(() => (window as any).__dbexCalls.some((c: any) => /mysql\.(query|update|insert|delete)/.test(c.action)))).toBe(false)
})

test('decimal parameter round trips reject rounded source and edits while retaining equivalent spellings', async ({ page }) => {
  const editor = await openQuery(page)
  const raw = editor.getByLabel('SQL 参数 JSON 数组', { exact: true }), trigger = editor.getByRole('button', { name: '参数编辑器', exact: true })
  const dialog = page.getByRole('dialog', { name: '参数编辑器', exact: true })
  for (const source of ['[123456789012.12345678,"keep"]', '[1e-999,"keep"]', '[-0,"keep"]']) {
    await raw.fill(source)
    await trigger.click()
    await expect(dialog.getByRole('button', { name: '应用', exact: true })).toBeDisabled()
    await expect(dialog.getByRole('alert')).toContainText('数值无法无损表示')
    await expect(dialog.locator('.parameter-source')).toHaveText(source)
    await dialog.getByRole('button', { name: '取消', exact: true }).click()
    await expect(raw).toHaveValue(source)
  }
  const original = '[0.1, 1e3, 1.2300, "keep 123456789012.12345678"]'
  await raw.fill(original)
  await trigger.click()
  await dialog.getByRole('button', { name: '应用', exact: true }).click()
  await expect(raw).toHaveValue(original)
  await trigger.click()
  await dialog.getByLabel('参数值', { exact: true }).nth(3).fill('changed')
  const number = dialog.getByLabel('参数值', { exact: true }).first()
  await number.fill('123456789012.12345678')
  await dialog.getByRole('button', { name: '应用', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('数值无法无损表示')
  await expect(number).toBeFocused()
  await expect(raw).toHaveValue(original)
  await number.fill('0.1')
  await dialog.getByRole('button', { name: '应用', exact: true }).click()
  await expect(raw).toHaveValue('[0.1,1000,1.23,"changed"]')
})

async function openGridHistory(page: Page) {
  const tree = await start(page)
  await tree.locator('.child-node').filter({ hasText: 'users' }).click()
  const work = page.locator('.workbench:visible')
  await expect(work.locator('.data-table tbody')).toContainText('Ada')
  await work.getByRole('button', { name: '数据工具', exact: true }).click()
  await page.getByRole('menu', { name: '数据工具', exact: true }).getByRole('menuitem', { name: '数据编辑历史', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '数据编辑历史', exact: true })
  await dialog.locator('.history-list tbody tr').filter({ hasText: 'mysql.browse' }).first().click()
  return { dialog, work }
}

test('grid history exposes clipboard failures and clears feedback with the selected history', async ({ page }) => {
  const { dialog, work } = await openGridHistory(page)
  await page.evaluate(() => {
    const bridge = (window as any).dbex, original = bridge.copyText
    bridge.copyText = async (value: string) => { bridge.copyText = original; throw Error('CLIPBOARD_UNAVAILABLE: fixture copy failure') }
  })
  await dialog.getByRole('button', { name: '复制语句', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('fixture copy failure')
  await dialog.getByRole('button', { name: '复制语句', exact: true }).click()
  await expect.poll(() => page.evaluate(() => (window as any).__dbexCalls.filter((c: any) => c.action === 'copyText').at(-1)?.value)).toContain('SELECT * FROM users LIMIT ?')
  await expect(dialog.getByRole('alert')).toHaveCount(0)
  await dialog.getByLabel('搜索历史', { exact: true }).fill('no-match')
  await expect(dialog.getByRole('button', { name: '复制语句', exact: true })).toBeDisabled()
  await dialog.getByRole('button', { name: '清除筛选', exact: true }).click()
  await dialog.getByRole('button', { name: '清空历史', exact: true }).click()
  await expect(dialog.locator('.history-list tbody tr')).toHaveCount(0)
  await expect(dialog.locator('.history-detail')).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: '复制语句', exact: true })).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(work.getByRole('button', { name: '数据工具', exact: true })).toBeFocused()
})

test('grid history ignores a delayed clipboard error after switching to another entry', async ({ page }) => {
  const { dialog } = await openGridHistory(page)
  await page.evaluate(() => {
    ;(window as any).dbex.copyText = () => new Promise((_resolve, reject) => { (window as any).__b16RejectCopy = reject })
  })
  await dialog.getByRole('button', { name: '复制语句', exact: true }).click()
  const other = dialog.locator('.history-list tbody tr').filter({ hasText: 'mysql.structure' }).first()
  await other.click()
  await page.evaluate(() => (window as any).__b16RejectCopy(Error('STALE_CLIPBOARD: another entry')))
  await expect(dialog.getByRole('alert')).toHaveCount(0)
  await expect(dialog.locator('.history-detail')).toContainText('mysql.structure')
})

for (const variant of [{ theme: 'classic-light', language: 'zh-CN' }, { theme: 'dark', language: 'zh-CN' }, { theme: 'light', language: 'en' }]) {
  test(`compact history and parameter dialogs retain their footer and scrollable content in ${variant.theme}/${variant.language}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 960, height: 800 })
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    const english = variant.language === 'en'
    const editor = await openQuery(page, 'MySQL Local', variant.theme, variant.language)
    await seedHistory(page)
    await page.evaluate(async () => {
      for (let i = 0; i < 24; i++) await (window as any).dbex.saveSnippet({ id: 'archive-' + i, kind: 'mysql', database: 'app', connectionId: 'sql', name: 'Archived accounts ' + (i + 1), text: 'SELECT id, name, email FROM users ORDER BY id LIMIT 100', execution: { status: 'success', executedAt: new Date(Date.UTC(2026, 11, 20, 10, 0, i)).toISOString(), durationMs: 12 + i, returnedRows: 100 } })
    })
    const assertFrame = async (selector: string) => {
      const box = await page.locator(selector).evaluate(node => {
        const rect = node.getBoundingClientRect(), footer = node.querySelector('.dialog-footer')!.getBoundingClientRect()
        return { width: node.clientWidth, scroll: node.scrollWidth, left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, footerTop: footer.top, footerBottom: footer.bottom, viewport: { width: innerWidth, height: innerHeight } }
      })
      expect(box.left).toBeGreaterThanOrEqual(0)
      expect(box.top).toBeGreaterThanOrEqual(0)
      expect(box.right).toBeLessThanOrEqual(box.viewport.width)
      expect(box.bottom).toBeLessThanOrEqual(box.viewport.height)
      expect(box.scroll).toBeLessThanOrEqual(box.width + 1)
      expect(box.footerTop).toBeGreaterThan(box.top)
      expect(box.footerBottom).toBeLessThanOrEqual(box.viewport.height)
    }
    await editor.getByRole('button', { name: english ? 'Query execution history' : '查询执行历史', exact: true }).click()
    const history = page.getByRole('dialog', { name: english ? 'Query execution history' : '查询执行历史', exact: true })
    await expect(history.locator('tbody tr')).toHaveCount(27)
    await assertFrame('.query-history-dialog')
    const actions = await history.locator('.query-history-actions button').evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().top))
    expect(new Set(actions).size).toBe(1)
    const clippedHeaders = await history.locator('thead th').evaluateAll(cells => cells.filter(cell => cell.scrollWidth > cell.clientWidth + 1).map(cell => cell.textContent))
    expect(clippedHeaders).toEqual([])
    const scroll = await history.locator('.history-list').evaluate(node => ({ height: node.clientHeight, scroll: node.scrollHeight }))
    expect(scroll.scroll).toBeGreaterThan(scroll.height)
    await history.locator('.dialog-footer').getByRole('button', { name: english ? 'Load into editor' : '载入到编辑器', exact: true }).focus()
    await page.keyboard.press('Tab')
    await expect(history.getByRole('button', { name: english ? 'Close' : '关闭', exact: true }).first()).toBeFocused()
    await page.screenshot({ path: testInfo.outputPath(`history-${variant.theme}-${variant.language}-960.png`) })
    await page.keyboard.press('Escape')
    await expect(history).toHaveCount(0)
    const values = ['', null, false, 0, '9223372036854775807', ...Array.from({ length: 14 }, (_, i) => 'Account filter ' + (i + 1))]
    await editor.getByLabel(english ? 'SQL parameters JSON array' : 'SQL 参数 JSON 数组', { exact: true }).fill(JSON.stringify(values))
    await editor.getByRole('button', { name: english ? 'Parameter editor' : '参数编辑器', exact: true }).click()
    const parameters = page.getByRole('dialog', { name: english ? 'Parameter editor' : '参数编辑器', exact: true })
    await expect(parameters.locator('.parameter-row')).toHaveCount(values.length)
    await assertFrame('.parameter-dialog')
    const body = parameters.locator('.parameter-body')
    const overflow = await body.evaluate(node => ({ height: node.clientHeight, scroll: node.scrollHeight, width: node.clientWidth, scrollWidth: node.scrollWidth }))
    expect(overflow.scroll).toBeGreaterThan(overflow.height)
    expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.width + 1)
    await body.evaluate(node => { node.scrollTop = node.scrollHeight })
    await expect(parameters.locator('.parameter-row').last()).toBeInViewport()
    await assertFrame('.parameter-dialog')
    await body.evaluate(node => { node.scrollTop = 0 })
    await page.screenshot({ path: testInfo.outputPath(`parameters-${variant.theme}-${variant.language}-960.png`) })
    await page.keyboard.press('Escape')
    await expect(parameters).toHaveCount(0)
    await page.locator('.resource-list[data-active-session="true"] .child-node').filter({ hasText: 'users' }).click()
    const work = page.locator('.workbench:visible')
    await expect(work.locator('.data-table tbody')).toContainText('Ada')
    await work.getByRole('button', { name: english ? 'Data tools' : '数据工具', exact: true }).click()
    await page.getByRole('menu', { name: english ? 'Data tools' : '数据工具', exact: true }).getByRole('menuitem', { name: english ? 'Data editor history' : '数据编辑历史', exact: true }).click()
    const grid = page.getByRole('dialog', { name: english ? 'Data editor history' : '数据编辑历史', exact: true })
    await grid.locator('tbody tr').filter({ hasText: 'mysql.browse' }).click()
    await assertFrame('.grid-history-dialog')
    await expect(grid.locator('.history-detail pre')).toContainText('SELECT * FROM users LIMIT ?')
    await page.screenshot({ path: testInfo.outputPath(`grid-history-${variant.theme}-${variant.language}-960.png`) })
    expect(errors).toEqual([])
  })
}
