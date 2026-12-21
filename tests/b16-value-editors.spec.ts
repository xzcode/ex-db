import { expect, test, type Locator, type Page } from '@playwright/test'
import { installBridge } from './fixtures/workbench-bridge'
import { en } from '../src/shared/i18n/catalog-en'

const translated = (locale: string, text: string) => locale === 'en' ? en[text] || text : text

async function boot(page: Page, fixture?: () => void, locale = 'zh-CN', theme = 'classic-light') {
  await installBridge(page)
  await page.addInitScript(({ locale, theme }) => { localStorage.setItem('dbex.language', locale); localStorage.setItem('dbex.preferences.v1', JSON.stringify({ language: locale, theme })) }, { locale, theme })
  await page.goto('/')
  if (fixture) await page.evaluate(fixture)
}

async function connect(page: Page, connection = 'sql', locale = 'zh-CN') {
  await page.locator(`[data-connection-id="${connection}"]`).getByRole('button', { name: translated(locale, '连接'), exact: true }).click()
  await expect(page.locator('.resource-list[data-active-session="true"] .resource-node').first()).toBeEnabled()
}

async function openUsers(page: Page, connection = 'sql', locale = 'zh-CN') {
  await connect(page, connection, locale)
  const tree = page.locator('.resource-list[data-active-session="true"]')
  await tree.locator('.resource-node').filter({ hasText: 'app' }).first().click()
  const collections = tree.locator('[data-object-category="collections"]')
  if (connection === 'mongo') await collections.click()
  await tree.locator('.child-node').filter({ hasText: 'users' }).click()
  const workbench = page.locator('.workbench:visible')
  await expect(workbench.locator('.data-table')).toContainText('Ada')
  return workbench
}

async function replaceCode(page: Page, scope: Locator, text: string) {
  const input = scope.locator('.monaco-editor').getByRole('textbox')
  await input.focus()
  await input.press('ControlOrMeta+A')
  await input.press('Backspace')
  await expect.poll(async () => (await scope.locator('.view-lines').textContent() || '').trim()).toBe('')
  await page.keyboard.insertText(text)
  await expect.poll(async () => (await scope.locator('.view-lines').textContent() || '').replace(/\u00a0/g, ' ')).toBe(text)
}

async function openQueryRecord(page: Page) {
  await boot(page, () => { (window as any).__dbexQueryEditFixture = true })
  await connect(page)
  await page.keyboard.press('Control+Shift+Q')
  const editor = page.locator('.saved-query-editor:visible')
  await replaceCode(page, editor.locator('.query-editor'), 'SELECT * FROM users')
  await editor.getByRole('button', { name: '运行选中 / 全部', exact: true }).click()
  const panel = editor.locator('.query-result-panel')
  await expect(panel.locator('.data-table')).toContainText('Ada')
  await expect(panel.getByRole('button', { name: '编辑', exact: true })).toBeDisabled()
  await editor.getByRole('button', { name: '只读 · 启用写入', exact: true }).click()
  const trigger = panel.getByRole('button', { name: '编辑', exact: true })
  await trigger.click()
  const dialog = page.getByRole('dialog', { name: '编辑查询记录', exact: true })
  await expect(dialog).toBeVisible()
  return { editor, panel, dialog, trigger }
}

test('B16 formatting a decimal field preserves every source digit before staging', async ({ page }) => {
  const exact = '123456789012.12345678'
  await boot(page, () => {
    (window as any).__dbexInsertFixture = true
    ;(window as any).__dbexInsertRows = [{ id: '1', name: 'Ada', email: 'ada@example.test', amount: '123456789012.12345678', calculated: '7' }]
  })
  const workbench = await openUsers(page)
  await workbench.getByRole('button', { name: '只读 · 启用写入', exact: true }).click()
  await workbench.locator('tr[data-row-index="0"] [data-grid-field="amount"]').click()
  await workbench.getByRole('button', { name: '字段编辑器', exact: true }).click()
  const field = page.getByRole('dialog', { name: '字段编辑器', exact: true })
  await field.getByRole('button', { name: 'JSON / EJSON', exact: true }).click()
  await field.getByRole('button', { name: '美化语句', exact: true }).click()
  await expect(field.locator('.view-lines')).toContainText(exact)
  await expect(field.getByRole('alert')).toHaveCount(0)
  await field.getByRole('button', { name: '暂存修改', exact: true }).click()
  await expect(field).toHaveCount(0)
  await expect(workbench.getByRole('button', { name: '保存全部修改', exact: true })).toHaveCount(0)
  await expect(workbench.getByRole('button', { name: '保存表格修改', exact: true })).toBeDisabled()
  expect(await page.evaluate(() => (window as any).__dbexCalls.filter((call: any) => call.action === 'mysql.updateBatch').length)).toBe(0)
})

