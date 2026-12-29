import { expect, test, type Locator, type Page } from '@playwright/test'
import { installBridge } from './fixtures/workbench-bridge'

test.use({ locale: 'zh-CN' })

async function start(page: Page, theme = 'classic-light', language = 'zh-CN') {
  await installBridge(page)
  await page.addInitScript(({ theme, language }) => {
    localStorage.setItem('dbex.language', language)
    localStorage.setItem('dbex.preferences.v1', JSON.stringify({ theme, language, startup: 'empty' }))
    ;(window as any).__dbexB3Fixture = true
  }, { theme, language })
  await page.goto('/')
  await page.locator('.connection-item').filter({ hasText: 'MySQL Local' }).getByTitle(language === 'en' ? 'Connect' : '连接', { exact: true }).click()
}

async function createTable(page: Page, theme = 'classic-light', language = 'zh-CN') {
  await start(page, theme, language)
  const english = language === 'en'
  await page.locator('.resource-list[data-active-session="true"] [data-object-kind="database"]').first().click({ button: 'right' })
  await page.locator('.database-context-menu').getByRole('button', { name: english ? 'New table' : '新建表', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: english ? 'New table' : '新建表', exact: true })
  await dialog.getByLabel(english ? 'Table name' : '表名称', { exact: true }).fill('b16_fields')
  for (const [number, name] of [[2, 'payload'], [3, 'notes']] as const) {
    await dialog.getByRole('button', { name: english ? /Add (field|column)/ : /添加字段/ }).click()
    await dialog.getByLabel(english ? new RegExp('^(Field|Column) name ' + number + '$') : '字段名称 ' + number, { exact: true }).fill(name)
  }
  return dialog
}

async function alterTable(page: Page) {
  await start(page)
  await page.evaluate(() => {
    const api = (window as any).dbex, execute = api.execute.bind(api)
    api.execute = async (id: string, operation: any) => {
      const result = await execute(id, operation)
      if (operation.action === 'mysql.tableDesign') {
        result.tableDesign.indexes.push({ name: 'ix_secondary', definition: 'BTREE (name)', columns: ['name'], droppable: true, optimizer: 'enabled', nativeType: 'BTREE' })
      }
      return result
    }
  })
  const tree = page.locator('.resource-list[data-active-session="true"]')
  await tree.locator('[data-object-kind="database"]').first().click()
  await tree.locator('[data-object-kind="table"]').filter({ hasText: 'users' }).click({ button: 'right' })
  await page.locator('.database-context-menu').getByRole('button', { name: '设计表', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '设计表', exact: true })
  await expect(dialog.getByRole('button', { name: '刷新结构', exact: true })).toBeEnabled()
  return dialog
}

function indexRow(dialog: Locator, name: string) {
  return dialog.locator('.design-record-grid tbody tr').filter({ has: dialog.page().getByRole('cell', { name, exact: true }) })
}

test('B16 advanced field properties stay with their field after reordering and removal before it', async ({ page }) => {
  const dialog = await createTable(page)
  await dialog.getByRole('button', { name: '高级字段属性 2', exact: true }).click()
  await dialog.getByLabel('字段字符集', { exact: true }).fill('utf8mb4')
  await dialog.getByRole('button', { name: '下移字段 2', exact: true }).click()
  await expect(dialog.locator('.design-form-panel')).toContainText('payload')
  await expect(dialog.getByLabel('字段字符集', { exact: true })).toHaveValue('utf8mb4')
  await dialog.getByRole('button', { name: '移除字段 2', exact: true }).click()
  await expect(dialog.locator('.design-form-panel')).toContainText('payload')
  await dialog.getByLabel('字段排序规则', { exact: true }).fill('utf8mb4_bin')
  await dialog.getByRole('tab', { name: 'SQL 预览', exact: true }).click()
  await expect(dialog.locator('.table-create-preview')).toContainText('`payload` VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin')
  expect(await page.evaluate(() => (window as any).__dbexCalls.some((call: any) => call.action === 'mysql.createTable'))).toBe(false)
})

test('B16 removing the field being inspected closes its advanced editor instead of editing the next field', async ({ page }) => {
  const dialog = await createTable(page)
  await dialog.getByRole('button', { name: '高级字段属性 2', exact: true }).click()
  await dialog.getByLabel('字段字符集', { exact: true }).fill('utf8mb4')
  await dialog.getByRole('button', { name: '移除字段 2', exact: true }).click()
  await expect(dialog.locator('.advanced-column-fields')).toHaveCount(0)
  await expect(dialog.getByLabel('字段名称 2', { exact: true })).toHaveValue('notes')
  await dialog.getByRole('button', { name: '高级字段属性 2', exact: true }).click()
  await expect(dialog.getByLabel('字段字符集', { exact: true })).toHaveValue('')
})

