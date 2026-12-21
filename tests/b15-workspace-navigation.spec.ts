import { expect, test, type Locator, type Page } from '@playwright/test'
import { installBridge } from './fixtures/workbench-bridge'

test.use({ locale: 'zh-CN' })
test.beforeEach(async ({ page }) => {
  await installBridge(page)
  await page.goto('/')
})

async function connect(page: Page, name: string) {
  await page.locator('.connection-item').filter({ hasText: name }).getByRole('button', { name: '连接', exact: true }).click()
  await expect(page.locator('.session-tab.active')).toContainText(name)
  await expect(page.locator('.tab-trailing')).toHaveCount(0)
}

async function horizontallyVisible(tab: Locator, bar: Locator) {
  const [item, viewport] = await Promise.all([tab.boundingBox(), bar.boundingBox()])
  return !!item && !!viewport && item.x >= viewport.x - 1 && item.x + item.width <= viewport.x + viewport.width + 1
}

test('B15 database context menu restores its keyboard origin on Escape without stealing outside focus', async ({ page }) => {
  await connect(page, 'MySQL Local')
  const database = page.locator('.resource-list[data-active-session="true"] [data-object-kind="database"]').first()
  const menu = page.locator('.database-context-menu')
  await database.focus()
  await database.press('Shift+F10')
  await expect(menu).toBeVisible()
  await expect(menu.locator('button:not(:disabled)').first()).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(database).toBeFocused()

  await database.press('Shift+F10')
  const search = page.getByRole('textbox', { name: '筛选连接', exact: true })
  await search.click()
  await expect(menu).toHaveCount(0)
  await expect(search).toBeFocused()
})

test('B15 connection context menus isolate workspace shortcuts until dismissed', async ({ page }) => {
  await connect(page, 'MySQL Local')
  const tabs = page.locator('.object-tabbar:visible')
  await page.keyboard.press('Control+Shift+Q')
  await expect(tabs.locator('.object-tab')).toHaveCount(1)
  const connection = page.locator('.connection-item[data-connection-id="sql"]')
  await connection.getByRole('button', { name: '连接菜单', exact: true }).click()
  const menu = page.locator('.connection-main-menu')
  await expect(menu).toBeVisible()
  await page.keyboard.press('Control+Shift+Q')
  await expect(menu).toBeVisible()
  await expect(tabs.locator('.object-tab')).toHaveCount(1)
  await page.keyboard.press('Control+Shift+D')
  await expect(page.locator('.connection-sidebar')).toBeVisible()
  await expect(menu).toBeVisible()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+Shift+Q')
  await expect(tabs.locator('.object-tab')).toHaveCount(2)
})

test('B15 new and keyboard-activated object tabs remain visible without moving focus', async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 760 })
  await connect(page, 'MySQL Local')
  const bar = page.locator('.object-tabbar:visible')
  for (let index = 0; index < 7; index++) {
    await page.keyboard.press('Control+Shift+Q')
    await expect(bar.locator('.object-tab')).toHaveCount(index + 1)
  }
  await expect.poll(() => bar.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true)
  await expect.poll(() => horizontallyVisible(bar.locator('.object-tab.active'), bar)).toBe(true)
  const focus = page.getByRole('button', { name: '切换连接侧栏', exact: true })
  await focus.focus()
  await page.keyboard.press('Control+PageDown')
  await expect(bar.locator('.object-tab').first()).toHaveClass(/active/)
  await expect.poll(() => horizontallyVisible(bar.locator('.object-tab.active'), bar)).toBe(true)
  await expect(focus).toBeFocused()
  await page.keyboard.press('Control+PageUp')
  await expect(bar.locator('.object-tab').last()).toHaveClass(/active/)
  await expect.poll(() => horizontallyVisible(bar.locator('.object-tab.active'), bar)).toBe(true)
  await expect(focus).toBeFocused()

  // Manual scrolling must stay under user control until the active tab changes.
  await bar.evaluate(el => { el.scrollLeft = 0 })
  await page.getByRole('textbox', { name: '筛选连接', exact: true }).fill('MySQL')
  expect(await bar.evaluate(el => el.scrollLeft)).toBe(0)
})

test('B15 connection shortcuts reveal the active connection tab without stealing focus', async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 760 })
  for (const name of ['MySQL Local', 'Mongo Local', 'Redis Local', 'MySQL Other', 'ClickHouse Local', 'MariaDB Local']) await connect(page, name)
  const bar = page.locator('.tabbar')
  await expect.poll(() => bar.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true)
  await expect.poll(() => horizontallyVisible(bar.locator('.session-tab.active'), bar)).toBe(true)
  const focus = page.getByRole('button', { name: '切换连接侧栏', exact: true })
  await focus.focus()
  await page.keyboard.press('Control+Shift+BracketRight')
  await expect(bar.locator('.session-tab.active')).toContainText('MySQL Local')
  await expect.poll(() => horizontallyVisible(bar.locator('.session-tab.active'), bar)).toBe(true)
  await expect(focus).toBeFocused()
  await page.keyboard.press('Control+Shift+BracketLeft')
  await expect(bar.locator('.session-tab.active')).toContainText('MariaDB Local')
  await expect.poll(() => horizontallyVisible(bar.locator('.session-tab.active'), bar)).toBe(true)
  await expect(focus).toBeFocused()
})
