import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test'
import { installBridge } from './fixtures/workbench-bridge'

test.use({ viewport: { width: 1024, height: 768 } })

type Locale = 'zh-CN' | 'en'
const english: Record<string, string> = {
  '连接': 'Connect', '导入': 'Import', '流式导入向导': 'Streaming import wizard',
  '格式': 'Format', '选择数据文件': 'Choose data file', '数据传输': 'Data transfer',
  '数据库同步与迁移': 'Database synchronization and migration', '连接名称': 'Connection name',
  '数据库': 'Database', '传输模式': 'Transfer mode', '启用对象及字段映射': 'Enable object and field mapping',
  '目标对象': 'Target object', '加载字段': 'Load fields', '比较 / 生成计划': 'Compare / Generate plan',
  '确认执行': 'Confirm', '关闭': 'Close',
}
const textFor = (language: Locale, key: string) => language === 'en' ? english[key]! : key

const appearances = [
  { language: 'zh-CN', theme: 'classic-light' },
  { language: 'zh-CN', theme: 'dark' },
  { language: 'en', theme: 'light' },
] as const

async function start(page: Page, language: Locale, theme: string) {
  await installBridge(page)
  await page.addInitScript(({ language, theme }) => {
    localStorage.setItem('dbex.language', language)
    localStorage.setItem('dbex.preferences.v1', JSON.stringify({ language, theme, startup: 'empty', layout: { showToolbarLabels: true } }))
  }, { language, theme })
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('lang', language)
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
}

async function openFileMapping(page: Page, language: Locale) {
  const label = (key: string) => textFor(language, key)
  await page.locator('.connection-item').filter({ hasText: 'MySQL Local' }).getByTitle(label('连接'), { exact: true }).click()
  const tree = page.locator('.resource-list[data-active-session="true"]')
  await tree.locator('[data-object-kind="database"]').filter({ hasText: 'app' }).click()
  await tree.locator('[data-object-kind="table"]').filter({ hasText: 'users' }).click()
  await expect(page.locator('.workbench:visible .data-table tbody tr').first()).toContainText('Ada')
  await page.evaluate(() => {
    ;(window as any).dbex.pickDataFile = async (_id: string, format: string, delimiter: string) => ({
      token: crypto.randomUUID(), name: 'customer-import.csv', size: 512, format, delimiter,
      fields: ['id', 'name'], sample: [{ id: '11', name: 'Ada Lovelace' }, { id: '12', name: '林晓' }, { id: '13', name: 'Grace Hopper' }],
    })
  })
  await page.locator('.workbench:visible').getByRole('button', { name: label('导入'), exact: true }).click()
  await page.getByRole('menu', { name: label('导入'), exact: true }).getByRole('menuitem', { name: label('流式导入向导'), exact: true }).click()
  const dialog = page.getByRole('dialog', { name: label('流式导入向导'), exact: true })
  await dialog.getByLabel(label('格式'), { exact: true }).selectOption('csv')
  await dialog.getByRole('button', { name: label('选择数据文件'), exact: true }).click()
  await expect(dialog.locator('.file-sample')).toContainText('Ada Lovelace')
  await expect(dialog.locator('.file-mapping tbody tr')).toHaveCount(2)
  return dialog
}

async function openMigrationPlan(page: Page, language: Locale) {
  const label = (key: string) => textFor(language, key)
  await page.getByRole('button', { name: label('数据传输'), exact: true }).click()
  const dialog = page.getByRole('dialog', { name: label('数据库同步与迁移'), exact: true })
  const source = dialog.locator('.migration-endpoint').first(), target = dialog.locator('.migration-endpoint').last()
  await source.getByLabel(label('连接名称'), { exact: true }).selectOption('sql')
  await source.getByLabel(label('数据库'), { exact: true }).selectOption('app')
  await dialog.getByLabel(label('传输模式'), { exact: true }).selectOption('data')
  await target.getByLabel(label('连接名称'), { exact: true }).selectOption('sql2')
  await target.getByLabel(label('数据库'), { exact: true }).selectOption('other')
  await dialog.locator('.migration-object-list label').filter({ hasText: 'users' }).getByRole('checkbox').check()
  await dialog.getByLabel(label('启用对象及字段映射'), { exact: true }).check()
  await expect(dialog.getByLabel(label('目标对象'), { exact: true })).toHaveValue('users')
  await dialog.getByRole('button', { name: label('加载字段'), exact: true }).click()
  await expect(dialog.locator('.migration-map-table tbody tr')).toHaveCount(2)
  await dialog.getByRole('button', { name: label('比较 / 生成计划'), exact: true }).click()
  await expect(dialog.locator('.migration-plan-list tbody tr')).toHaveCount(1)
  // Mapped transfers require an explicit selection of the reviewed step.
  await dialog.locator('.migration-plan-list tbody tr').filter({ hasText: 'users' }).getByRole('checkbox').check()
  await expect(dialog.locator('.migration-plan-status')).toContainText(language === 'en'
    ? '1 of 1 executable steps selected'
    : '已选择 1 / 1 个可执行步骤')
  await expect(dialog.locator('.dialog-footer').getByRole('button', { name: label('确认执行'), exact: true })).toBeEnabled()
  return dialog
}