test('B16 moving another field to the boundary keeps the inspected field and its focus context', async ({ page }) => {
  const dialog = await createTable(page)
  await dialog.getByRole('button', { name: '高级字段属性 2', exact: true }).click()
  await dialog.getByLabel('字段字符集', { exact: true }).fill('utf8mb4')
  await dialog.getByRole('button', { name: '下移字段 1', exact: true }).click()
  await dialog.getByRole('button', { name: '下移字段 2', exact: true }).click()
  await expect(dialog.locator('.advanced-panel-heading')).toContainText('payload')
  await expect(dialog.getByLabel('字段字符集', { exact: true })).toHaveValue('utf8mb4')
  await expect(dialog.getByLabel('字段名称 1', { exact: true })).toBeFocused()
  await expect(dialog.getByLabel('字段名称 3', { exact: true })).toHaveValue('id')
})

test('B16 unfinished index renames survive reopening and declined changes of target', async ({ page }) => {
  const dialog = await alterTable(page)
  await dialog.getByRole('tab', { name: '索引', exact: true }).click()
  await indexRow(dialog, 'ix_name').getByRole('button', { name: '重命名索引', exact: true }).click()
  const input = dialog.getByLabel('索引新名称', { exact: true })
  await input.fill('ix_pending_name')
  await indexRow(dialog, 'ix_name').getByRole('button', { name: '重命名索引', exact: true }).click()
  await expect(input).toHaveValue('ix_pending_name')
  page.once('dialog', prompt => prompt.dismiss())
  await indexRow(dialog, 'ix_secondary').getByRole('button', { name: '重命名索引', exact: true }).click()
  await expect(input).toHaveValue('ix_pending_name')
  await expect(dialog.getByRole('button', { name: '保存结构', exact: true })).toBeDisabled()
  page.once('dialog', prompt => prompt.accept())
  await indexRow(dialog, 'ix_secondary').getByRole('button', { name: '重命名索引', exact: true }).click()
  await expect(input).toHaveValue('ix_secondary')
  expect(await page.evaluate(() => (window as any).__dbexCalls.some((call: any) => call.action === 'mysql.alterTable'))).toBe(false)
})

test('B16 field locating cycles matches without hiding rows or consuming IME Escape', async ({ page }) => {
  const dialog = await createTable(page)
  await dialog.getByRole('button', { name: '添加字段', exact: true }).click()
  await dialog.getByLabel('字段名称 4', { exact: true }).fill('payload_extra')
  await dialog.getByLabel('字段名称 1', { exact: true }).focus()
  await page.keyboard.press('ControlOrMeta+f')
  const search = dialog.getByRole('textbox', { name: '查找字段', exact: true })
  await expect(search).toBeFocused()
  await search.fill('pay')
  await search.press('Enter')
  await expect(dialog.getByLabel('字段名称 2', { exact: true })).toBeFocused()
  await expect(dialog.locator('.field-find-count')).toHaveText('1 / 2')
  await page.keyboard.press('F3')
  await expect(dialog.getByLabel('字段名称 4', { exact: true })).toBeFocused()
  await expect(dialog.locator('.field-find-count')).toHaveText('2 / 2')
  await page.keyboard.press('Shift+F3')
  await expect(dialog.getByLabel('字段名称 2', { exact: true })).toBeFocused()
  await page.keyboard.press('ControlOrMeta+f')
  await search.dispatchEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true, cancelable: true })
  await expect(search).toHaveValue('pay')
  await expect(dialog).toBeVisible()
  await search.press('Escape')
  await expect(search).toHaveValue('')
  await expect(dialog.getByLabel('字段名称 2', { exact: true })).toBeFocused()
  await expect(dialog.locator('.table-designer-grid tbody tr')).toHaveCount(4)
  expect(await page.evaluate(() => (window as any).__dbexCalls.some((call: any) => call.action === 'mysql.createTable'))).toBe(false)
})

