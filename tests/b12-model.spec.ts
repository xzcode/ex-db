import { expect, test, type Locator, type Page } from '@playwright/test'
import { sealDesign } from '../src/main/operations/design-snapshot'
import { createDesignStatements, type DesignForeignKey, type ExistingColumn, type TableDesignSnapshot } from '../src/shared/object-design'
import { modelFromSnapshots, type SchemaModelDocument, type SchemaModelKind } from '../src/shared/schema-model'
import { newTableColumn, type TableColumnDraft } from '../src/shared/table-designer'
import { sqliteRebuildInfo } from '../src/shared/sqlite-rebuild'

test.use({ locale: 'zh-CN' })

function mysqlSnapshot(entity: string, columns: TableColumnDraft[], foreignKeys: DesignForeignKey[] = []): TableDesignSnapshot {
  const definition = createDesignStatements('mysql', 'app', { name: entity, columns, foreignKeys, engine: 'InnoDB' })[0]!
  const fields: ExistingColumn[] = columns.map(column => ({ name: column.name, type: column.type + (column.parameters ? '(' + column.parameters + ')' : ''), key: column.key, nullable: column.nullable, draft: column, extra: column.autoIncrement ? 'AUTO_INCREMENT' : '' }))
  return sealDesign({ kind: 'mysql', database: 'app', entity, engine: 'InnoDB', definition, columns: fields, indexes: [{ name: 'PRIMARY', definition: 'PRIMARY KEY', primary: true, droppable: false, columns: columns.filter(column => column.key).map(column => column.name) }], constraints: foreignKeys.map(foreign => ({ name: foreign.name, kind: 'foreign', definition: foreign.columns.join(', ') + ' → ' + foreign.parent, foreign, droppable: true })), options: { serverVersion: '8.4.13', checkConstraints: 'true' }, writable: true, primaryKeys: columns.filter(column => column.key).map(column => column.name) })
}
function fixtureSources(kind: SchemaModelKind): TableDesignSnapshot[] {
  if (kind === 'sqlite') {
    const definition = 'CREATE TABLE "notes" ("id" INTEGER PRIMARY KEY, "name" TEXT NOT NULL)'
    const columns: ExistingColumn[] = [{ name: 'id', type: 'INTEGER', nullable: false, key: true }, { name: 'name', type: 'TEXT', nullable: false, key: false }]
    const rebuild = sqliteRebuildInfo({ entity: 'notes', tableSql: definition, fields: columns.map(column => ({ ...column, hidden: false })), primary: ['id'], indexes: [], triggers: [], withoutRowid: false, strict: false, rowidAlias: 'id' })
    for (const column of columns) column.draft = rebuild.columns.find(item => item.name === column.name)?.draft
    return [sealDesign({ kind, database: 'main', entity: 'notes', engine: 'SQLite', definition, columns, indexes: [], constraints: [], primaryKeys: ['id'], options: { schemaVersion: '1', strict: 'false', withoutRowid: 'false' }, writable: true, sqliteRebuild: rebuild })]
  }
  const key = (name: string, primary = false) => ({ ...newTableColumn('mysql', name, primary), autoIncrement: false, nullable: !primary })
  const customers = mysqlSnapshot('customers', [key('tenant_id', true), key('id', true), { ...newTableColumn('mysql', 'name'), type: 'VARCHAR', parameters: '120' }])
  const orders = mysqlSnapshot('orders', [key('id', true), key('tenant_id'), key('customer_id'), key('parent_id'), key('region_id')], [
    { name: 'fk_customer', columns: ['tenant_id', 'customer_id'], parent: 'customers', parentColumns: ['tenant_id', 'id'], onDelete: 'RESTRICT', onUpdate: 'CASCADE' },
    { name: 'fk_parent_order', columns: ['parent_id'], parent: 'orders', parentColumns: ['id'], onDelete: 'SET NULL', onUpdate: 'RESTRICT' },
    { name: 'fk_region', columns: ['region_id'], parent: 'regions', parentDatabase: 'archive', parentColumns: ['id'], onDelete: 'RESTRICT', onUpdate: 'RESTRICT' },
  ])
  return kind === 'mariadb' ? [customers, orders].map(value => sealDesign({ ...value, kind, options: { ...value.options, serverVersion: '11.4.13-MariaDB' } })) : [customers, orders]
}