async function checkCompactLayout(page: Page, dialog: Locator, body: Locator) {
  const viewport = page.viewportSize()!
  const panel = await dialog.boundingBox(), footer = dialog.locator('.dialog-footer')
  await expect(footer).toBeInViewport({ ratio: 1 })
  expect(panel).not.toBeNull()
  expect(panel!.x).toBeGreaterThanOrEqual(0)
  expect(panel!.y).toBeGreaterThanOrEqual(0)
  expect(panel!.x + panel!.width).toBeLessThanOrEqual(viewport.width + 1)
  expect(panel!.y + panel!.height).toBeLessThanOrEqual(viewport.height + 1)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)

  const before = await footer.boundingBox(), content = await body.boundingBox()
  expect(content).not.toBeNull()
  expect(content!.height).toBeGreaterThan(100)
  expect(content!.y + content!.height).toBeLessThanOrEqual(before!.y + 1)

  // Scrolling long mapping/preview content must not move the footer away or
  // cover it. Restore the reviewed content position before taking the image.
  const scrollTop = await body.evaluate(el => {
    const previous = el.scrollTop
    el.scrollTop = el.scrollHeight
    return previous
  })
  const after = await footer.boundingBox()
  expect(Math.abs(after!.y - before!.y)).toBeLessThanOrEqual(1)
  for (const button of await footer.locator('button:visible').all()) {
    await expect(button).toBeInViewport({ ratio: 1 })
    expect(await button.evaluate(el => {
      const rect = el.getBoundingClientRect()
      const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
      return hit === el || !!hit && el.contains(hit)
    })).toBe(true)
  }
  await body.evaluate((el, value) => { el.scrollTop = value }, scrollTop)
}

async function alignContent(body: Locator, target: Locator) {
  const top = await target.evaluate(el => el.getBoundingClientRect().top)
  await body.evaluate((el, targetTop) => { el.scrollTop += targetTop - el.getBoundingClientRect().top - 6 }, top)
}

async function capture(page: Page, testInfo: TestInfo, name: string) {
  const path = testInfo.outputPath(name + '.png')
  await page.screenshot({ path, animations: 'disabled' })
  await testInfo.attach(name, { path, contentType: 'image/png' })
}

for (const appearance of appearances) {
  test(`compact file and migration dialogs: ${appearance.language} ${appearance.theme}`, async ({ page }, testInfo) => {
    await start(page, appearance.language, appearance.theme)
    const label = (key: string) => textFor(appearance.language, key)
    const file = await openFileMapping(page, appearance.language)
    const fileBody = file.locator('.file-wizard-body')
    await alignContent(fileBody, file.locator('.file-sample'))
    await checkCompactLayout(page, file, fileBody)
    await expect(file.locator('.file-sample')).toBeInViewport({ ratio: 0.7 })
    await expect(file.locator('.file-mapping')).toBeInViewport({ ratio: 0.3 })
    await capture(page, testInfo, 'file-wizard')
    await file.locator('.dialog-footer').getByRole('button', { name: label('关闭'), exact: true }).click()
    await expect(file).toHaveCount(0)

    const migration = await openMigrationPlan(page, appearance.language)
    const migrationBody = migration.locator('.migration-body:visible')
    await migrationBody.evaluate(el => { el.scrollTop = el.scrollHeight })
    await checkCompactLayout(page, migration, migrationBody)
    await expect(migration.locator('.migration-plan-status')).toBeInViewport({ ratio: 1 })
    await capture(page, testInfo, 'migration-plan')
    expect(await page.evaluate(() => (window as any).__dbexCalls.some((call: any) => call.action === 'startFileTransfer' || call.action === 'runMigration'))).toBe(false)
  })
}
