import { expect, test, type Page, type Locator } from '@playwright/test'
import type { Locale } from '../src/shared/i18n'
import { en } from '../src/shared/i18n/catalog-en'
import { installBridge } from './fixtures/workbench-bridge'

const translate = (locale: Locale, key: string) => locale === 'zh-CN' ? key : en[key] || key

async function openQuery(page: Page, locale: Locale = 'zh-CN', theme = 'classic-light', width = 1440) {
  await page.setViewportSize({ width, height: 900 })
  await installBridge(page)
  await page.addInitScript(({ locale, theme }) => {
    localStorage.setItem('dbex.language', locale)
    localStorage.setItem('dbex.preferences.v1', JSON.stringify({ language: locale, theme }))
  }, { locale, theme })
  await page.goto('/')
  await page.evaluate(() => { (window as any).__dbexQueryEditFixture = true; (window as any).__dbexBulkFixture = true })
  await page.locator('[data-connection-id="sql"]').getByRole('button', { name: translate(locale, '连接'), exact: true }).click()
  await expect(page.locator('.resource-list[data-active-session="true"] .resource-node').first()).toBeEnabled()
  await page.keyboard.press('Control+Shift+Q')
  const editor = page.locator('.saved-query-editor:visible')
  await expect(editor.getByRole('button', { name: translate(locale, '运行选中 / 全部'), exact: true })).toBeEnabled()
  const input = editor.locator('.query-editor .monaco-editor').getByRole('textbox')
  await input.focus()
  await page.keyboard.press('Control+A')
  await page.keyboard.insertText('SELECT * FROM users ORDER BY id')
  await expect(editor.locator('.view-lines')).toContainText('SELECT * FROM users ORDER BY id')
  return editor
}

async function savedEditableResult(page: Page) {
  const editor = await openQuery(page)
  await editor.getByRole('button', { name: '保存', exact: true }).click()
  const naming = page.getByRole('dialog', { name: '保存查询', exact: true })
  await naming.getByRole('textbox', { name: '查询名称', exact: true }).fill('Accounts')
  await naming.getByRole('button', { name: '保存', exact: true }).click()
  await expect(naming).toHaveCount(0)
  await editor.getByRole('button', { name: '运行选中 / 全部', exact: true }).click()
  const panel = editor.locator('.query-result-panel')
  await expect(panel.locator('.data-table')).toContainText('Ada')
  await editor.getByRole('button', { name: '只读 · 启用写入', exact: true }).click()
  await panel.getByRole('button', { name: '批量编辑', exact: true }).click()
  return { editor, panel, cell: panel.locator('tr[data-row-index="0"] [data-grid-field="name"]'), inline: panel.locator('.inline-grid-input') }
}

async function toolbarOverflow(bar: Locator) {
  return bar.evaluate(el => {
    const frame = el.getBoundingClientRect()
    return [...el.querySelectorAll<HTMLElement>('button,input,select')].filter(item => item.getClientRects().length).filter(item => {
      const bounds = item.getBoundingClientRect()
      return bounds.left < frame.left - 1 || bounds.right > frame.right + 1 || bounds.top < frame.top - 1 || bounds.bottom > frame.bottom + 1
    }).map(item => item.getAttribute('aria-label') || item.textContent?.trim())
  })
}

for (const scenario of [
  { locale: 'zh-CN' as const, theme: 'classic-light', width: 1440 },
  { locale: 'zh-CN' as const, theme: 'dark', width: 960 },
  { locale: 'en' as const, theme: 'light', width: 960 },
]) {
  test(`B15 query commands stay reachable in two bands: ${scenario.locale} ${scenario.theme} ${scenario.width}`, async ({ page }, testInfo) => {
    const label = (key: string) => translate(scenario.locale, key)
    const editor = await openQuery(page, scenario.locale, scenario.theme, scenario.width)
    const bars = editor.locator('.query-commandbar')
    await expect(bars).toHaveCount(2)
    for (const bar of await bars.all()) {
      await expect.poll(() => bar.evaluate(el => el.getBoundingClientRect().height)).toBeLessThanOrEqual(42)
      await expect.poll(() => toolbarOverflow(bar)).toEqual([])
    }
    for (const key of ['保存', '另存为', '美化语句', '美化选中语句', '导出查询', '导出 SQL', '查询执行历史', '运行当前语句', '执行计划', '批量查询（只读）', '执行读写脚本', '开始事务', '提交', '回滚']) {
      await expect(editor.getByRole('button', { name: label(key), exact: true })).toBeVisible()
    }
    for (const [layout, key] of [['right', '结果在右侧'], ['editor', '仅编辑器'], ['result', '仅结果集'], ['bottom', '结果在下方']]) {
      const button = editor.getByRole('button', { name: label(key!), exact: true })
      await button.click()
      await expect(button).toHaveAttribute('aria-pressed', 'true')
      await expect(editor.locator('.query-split')).toHaveClass(new RegExp(`\\b${layout}\\b`))
      await expect(editor.locator('.query-layout-controls [aria-pressed="true"]')).toHaveCount(1)
    }
    await editor.getByRole('button', { name: label('运行选中 / 全部'), exact: true }).click()
    await expect(editor.locator('.query-result-panel .data-table')).toContainText('Ada')
    await expect(editor.getByRole('button', { name: label('执行读写脚本'), exact: true })).toBeDisabled()
    await expect(editor.getByRole('button', { name: label('开始事务'), exact: true })).toBeDisabled()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
    await page.screenshot({ path: testInfo.outputPath('query-editor.png'), fullPage: true })
  })
}