test('B16 switching a BSON field mode preserves its uncommitted tree value and exact Int64 type', async ({ page }) => {
  await boot(page)
  const workbench = await openUsers(page, 'mongo')
  await workbench.getByRole('button', { name: '只读 · 启用写入', exact: true }).click()
  await workbench.locator('tr[data-row-index="0"] [data-grid-field="nested"]').dblclick()
  const field = page.getByRole('dialog', { name: '字段编辑器', exact: true })
  const tree = field.locator('.bson-tree-editor')
  await tree.locator('tr[data-tree-path]').filter({ hasText: 'values' }).first().click()
  await tree.getByRole('button', { name: '修改节点值', exact: true }).click()
  await tree.getByLabel('节点值', { exact: true }).fill('[Long("9007199254740993"), "99"]')
  await field.getByRole('button', { name: 'JSON / EJSON', exact: true }).click()
  await expect(field.locator('.view-lines')).toContainText('9007199254740993')
  await expect(field.locator('.view-lines')).toContainText('$numberLong')
  await field.locator('.dialog-footer').getByRole('button', { name: '暂存修改', exact: true }).click()
  expect(await page.evaluate(() => (window as any).__dbexCalls.some((call: any) => call.action === 'mongo.replaceBatch'))).toBe(false)
  await workbench.getByRole('button', { name: '保存全部修改', exact: true }).click()
  const value = await page.evaluate(() => JSON.parse((window as any).__dbexCalls.filter((call: any) => call.action === 'mongo.replaceBatch').at(-1).edits[0].document).nested.values)
  expect(value).toEqual([{ $numberLong: '9007199254740993' }, '99'])
})

test('B16 closing a field with an unfinished nested array asks before discard and outer stage includes it', async ({ page }) => {
  await boot(page)
  const workbench = await openUsers(page, 'mongo')
  await workbench.getByRole('button', { name: '只读 · 启用写入', exact: true }).click()
  await workbench.locator('tr[data-row-index="0"] [data-grid-field="nested"]').dblclick()
  const field = page.getByRole('dialog', { name: '字段编辑器', exact: true })
  const tree = field.locator('.bson-tree-editor')
  await tree.locator('tr[data-tree-path]').filter({ hasText: 'values' }).first().click()
  await tree.getByRole('button', { name: '数组表格', exact: true }).click()
  const array = tree.locator('.bson-array-editor')
  await array.getByRole('button', { name: '新增元素', exact: true }).click()
  await array.getByLabel('元素值', { exact: true }).fill('Long("9007199254740993")')
  const confirmations: string[] = []
  page.on('dialog', dialog => { confirmations.push(dialog.message()); void dialog.dismiss() })
  await field.locator('.dialog-footer').getByRole('button', { name: '关闭', exact: true }).click()
  await expect(field).toBeVisible()
  expect(confirmations).toHaveLength(1)
  await expect(array.getByLabel('元素值', { exact: true })).toHaveValue('Long("9007199254740993")')
  await field.locator('.dialog-footer').getByRole('button', { name: '暂存修改', exact: true }).click()
  await expect(field).toHaveCount(0)
  await workbench.getByRole('button', { name: '保存全部修改', exact: true }).click()
  const value = await page.evaluate(() => JSON.parse((window as any).__dbexCalls.filter((call: any) => call.action === 'mongo.replaceBatch').at(-1).edits[0].document).nested.values)
  expect(value).toEqual([{ $numberLong: '99' }, '99', { $numberLong: '9007199254740993' }])
})