test('B16 locating another field preserves a declined unfinished change and stages only the edited field', async ({ page }) => {
  const dialog = await alterTable(page)
  await dialog.locator('tr[data-column-name="name"]').click()
  await dialog.getByRole('button', { name: '修改字段', exact: true }).click()
  await dialog.getByLabel('长度 / 精度', { exact: true }).fill('100')
  await page.keyboard.press('ControlOrMeta+f')
  const search = dialog.getByRole('textbox', { name: '查找字段', exact: true })
  await expect(search).toBeFocused()
  await search.fill('id')
  page.once('dialog', prompt => prompt.dismiss())
  await search.press('Enter')
  await expect(dialog.locator('tr[data-column-name="name"]')).toHaveClass(/selected/)
  await expect(dialog.getByLabel('长度 / 精度', { exact: true })).toHaveValue('100')
  await expect(dialog.getByRole('button', { name: '保存结构', exact: true })).toBeDisabled()
  await search.press('Escape')
  await expect(search).toHaveValue('')
  await expect(dialog.getByLabel('长度 / 精度', { exact: true })).toHaveValue('100')
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: '加入修改计划', exact: true }).click()
  await dialog.getByRole('tab', { name: 'SQL 预览', exact: true }).click()
  await expect(dialog.locator('.design-ddl')).toContainText('`name` VARCHAR(100)')
  await expect(dialog.locator('.design-queue-item')).toHaveCount(1)
  expect(await page.evaluate(() => (window as any).__dbexCalls.some((call: any) => call.action === 'mysql.alterTable'))).toBe(false)
})

test('B16 unadded index inputs remain reachable from SQL preview and block submission until staged', async ({ page }) => {
  const dialog = await createTable(page)
  await dialog.getByRole('button', { name: '解锁此会话', exact: true }).click()
  await dialog.getByRole('tab', { name: '索引', exact: true }).click()
  await dialog.getByLabel('索引名称', { exact: true }).fill('ix_payload')
  await dialog.getByRole('button', { name: /添加字段/ }).click()
  await dialog.getByLabel('索引字段 1', { exact: true }).selectOption('payload')
  await expect(dialog.getByRole('button', { name: '创建表', exact: true })).toBeDisabled()
  await page.keyboard.press('ControlOrMeta+Enter')
  expect(await page.evaluate(() => (window as any).__dbexCalls.some((call: any) => call.action === 'mysql.createTable'))).toBe(false)
  await dialog.getByRole('tab', { name: 'SQL 预览', exact: true }).click()
  await expect(dialog.locator('.designer-pending-input')).toContainText('索引或约束仍有未添加的输入。')
  await dialog.locator('.designer-pending-input').getByRole('button', { name: '索引', exact: true }).click()
  await expect(dialog.getByLabel('索引名称', { exact: true })).toHaveValue('ix_payload')
  await expect(dialog.getByLabel('索引字段 1', { exact: true })).toHaveValue('payload')
  await dialog.getByRole('button', { name: '添加索引', exact: true }).click()
  await expect(dialog.locator('.designer-pending-input')).toHaveCount(0)
  await dialog.getByRole('tab', { name: 'SQL 预览', exact: true }).click()
  await expect(dialog.locator('.table-create-preview pre')).toContainText('`ix_payload`')
  await dialog.getByRole('button', { name: '复制 DDL', exact: true }).click()
  await expect.poll(() => page.evaluate(() => (window as any).__dbexCalls.filter((call: any) => call.action === 'copyText').at(-1)?.value)).toContain('`ix_payload`')
  await dialog.getByRole('button', { name: '创建表', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(await page.evaluate(() => (window as any).__dbexCalls.find((call: any) => call.action === 'mysql.createTable'))).toMatchObject({ confirmed: true, definition: { name: 'b16_fields', indexes: [{ name: 'ix_payload', columns: [{ name: 'payload' }] }] } })
})

for (const scenario of [
  { theme: 'classic-light', language: 'zh-CN', width: 960, height: 760 },
  { theme: 'dark', language: 'en', width: 760, height: 720 },
]) {
  test(`B16 table designer keeps field actions and footer reachable at ${scenario.width}px ${scenario.language}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: scenario.width, height: scenario.height })
    const dialog = await createTable(page, scenario.theme, scenario.language)
    const english = scenario.language === 'en'
    await dialog.getByRole('button', { name: english ? 'Advanced column properties 2' : '高级字段属性 2', exact: true }).click()
    await expect(dialog.locator('.advanced-form-panel')).toContainText('payload')
    const bounds = await dialog.boundingBox()
    expect(bounds).not.toBeNull()
    expect(bounds!.x).toBeGreaterThanOrEqual(0)
    expect(bounds!.y).toBeGreaterThanOrEqual(0)
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(scenario.width)
    expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(scenario.height)
    expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true)
    await expect(dialog.getByRole('button', { name: english ? 'Create table' : '创建表', exact: true })).toBeInViewport()
    await expect(dialog.getByRole('button', { name: english ? 'Close' : '关闭', exact: true })).toBeInViewport()
    await expect(dialog.getByRole('textbox', { name: english ? 'Find fields' : '查找字段', exact: true })).toBeInViewport()
    await page.screenshot({ path: testInfo.outputPath(`table-designer-${scenario.width}-${scenario.language}.png`) })
  })
}