test('B15 query transaction controls preserve explicit write and transaction gates', async ({ page }) => {
  const editor = await openQuery(page, 'zh-CN', 'classic-light', 960)
  const begin = editor.getByRole('button', { name: '开始事务', exact: true })
  const commit = editor.getByRole('button', { name: '提交', exact: true })
  const rollback = editor.getByRole('button', { name: '回滚', exact: true })
  await expect(begin).toBeDisabled()
  await expect(commit).toBeDisabled()
  await expect(rollback).toBeDisabled()
  await editor.getByRole('button', { name: '只读 · 启用写入', exact: true }).click()
  await begin.click()
  await expect(editor.locator('.transaction-badge')).toBeVisible()
  await expect(begin).toBeDisabled()
  await expect(commit).toBeEnabled()
  await expect(rollback).toBeEnabled()
  await expect(editor.getByRole('button', { name: '切换执行目标', exact: true })).toBeDisabled()
  await expect(editor.getByRole('button', { name: '执行读写脚本', exact: true })).toBeDisabled()
  await rollback.click()
  await expect(editor.locator('.transaction-badge')).toHaveCount(0)
  await expect(begin).toBeEnabled()
})

test('B15 opening an unchanged query result cell stays clean and permits refresh', async ({ page }) => {
  const { panel, cell, inline } = await savedEditableResult(page)
  await cell.dblclick()
  await expect(inline).toHaveValue('Ada')
  await expect(page.locator('.object-tab.active .object-dirty')).toHaveCount(0)
  const refresh = panel.getByRole('button', { name: '刷新', exact: true })
  await expect(refresh).toBeEnabled()
  await refresh.click()
  await expect(panel.getByRole('button', { name: '批量编辑', exact: true })).toBeVisible()
  await expect(panel.locator('.data-table')).toContainText('Ada')
  expect(await page.evaluate(() => (window as any).__dbexCalls.filter((call: any) => call.action === 'mysql.updateBatch').length)).toBe(0)
  await panel.getByRole('button', { name: '批量编辑', exact: true }).click()
  await cell.dblclick()
  await expect(inline).toHaveValue('Ada')
  await page.locator('.object-tab.active .tab-close').click()
  await expect(page.locator('.saved-query-editor:visible')).toHaveCount(0)
  await expect(page.getByRole('alertdialog', { name: '保存修改？', exact: true })).toHaveCount(0)
})

test('B15 actual and invalid query result edits stay protected while returning to the original clears dirtiness', async ({ page }) => {
  const { panel, cell, inline } = await savedEditableResult(page)
  const refresh = panel.getByRole('button', { name: '刷新', exact: true })
  const dirty = page.locator('.object-tab.active .object-dirty')
  await cell.dblclick()
  await inline.fill('x'.repeat(4097))
  await expect(dirty).toHaveCount(1)
  await expect(refresh).toBeDisabled()
  await page.locator('.object-tab.active .tab-close').click()
  const prompt = page.getByRole('alertdialog', { name: '保存修改？', exact: true })
  await expect(prompt).toBeVisible()
  await expect(prompt.getByRole('button', { name: '保存', exact: true })).toBeDisabled()
  await prompt.getByRole('button', { name: '取消', exact: true }).click()
  await inline.press('Enter')
  await expect(panel.getByRole('alert')).toBeVisible()
  await inline.press('Escape')
  await expect(panel.getByRole('alert')).toHaveCount(0)
  await expect(dirty).toHaveCount(0)
  await cell.dblclick()
  await inline.fill('Alicia')
  await inline.press('Enter')
  await expect(dirty).toHaveCount(1)
  await cell.dblclick()
  await inline.fill('Ada')
  await expect(dirty).toHaveCount(0)
  await inline.press('Escape')
  await expect(dirty).toHaveCount(1)
  await cell.dblclick()
  await inline.fill('Ada')
  await inline.press('Enter')
  await expect(dirty).toHaveCount(0)
  await expect(refresh).toBeEnabled()
  await page.locator('.object-tab.active .tab-close').click()
  await expect(prompt).toHaveCount(0)
  await expect(page.locator('.saved-query-editor:visible')).toHaveCount(0)
  expect(await page.evaluate(() => (window as any).__dbexCalls.filter((call: any) => call.action === 'mysql.updateBatch').length)).toBe(0)
})