test('B16 tree row navigation keeps repeated edits and blocks invalid pending values', async ({ page }) => {
  await boot(page)
  const workbench = await openUsers(page, 'mongo')
  await workbench.getByRole('button', { name: '只读 · 启用写入', exact: true }).click()
  await workbench.locator('tr[data-row-index="0"] [data-grid-field="nested"]').dblclick()
  const field = page.getByRole('dialog', { name: '字段编辑器', exact: true })
  const tree = field.locator('.bson-tree-editor')
  const valuesRow = tree.locator('tr[data-tree-path]').filter({ hasText: 'values' }).first()
  const rootRow = tree.locator('tr[data-tree-path]').first()
  await valuesRow.click()
  const edit = tree.getByRole('button', { name: '修改节点值', exact: true })
  await edit.click()
  const value = tree.getByLabel('节点值', { exact: true })
  const draft = '[Long("9007199254740993"), "kept"]'
  await value.fill(draft)
  await valuesRow.click()
  await expect(value).toHaveValue(draft)
  await edit.click()
  await expect(value).toHaveValue(draft)
  await rootRow.click()
  await expect(value).toHaveCount(0)
  await valuesRow.click()
  await edit.click()
  await expect(value).toBeVisible()
  expect(JSON.parse(await value.inputValue())).toEqual([{ $numberLong: '9007199254740993' }, 'kept'])
  await value.fill('Long(')
  await rootRow.click()
  await expect(value).toHaveValue('Long(')
  await expect(valuesRow).toHaveClass(/selected/)
  await expect(tree.locator('.inline-message.error')).toBeVisible()
  await value.fill(draft)
  await field.locator('.dialog-footer').getByRole('button', { name: '暂存修改', exact: true }).click()
  expect(await page.evaluate(() => (window as any).__dbexCalls.some((call: any) => call.action === 'mongo.replaceBatch'))).toBe(false)
  await workbench.getByRole('button', { name: '保存全部修改', exact: true }).click()
  const saved = await page.evaluate(() => JSON.parse((window as any).__dbexCalls.filter((call: any) => call.action === 'mongo.replaceBatch').at(-1).edits[0].document).nested.values)
  expect(saved).toEqual([{ $numberLong: '9007199254740993' }, 'kept'])
})

test('B16 array row and page navigation preserve local drafts before the outer save', async ({ page }) => {
  await boot(page, () => {
    const bridge = (window as any).dbex, execute = bridge.execute
    bridge.execute = async (id: string, operation: any) => {
      const result = await execute(id, operation)
      if (operation.action === 'mongo.find') {
        const document = JSON.parse(result.documents[0])
        document.nested.values = Array.from({ length: 101 }, (_, index) => index === 0 ? { $numberLong: '99' } : String(index))
        result.documents[0] = JSON.stringify(document)
        result.bsonTypes[0].children.nested.children.values.children = Object.fromEntries(document.nested.values.map((_: unknown, index: number) => [String(index), index === 0 ? 'Int64' : 'String']))
      }
      return result
    }
  })
  const workbench = await openUsers(page, 'mongo')
  await workbench.getByRole('button', { name: '只读 · 启用写入', exact: true }).click()
  await workbench.locator('tr[data-row-index="0"] [data-grid-field="nested"]').dblclick()
  const field = page.getByRole('dialog', { name: '字段编辑器', exact: true })
  const tree = field.locator('.bson-tree-editor')
  await tree.locator('tr[data-tree-path]').filter({ hasText: 'values' }).first().click()
  await tree.getByRole('button', { name: '数组表格', exact: true }).click()
  const array = tree.locator('.bson-array-editor')
  const first = array.locator('tr[data-array-index="0"]'), second = array.locator('tr[data-array-index="1"]')
  await first.dblclick()
  const value = array.getByLabel('元素值', { exact: true })
  const exact = 'Long("9007199254740993")'
  await value.fill(exact)
  await first.click()
  await expect(value).toHaveValue(exact)
  await array.getByRole('button', { name: '修改元素', exact: true }).click()
  await expect(value).toHaveValue(exact)
  await second.click()
  await expect(value).toHaveCount(0)
  await expect(first).toContainText('9007199254740993')
  await second.dblclick()
  await value.fill('Long(')
  const next = array.getByRole('button', { name: '下一页', exact: true })
  await next.click()
  await expect(value).toHaveValue('Long(')
  await expect(array.locator('tr[data-array-index="100"]')).toHaveCount(0)
  await expect(array.getByRole('alert')).toBeVisible()
  await value.fill('"second kept"')
  await next.click()
  await expect(array.locator('tr[data-array-index="100"]')).toBeVisible()
  await expect(value).toHaveCount(0)
  await array.getByRole('button', { name: '上一页', exact: true }).click()
  await expect(first).toContainText('9007199254740993')
  await expect(second).toContainText('second kept')
  const confirmations: string[] = []
  page.on('dialog', dialog => { confirmations.push(dialog.message()); void dialog.dismiss() })
  await tree.locator('.tree-array-pane > .editor-toolbar').getByRole('button', { name: '关闭', exact: true }).click()
  await expect(array).toBeVisible()
  expect(confirmations).toHaveLength(1)
  await field.locator('.dialog-footer').getByRole('button', { name: '暂存修改', exact: true }).click()
  expect(await page.evaluate(() => (window as any).__dbexCalls.some((call: any) => call.action === 'mongo.replaceBatch'))).toBe(false)
  await workbench.getByRole('button', { name: '保存全部修改', exact: true }).click()
  const saved = await page.evaluate(() => JSON.parse((window as any).__dbexCalls.filter((call: any) => call.action === 'mongo.replaceBatch').at(-1).edits[0].document).nested.values)
  expect(saved).toHaveLength(101)
  expect(saved.slice(0, 2)).toEqual([{ $numberLong: '9007199254740993' }, 'second kept'])
})