async function installModelBridge(page: Page, options: { kind?: SchemaModelKind; transaction?: boolean; offline?: boolean; locale?: string } = {}) {
  const kind = options.kind || 'mysql', sources = fixtureSources(kind), database = kind === 'sqlite' ? 'main' : 'app'
  const document = modelFromSnapshots(kind, database, sources, database + ' model')
  await page.addInitScript(({ kind, database, sources, document, options }) => {
    localStorage.setItem('dbex.language', options.locale || 'zh-CN')
    localStorage.setItem('dbex.preferences.v1', JSON.stringify({ startup: 'empty' }))
    const fixture = { id: 'schema-fixture', name: 'B12 Model', kind, host: '127.0.0.1', port: kind === 'sqlite' ? undefined : 3306, filePath: kind === 'sqlite' ? '/tmp/model.sqlite' : undefined, sshEnabled: false, tlsEnabled: false }
    let session = { ...fixture, connectionId: fixture.id, displayHost: fixture.host, writable: false, transaction: !!options.transaction }
    const calls: any[] = [], saved: any[] = []
    let rejectPending: ((error: Error) => void) | undefined, stamp = 0
    const root = { id: 'root-' + database, label: database, kind: 'database', database }
    const nodes = sources.map(source => ({ id: database + '-' + source.entity, label: source.entity, database, entity: source.entity, kind: 'table' }))
    const empty = { columns: [], rows: [] }
    const snapshot = (entity: string) => sources.find(source => source.entity === entity)!
    ;(window as any).__modelCalls = calls
    ;(window as any).__modelSaved = saved
    ;(window as any).__modelImport = { ...document, id: 'imported-model', name: 'Imported model' }
    ;(window as any).dbex = {
      windowChrome: 'native', workspaceWindowId: 'primary',
      async getSystemLanguage() { return options.locale || 'zh-CN' }, async setLocale() {}, async restoreWorkspaceWindows() {},
      async listConnections() { return options.offline ? [] : [fixture] }, async connectSaved() { return session }, async disconnect() { calls.push({ action: 'disconnect' }) },
      async roots() { return [root] }, async children() { return nodes },
      async execute(_id: string, operation: any) {
        calls.push({ channel: 'execute', ...structuredClone(operation) })
        if (operation.action === 'mysql.tableDesign') {
          const value = structuredClone(snapshot(operation.entity))
          if ((window as any).__modelStale) value.revision = 'b'.repeat(64)
          return { ...empty, tableDesign: value }
        }
        if (operation.action === 'mysql.structure') {
          const source = snapshot(operation.entity)
          return { columns: ['name', 'type'], rows: source.columns.map(field => ({ name: field.name, type: field.type })), primaryKeys: source.primaryKeys, objectCapabilities: { insert: true, update: true, delete: true, import: true, transactional: true } }
        }
        if (operation.action === 'mysql.browse') return { columns: ['id'], rows: [{ id: '1' }], primaryKeys: ['id'], queryReadOnly: true }
        if (operation.action === 'mysql.inspect') return { ...empty, inspection: { kind: 'table', metrics: [] } }
        if (operation.action === 'mysql.databaseOptions') return { ...empty, databaseOptions: { engines: ['InnoDB'], defaultEngine: 'InnoDB', serverVersion: '8.4.13', charsets: [], collations: [] } }
        return empty
      },
      async executeQuery(_id: string, operation: any) {
        calls.push({ channel: 'executeQuery', ...structuredClone(operation) })
        if (operation.action === 'schemaModel.catalog') {
          const names = kind === 'sqlite' ? ['notes'] : ['customers', 'orders', ...Array.from({ length: 49 }, (_, i) => 'table_' + String(i).padStart(2, '0'))]
          const filtered = names.filter(name => name.includes(operation.search || '')), offset = operation.offset || 0
          return { ...empty, schemaModelCatalog: { tables: filtered.slice(offset, offset + operation.limit).map(name => ({ name, engine: kind === 'sqlite' ? 'SQLite' : 'InnoDB' })), offset, limit: operation.limit, hasMore: offset + operation.limit < filtered.length } }
        }
        if (operation.action === 'schemaModel.read') {
          if ((window as any).__modelHang) return new Promise((_resolve, reject) => { rejectPending = reject })
          return { ...empty, schemaModel: { ...structuredClone(document), name: operation.name || database, tables: document.tables.filter(table => operation.entities.includes(table.source!.entity)) } }
        }
        return empty
      },
      async cancelQuery() { calls.push({ action: 'cancelQuery' }); rejectPending?.(Error('CANCELLED: 操作已取消')); rejectPending = undefined; return true },
      async setWriteAccess(_id: string, enabled: boolean) { calls.push({ action: 'setWriteAccess', enabled }); session = { ...session, writable: enabled }; return session },
      async listSchemaModels() { calls.push({ action: 'listSchemaModels' }); return saved.map(model => ({ id: model.id, name: model.name, kind: model.kind, database: model.database, updatedAt: model.updatedAt, tableCount: model.tables.length })) },
      async getSchemaModel(id: string) { calls.push({ action: 'getSchemaModel', id }); return structuredClone(saved.find(model => model.id === id)) },
      async saveSchemaModel(model: any) {
        calls.push({ action: 'saveSchemaModel', model: structuredClone(model) })
        const value = { ...structuredClone(model), updatedAt: new Date(Date.parse(document.updatedAt) + ++stamp * 1000).toISOString() }, at = saved.findIndex(item => item.id === model.id)
        if (at >= 0) saved[at] = value; else saved.push(value)
        return structuredClone(value)
      },
      async deleteSchemaModel(id: string) { calls.push({ action: 'deleteSchemaModel', id }); const at = saved.findIndex(item => item.id === id); if (at >= 0) saved.splice(at, 1) },
      async importSchemaModel() { calls.push({ action: 'importSchemaModel' }); return structuredClone((window as any).__modelImport) },
      async exportSchemaModel(model: any, format: string, content?: string) { calls.push({ action: 'exportSchemaModel', model: structuredClone(model), format, content }); return true },
      async exportFile(name: string, content: string, format: string) { calls.push({ action: 'exportFile', name, content, format }); return true },
      async copyText(content: string) { calls.push({ action: 'copyText', content }) },
      async listSnippets() { return [] }, async listSavedQueries() { return [] }, async loadRecovery() { return null }, async saveRecovery() {}, async deleteRecovery() {},
      async getCatalogOrganization() { return { groups: [], assignments: {} } }, async readClipboardText() { return '' },
      async listHistory() { return [] }, async listBrowseProfiles() { return [] }, async listDataToolProfiles() { return [] },
    }
  }, { kind, database, sources, document, options })
}