test('B15 SQL and lazy JSON editors keep their services available across cancel and save', async ({ page }) => {
  const pageErrors: string[] = []
  page.on('pageerror', error => pageErrors.push(error.message))
  await installBridge(page)
  await page.addInitScript(() => localStorage.setItem('dbex.language', 'zh-CN'))
  await page.goto('/')
  await page.locator('[data-connection-id="sql"]').getByRole('button', { name: '连接', exact: true }).click()
  const tree = page.locator('.resource-list[data-active-session="true"]')
  await tree.locator('.resource-node').filter({ hasText: 'app' }).first().click()
  await tree.locator('.child-node').filter({ hasText: 'users' }).click()
  const workbench = page.locator('.workbench:visible')
  await expect(workbench.locator('.data-table')).toContainText('Ada')
  await workbench.getByRole('button', { name: 'SQL 编辑器', exact: true }).click()

  async function replace(scope: Locator, text: string) {
    const input = scope.locator('.monaco-editor').getByRole('textbox')
    await input.focus()
    await input.press('ControlOrMeta+A')
    await input.press('Backspace')
    await expect.poll(async () => (await scope.locator('.view-lines').textContent() || '').trim()).toBe('')
    await page.keyboard.insertText(text)
    await expect.poll(async () => (await scope.locator('.view-lines').textContent() || '').replace(/\u00a0/g, ' ')).toBe(text)
  }

  await replace(workbench.locator('.query-editor'), 'SELECT * FROM users')
  await workbench.getByRole('button', { name: '数据', exact: true }).click()
  await expect(workbench.getByRole('button', { name: '编辑', exact: true })).toBeDisabled()
  await workbench.getByRole('button', { name: '只读 · 启用写入', exact: true }).click()
  await workbench.locator('.data-table tbody tr').first().click()
  await workbench.getByRole('button', { name: '编辑', exact: true }).click()
  const modal = page.locator('.modal-backdrop:visible').filter({ has: page.locator('.document-editor') })
  const json = modal.locator('.document-editor')

  // A real JSON diagnostic proves its asynchronous language/worker module has
  // loaded before creating the next editor. No fixed sleeps or editor internals.
  await replace(json, '{"id": }')
  await expect(json.locator('.squiggly-error').first()).toBeVisible()
  await replace(json, '{"id":"1","name":"Cancelled","email":"ada@example.test"}')
  await modal.getByRole('button', { name: '取消', exact: true }).click()
  await expect(modal).toHaveCount(0)
  expect(await page.evaluate(() => (window as any).__dbexCalls.filter((call: any) => call.action === 'mysql.update').length)).toBe(0)

  await workbench.getByRole('button', { name: '编辑', exact: true }).click()
  await replace(json, '{"id": }')
  await expect(json.locator('.squiggly-error').first()).toBeVisible()
  await replace(json, '{"id":"1","name":"Verified Save","email":"ada@example.test"}')
  await modal.getByRole('button', { name: '审阅并保存', exact: true }).click()
  await expect(modal).toHaveCount(0)
  const updates = await page.evaluate(() => (window as any).__dbexCalls.filter((call: any) => call.action === 'mysql.update'))
  expect(updates).toHaveLength(1)
  expect(updates[0]).toMatchObject({ sessionId: 'sql', database: 'app', entity: 'users', key: { id: '1' }, original: { name: 'Ada' }, changes: { name: 'Verified Save' }, confirmed: true })
  await workbench.getByRole('button', { name: 'SQL 编辑器', exact: true }).click()
  await expect(workbench.locator('.query-editor .view-lines')).toContainText('SELECT * FROM users')
  expect(pageErrors).toEqual([])
})