test('B16 corrected query record validation does not mask the next server error', async ({ page }) => {
  const { dialog } = await openQueryRecord(page)
  await dialog.getByLabel('name', { exact: true }).fill('x'.repeat(51))
  await dialog.getByRole('button', { name: '保存修改', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('值超出字段类型的允许范围')
  await dialog.getByLabel('name', { exact: true }).fill('Alicia')
  await page.evaluate(() => {
    const bridge = (window as any).dbex, execute = bridge.execute
    bridge.execute = async (id: string, operation: any) => {
      if (operation.action === 'mysql.updateBatch' && operation.queryResult) throw new Error('DATABASE_ERROR: corrected draft denied')
      return execute(id, operation)
    }
  })
  await dialog.getByRole('button', { name: '保存修改', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('corrected draft denied')
  await expect(dialog.getByLabel('name', { exact: true })).toHaveValue('Alicia')
})

test('B16 query record close protects dirty values and restores focus after a clean cancel', async ({ page }, testInfo) => {
  const { dialog, trigger } = await openQueryRecord(page)
  const confirmations: string[] = []
  page.on('dialog', prompt => { confirmations.push(prompt.message()); void prompt.dismiss() })
  const name = dialog.getByLabel('name', { exact: true })
  await name.fill('Alicia')
  await page.screenshot({ path: testInfo.outputPath('query-record-edits.png'), fullPage: true })
  await dialog.locator('.dialog-header button').click()
  await expect(dialog).toBeVisible()
  expect(confirmations).toHaveLength(1)
  await expect(name).toHaveValue('Alicia')
  const save = dialog.getByRole('button', { name: '保存修改', exact: true })
  await save.focus()
  await page.keyboard.press('Tab')
  await expect(dialog.locator('.dialog-header button')).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(save).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeVisible()
  expect(confirmations).toHaveLength(2)
  await name.fill('Ada')
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(trigger).toBeFocused()
  expect(confirmations).toHaveLength(2)
  expect(await page.evaluate(() => (window as any).__dbexCalls.some((call: any) => call.action === 'mysql.updateBatch'))).toBe(false)
})

test('B16 an in-flight field import cannot overwrite another editable mode', async ({ page }) => {
  await boot(page)
  const workbench = await openUsers(page)
  await workbench.getByRole('button', { name: '只读 · 启用写入', exact: true }).click()
  await workbench.locator('tr[data-row-index="0"] [data-grid-field="name"]').click()
  await workbench.getByRole('button', { name: '字段编辑器', exact: true }).click()
  const field = page.getByRole('dialog', { name: '字段编辑器', exact: true })
  await page.evaluate(() => {
    const read = File.prototype.arrayBuffer
    File.prototype.arrayBuffer = function () {
      return new Promise<ArrayBuffer>((resolve, reject) => { (window as any).__b16ReleaseFieldImport = () => read.call(this).then(resolve, reject) })
    }
  })
  await field.getByLabel('导入文本文件', { exact: true }).setInputFiles({ name: 'pending.txt', mimeType: 'text/plain', buffer: Buffer.from('Imported after release') })
  await expect(field.getByRole('button', { name: 'JSON / EJSON', exact: true })).toBeDisabled()
  await expect(field.getByRole('button', { name: '暂存修改', exact: true })).toBeDisabled()
  await expect(field.locator('.dialog-footer').getByRole('button', { name: '关闭', exact: true })).toBeDisabled()
  await field.locator('.monaco-editor').getByRole('textbox').focus()
  await page.keyboard.insertText('must not overwrite the pending import')
  await expect(field.locator('.view-lines')).toHaveText('Ada')
  await page.evaluate(() => (window as any).__b16ReleaseFieldImport())
  await expect(field.locator('.view-lines')).toContainText('Imported after release')
  await expect(field.getByRole('button', { name: 'JSON / EJSON', exact: true })).toBeEnabled()
  await field.getByRole('button', { name: '暂存修改', exact: true }).click()
  expect(await page.evaluate(() => (window as any).__dbexCalls.some((call: any) => call.action === 'mysql.updateBatch'))).toBe(false)
})

for (const scenario of [{ locale: 'zh-CN', theme: 'classic-light' }, { locale: 'en', theme: 'dark' }]) {
  test(`B16 binary field modes keep readonly and NULL semantics in a narrow ${scenario.locale} ${scenario.theme} dialog`, async ({ page }, testInfo) => {
    const label = (text: string) => translated(scenario.locale, text)
    await page.setViewportSize({ width: 960, height: 800 })
    await boot(page, () => {
      (window as any).__dbexSqlBinaryFixture = true
      ;(window as any).__dbexSqlBinaryRows = [{ id: '1', name: 'Ada', payload: 'AP8=' }, { id: '2', name: 'Null', payload: null }]
    }, scenario.locale, scenario.theme)
    const workbench = await openUsers(page, 'sql', scenario.locale)
    const cell = workbench.locator('tr[data-row-index="0"] [data-grid-field="payload"]')
    await cell.dblclick()
    const field = page.getByRole('dialog', { name: label('字段编辑器'), exact: true })
    await expect(field).toHaveAttribute('aria-modal', 'true')
    await expect(field.getByRole('textbox', { name: label('十六进制'), exact: true })).toHaveValue('00 ff')
    await expect(field.getByRole('textbox', { name: label('十六进制'), exact: true })).toHaveAttribute('readonly', '')
    await expect(field.getByRole('button', { name: label('暂存修改'), exact: true })).toHaveCount(0)
    await expect(field.getByRole('button', { name: label('导入二进制文件'), exact: true })).toHaveCount(0)
    await field.getByRole('button', { name: 'Base64', exact: true }).click()
    await expect(field.getByRole('button', { name: 'Base64', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(field.getByRole('textbox', { name: 'Base64', exact: true })).toHaveValue('AP8=')
    await field.getByRole('button', { name: label('保存数据为') + '…', exact: true }).click()
    expect(await page.evaluate(() => (window as any).__dbexCalls.filter((call: any) => call.action === 'exportBinary').at(-1).base64)).toBe('AP8=')
    const outside = await field.evaluate(el => {
      const frame = el.getBoundingClientRect()
      return [...el.querySelectorAll<HTMLElement>('.field-modes button,.field-actions button,.dialog-footer button')].filter(button => {
        const bounds = button.getBoundingClientRect()
        return bounds.left < frame.left || bounds.right > frame.right || bounds.top < frame.top || bounds.bottom > frame.bottom
      }).map(button => button.getAttribute('aria-label'))
    })
    expect(outside).toEqual([])
    await page.screenshot({ path: testInfo.outputPath('field-readonly.png'), fullPage: true })
    await field.locator('.dialog-footer').getByRole('button', { name: label('关闭'), exact: true }).click()
    await workbench.getByRole('button', { name: label('只读 · 启用写入'), exact: true }).click()
    await cell.dblclick()
    const hex = field.getByRole('textbox', { name: label('十六进制'), exact: true })
    await hex.fill('invalid bytes')
    await field.getByRole('button', { name: 'Base64', exact: true }).click()
    await expect(hex).toHaveValue('invalid bytes')
    await expect(field.getByRole('alert')).toBeVisible()
    await hex.fill('00 ff')
    await field.getByRole('button', { name: label('清空二进制数据'), exact: true }).click()
    await expect(hex).toHaveValue('')
    await field.getByRole('button', { name: label('设为 NULL'), exact: true }).click()
    await expect(field.locator('.field-null-badge')).toHaveText('NULL')
    await field.getByRole('button', { name: label('暂存修改'), exact: true }).click()
    expect(await page.evaluate(() => (window as any).__dbexCalls.some((call: any) => call.action === 'mysql.mixedUpdateBatch'))).toBe(false)
    await workbench.getByRole('button', { name: label('保存全部修改'), exact: true }).click()
    const update = await page.evaluate(() => (window as any).__dbexCalls.filter((call: any) => call.action === 'mysql.mixedUpdateBatch').at(-1))
    expect(update).toMatchObject({ confirmed: true, edits: [{ key: { id: '1' }, original: { binary: { payload: 'AP8=' } }, binaryChanges: { payload: null } }] })
  })
}