async function openModel(page: Page, offline = false) {
  await page.goto('/')
  if (!offline) await page.locator('.connection-item').filter({ hasText: 'B12 Model' }).getByTitle('连接', { exact: true }).click()
  await page.getByRole('button', { name: '数据库模型', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '数据库模型', exact: true })
  await expect(dialog.getByRole('button', { name: '保存模型', exact: true })).toBeEnabled()
  return dialog
}
async function reverse(dialog: Locator, names: string[]) {
  for (const name of names) await dialog.locator('.schema-catalog-list label').filter({ hasText: new RegExp('^' + name + '$') }).getByRole('checkbox').check()
  await dialog.getByRole('button', { name: '读取所选表结构', exact: true }).click()
  await expect(dialog.locator('.schema-model-footer [role="status"]')).toContainText('已读取 ' + names.length + ' 个表')
}
async function selectTable(dialog: Locator, name: string) {
  await dialog.locator('.schema-model-table-list > button').filter({ has: dialog.page().locator('span', { hasText: new RegExp('^' + name + '$') }) }).click()
  return dialog.getByRole('region', { name: '模型表编辑器' })
}
async function calls(page: Page, action?: string) { return page.evaluate(action => (window as any).__modelCalls.filter((call: any) => !action || call.action === action), action) }
async function addTextField(dialog: Locator, name: string) {
  const editor = dialog.locator('.schema-model-editor')
  await editor.getByRole('button', { name: '添加字段', exact: true }).click()
  await editor.getByLabel('字段名称', { exact: true }).fill(name)
  await editor.getByRole('button', { name: '加入模型', exact: true }).click()
  await expect(editor.locator('.schema-field-list')).toContainText(name)
}

test('B12 selected reverse engineering renders composite, self and external relations; canvas and native file exports preserve the model', async ({ page }, testInfo) => {
  await installModelBridge(page)
  const dialog = await openModel(page)
  expect(await calls(page, 'schemaModel.read')).toHaveLength(0)
  await dialog.locator('.schema-catalog-list label').filter({ hasText: /^customers$/ }).getByRole('checkbox').check()
  await dialog.getByRole('button', { name: '下一页', exact: true }).click()
  await expect(dialog.locator('.schema-catalog-list')).toContainText('table_48')
  await expect(dialog.getByText('已选择 1 个表', { exact: true })).toBeVisible()
  await dialog.getByRole('button', { name: '上一页', exact: true }).click()
  await expect(dialog.locator('.schema-catalog-list label').filter({ hasText: /^customers$/ }).getByRole('checkbox')).toBeChecked()
  await dialog.locator('.schema-catalog-list label').filter({ hasText: /^orders$/ }).getByRole('checkbox').check()
  await dialog.getByRole('button', { name: '读取所选表结构', exact: true }).click()
  await expect(dialog.locator('.schema-model-footer [role="status"]')).toContainText('已读取 2 个表')
  expect((await calls(page, 'schemaModel.read'))[0].entities).toEqual(['customers', 'orders'])
  await expect(dialog.locator('.schema-table-card')).toHaveCount(3)
  await expect(dialog.locator('.schema-relation')).toHaveCount(3)
  await dialog.getByRole('button', { name: '外键关系 fk_customer: orders → app.customers', exact: true }).focus()
  await page.keyboard.press('Enter')
  await expect(dialog.locator('.schema-relation-inspector')).toContainText('tenant_id')
  await expect(dialog.locator('.schema-relation-inspector')).toContainText('customer_id')
  await expect(dialog.locator('.schema-table-card.active')).toHaveCount(2)
  await dialog.getByRole('button', { name: '定位来源表', exact: true }).click()
  const card = dialog.locator('.schema-table-card').filter({ has: page.locator('title', { hasText: /^orders$/ }) })
  const before = await card.getAttribute('transform')
  const box = await card.boundingBox(); expect(box).toBeTruthy()
  await page.mouse.move(box!.x + 50, box!.y + 15); await page.mouse.down(); await page.mouse.move(box!.x + 115, box!.y + 55, { steps: 5 }); await page.mouse.up()
  expect(await card.getAttribute('transform')).not.toBe(before)
  await dialog.getByRole('button', { name: '放大模型', exact: true }).click()
  await expect(dialog.getByLabel('模型缩放', { exact: true })).not.toHaveText('100%')
  await expect(dialog.getByLabel('模型缩略图：点击定位', { exact: true })).toBeVisible()
  await dialog.getByRole('button', { name: '自动布局', exact: true }).click()
  await dialog.getByLabel('模型名称', { exact: true }).fill('Orders map')
  await dialog.getByRole('button', { name: '保存模型', exact: true }).click()
  await expect(dialog.locator('.schema-model-footer [role="status"]')).toHaveText('模型已保存在本机。')
  await page.screenshot({ path: testInfo.outputPath('b12-relations.png') })
  for (const format of ['json', 'svg', 'png']) {
    await dialog.getByLabel('模型导出格式', { exact: true }).selectOption(format)
    await dialog.getByRole('button', { name: '导出模型', exact: true }).click()
    await expect.poll(async () => (await calls(page, 'exportSchemaModel')).filter(call => call.format === format).length).toBe(1)
  }
  const exported = await calls(page, 'exportSchemaModel')
  expect(exported.slice(0, 2).every(call => call.content === undefined)).toBe(true)
  expect(Buffer.from(exported[2].content, 'base64').subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  expect(exported[2].model.tables[1].source.constraints[0].foreign.columns).toEqual(['tenant_id', 'customer_id'])
  const saved = (await calls(page, 'saveSchemaModel'))[0].model
  await dialog.getByRole('button', { name: '打开模型', exact: true }).click()
  await dialog.getByRole('button', { name: '打开模型 Orders map', exact: true }).click()
  await expect(dialog.getByLabel('模型名称', { exact: true })).toHaveValue('Orders map')
  expect((await calls(page, 'getSchemaModel'))[0].id).toBe(saved.id)
  await expect(dialog.locator('.schema-table-card').first()).toHaveAttribute('transform', `translate(${saved.tables[0].x} ${saved.tables[0].y})`)
  expect((await calls(page)).filter(call => ['mysql.query', 'mysql.alterTable', 'mysql.createTable'].includes(call.action))).toEqual([])
})

test('B12 offline visual model editing preserves references across renaming and keeps form, close and window guards', async ({ page }) => {
  await installModelBridge(page, { offline: true })
  const dialog = await openModel(page, true)
  await dialog.getByRole('button', { name: '新建模型', exact: true }).click()
  await dialog.getByLabel('新模型名称', { exact: true }).fill('Offline design')
  await dialog.getByLabel('模型数据库名称', { exact: true }).fill('app')
  await dialog.getByRole('button', { name: '创建空模型', exact: true }).click()
  await dialog.getByRole('button', { name: '添加模型表', exact: true }).first().click()
  let editor = dialog.locator('.schema-model-editor')
  await editor.getByRole('button', { name: '重命名模型表', exact: true }).click()
  await editor.getByLabel('模型表名称', { exact: true }).fill('customers')
  await editor.getByRole('button', { name: '加入模型', exact: true }).click()
  await dialog.getByRole('button', { name: '添加模型表', exact: true }).first().click()
  await editor.getByRole('button', { name: '重命名模型表', exact: true }).click()
  await editor.getByLabel('模型表名称', { exact: true }).fill('orders')
  await editor.getByRole('button', { name: '加入模型', exact: true }).click()
  await editor.getByRole('button', { name: '添加字段', exact: true }).click()
  await editor.getByLabel('字段名称', { exact: true }).fill('customer_id')
  await editor.getByLabel('字段类型', { exact: true }).selectOption('BIGINT')
  await expect(dialog.getByRole('button', { name: '保存模型', exact: true })).toBeDisabled()
  await editor.getByRole('button', { name: '加入模型', exact: true }).click()
  await editor.getByRole('button', { name: '索引', exact: true }).click()
  await editor.getByRole('button', { name: '新建索引', exact: true }).click()
  await editor.getByLabel('索引名称', { exact: true }).fill('ix_customer')
  await editor.getByLabel('索引字段 1', { exact: true }).selectOption('customer_id')
  await editor.getByRole('button', { name: '加入模型', exact: true }).click()
  await editor.getByRole('button', { name: '外键', exact: true }).click()
  await editor.getByRole('button', { name: '新建外键', exact: true }).click()
  await editor.getByLabel('外键名称', { exact: true }).fill('fk_customer')
  await editor.getByLabel('字段 1', { exact: true }).selectOption('customer_id')
  await editor.getByLabel('引用模型表', { exact: true }).selectOption({ label: 'app.customers' })
  await editor.getByRole('button', { name: '加入模型', exact: true }).click()
  await selectTable(dialog, 'customers')
  await editor.getByRole('button', { name: '重命名模型表', exact: true }).click()
  await editor.getByLabel('模型表名称', { exact: true }).fill('clients')
  await editor.getByRole('button', { name: '加入模型', exact: true }).click()
  await dialog.getByRole('tab', { name: '结构变更与 SQL 预览', exact: true }).click()
  await expect(dialog.locator('.schema-plan')).toContainText('CREATE TABLE `app`.`clients`')
  await expect(dialog.locator('.schema-plan')).toContainText('REFERENCES `app`.`clients` (`id`)')
  await expect(dialog.locator('.schema-plan')).toContainText('ix_customer')
  await expect(dialog.getByRole('button', { name: '在查询编辑器中打开', exact: true })).toBeDisabled()
  page.once('dialog', prompt => prompt.dismiss())
  await dialog.getByRole('button', { name: '关闭', exact: true }).last().click()
  await expect(dialog).toBeVisible()
  expect(await page.evaluate(() => { const event = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented })).toBe(true)
  await dialog.getByRole('button', { name: '保存模型', exact: true }).click()
  const saved = (await calls(page, 'saveSchemaModel'))[0].model
  expect(saved.tables.find((table: any) => table.definition.name === 'orders').definition.foreignKeys[0].parent).toBe('clients')
  await dialog.getByRole('button', { name: '导入模型', exact: true }).click()
  await expect(dialog.getByLabel('模型名称', { exact: true })).toHaveValue('Imported model')
  await expect(dialog.locator('.schema-model-footer [role="status"]')).toHaveText('已导入模型，点击保存可加入本地模型列表。')
  expect((await calls(page)).filter(call => call.channel)).toEqual([])
})

test('B12 reviewed SQL opens as an unsaved query without executing database writes', async ({ page }) => {
  await installModelBridge(page)
  const dialog = await openModel(page)
  await reverse(dialog, ['customers', 'orders'])
  await selectTable(dialog, 'orders')
  await addTextField(dialog, 'audit_label')
  await dialog.getByRole('tab', { name: '结构变更与 SQL 预览', exact: true }).click()
  await expect(dialog.locator('.schema-plan')).toContainText('ADD COLUMN `audit_label` VARCHAR(255)')
  await expect(dialog.getByRole('button', { name: '在查询编辑器中打开', exact: true })).toBeEnabled()
  page.once('dialog', prompt => prompt.accept())
  await dialog.getByRole('button', { name: '在查询编辑器中打开', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('.object-tab')).toContainText('模型变更 SQL')
  await expect(page.locator('.monaco-editor').last()).toContainText('audit_label')
  expect((await calls(page)).filter(call => ['mysql.query', 'mysql.alterTable', 'mysql.createTable'].includes(call.action))).toEqual([])
})

for (const stale of [false, true]) {
  test(`B12 SQLite rebuild handoff ${stale ? 'rejects a changed native baseline' : 'retains staged edits and requires native write unlock'}`, async ({ page }) => {
    await installModelBridge(page, { kind: 'sqlite' })
    const dialog = await openModel(page)
    await reverse(dialog, ['notes'])
    await selectTable(dialog, 'notes')
    const editor = dialog.locator('.schema-model-editor')
    await editor.getByRole('button', { name: '修改字段 name', exact: true }).click()
    await editor.getByLabel('字段类型', { exact: true }).selectOption('NUMERIC')
    await editor.getByRole('button', { name: '加入模型', exact: true }).click()
    await dialog.getByRole('tab', { name: '结构变更与 SQL 预览', exact: true }).click()
    await expect(dialog.locator('.schema-plan')).toContainText('NUMERIC')
    await expect(dialog.getByRole('button', { name: '在查询编辑器中打开', exact: true })).toBeDisabled()
    await dialog.getByRole('tab', { name: '关系图', exact: true }).click()
    if (stale) await page.evaluate(() => { (window as any).__modelStale = true })
    page.once('dialog', prompt => prompt.accept())
    await editor.getByRole('button', { name: '打开数据库表设计器', exact: true }).click()
    const native = page.getByRole('dialog', { name: '设计表', exact: true })
    await expect(native).toBeVisible()
    expect(await calls(page, 'mysql.alterTable')).toHaveLength(0)
    if (stale) {
      await expect(native.getByRole('alert')).toContainText('数据库结构已变化')
      await expect(native.getByRole('button', { name: '保存结构', exact: true })).toBeDisabled()
      await expect(native.locator('.design-queue-item')).toHaveCount(0)
    } else {
      await expect(native.locator('.design-ddl')).toContainText('NUMERIC')
      await expect(native.locator('.design-queue-item')).toHaveCount(1)
      await expect(native.getByRole('button', { name: '保存结构', exact: true })).toBeDisabled()
      await native.getByRole('button', { name: '解锁此会话', exact: true }).click()
      await native.getByRole('button', { name: '保存结构', exact: true }).click()
      await expect.poll(async () => (await calls(page, 'mysql.alterTable')).length).toBe(1)
      const write = (await calls(page, 'mysql.alterTable'))[0]
      expect(write.confirmed).toBe(true)
      expect(write.changes).toMatchObject([{ kind: 'modify-column', name: 'name', column: { type: 'NUMERIC' } }])
    }
  })
}

test('B12 cancellation stops the isolated metadata read and retains the connected session', async ({ page }) => {
  await installModelBridge(page)
  const dialog = await openModel(page)
  await dialog.locator('.schema-catalog-list label').filter({ hasText: /^orders$/ }).getByRole('checkbox').check()
  await page.evaluate(() => { (window as any).__modelHang = true })
  await dialog.getByRole('button', { name: '读取所选表结构', exact: true }).click()
  await expect(dialog.getByRole('button', { name: '关闭', exact: true }).last()).toBeDisabled()
  await dialog.getByRole('button', { name: '取消读取', exact: true }).click()
  await expect(dialog.locator('.schema-model-footer [role="status"]')).toHaveText('模型读取已取消。')
  expect(await calls(page, 'cancelQuery')).toHaveLength(1)
  expect(await calls(page, 'disconnect')).toHaveLength(0)
  await expect(dialog.getByRole('button', { name: '读取所选表结构', exact: true })).toBeEnabled()
  await page.evaluate(() => { (window as any).__modelHang = false })
  await dialog.getByRole('button', { name: '读取所选表结构', exact: true }).click()
  await expect(dialog.locator('.schema-model-footer [role="status"]')).toContainText('已读取 1 个表')
})

test('B12 active transactions block reverse reads while local model workflows remain available', async ({ page }) => {
  await installModelBridge(page, { transaction: true })
  const dialog = await openModel(page)
  await expect(dialog.getByRole('alert')).toContainText('请先提交或回滚当前事务')
  await expect(dialog.getByRole('button', { name: '读取所选表结构', exact: true })).toBeDisabled()
  await expect(dialog.getByRole('button', { name: '新建模型', exact: true })).toBeEnabled()
  expect(await calls(page, 'schemaModel.catalog')).toHaveLength(0)
  expect(await calls(page, 'schemaModel.read')).toHaveLength(0)
})

test('B12 English file workflow scales a widely separated imported model before PNG decoding', async ({ page }) => {
  await installModelBridge(page, { offline: true, locale: 'en' })
  await page.goto('/')
  await page.getByRole('button', { name: 'Database models', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Database models', exact: true })
  await expect(dialog.getByRole('button', { name: 'Import model', exact: true })).toBeEnabled()
  await page.evaluate(() => {
    const imported = (window as any).__modelImport
    imported.tables[0].x = -1000000
    imported.tables[1].x = 1000000
    imported.name = 'Wide model <literal & text>'
  })
  await dialog.getByRole('button', { name: 'Import model', exact: true }).click()
  await expect(dialog.getByLabel('Model name', { exact: true })).toHaveValue('Wide model <literal & text>')
  await dialog.getByLabel('Model export format', { exact: true }).selectOption('png')
  await dialog.getByRole('button', { name: 'Export model', exact: true }).click()
  await expect(dialog.locator('.schema-model-footer [role="status"]')).toContainText('PNG exported at a reduced scale')
  const exported = (await calls(page, 'exportSchemaModel'))[0]
  const bytes = Buffer.from(exported.content, 'base64'), width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20)
  expect(width).toBeLessThanOrEqual(8192)
  expect(height).toBeLessThanOrEqual(8192)
  expect(width * height).toBeLessThanOrEqual(16000000)
  expect(exported.model.tables.map((table: any) => table.x)).toEqual([-1000000, 1000000])
  expect((await calls(page)).filter(call => call.channel)).toEqual([])
})
