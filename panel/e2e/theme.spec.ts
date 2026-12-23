import type { Page } from '@playwright/test'
import { expect, openPanel, test } from './helpers'

// The theme switch in the settings menu: System / Light / Dark.

interface Hook {
  level(): string
  enterPoint(sid: string): [number, number] | null
  nodeRect(key: string): object | null
  busy(): boolean
}
type W = { __plm: { canvas: Hook } }
const settle = (p: Page) => p.waitForFunction(() => !(window as unknown as W).__plm.canvas.busy())

const LIGHT_BG = [0xfa, 0xfa, 0xfb]
const DARK_BG = [0x16, 0x18, 0x1d]

async function open(page: Page, width = 1200, scheme: 'light' | 'dark' = 'light') {
  await openPanel(page, { width, theme: scheme, e2e: true })
  await expect(page.locator('.work.ready')).toBeVisible()
  // the scenario is read and drawn: beside other tests that takes seconds, and the minimap is blank until then
  await page.waitForFunction(() => !!(window as unknown as W).__plm?.canvas?.nodeRect('s:menu'), null, { timeout: 30_000 })
  await settle(page)
}

const gear = (p: Page) => p.locator('.tb button.tb-set')
const menu = (p: Page) => p.locator('.sm-menu')
const seg = (p: Page) => menu(p).getByRole('group', { name: 'Theme' })
const btn = (p: Page, name: string) => seg(p).getByRole('button', { name })
const isDark = (p: Page) => p.evaluate(() => document.documentElement.classList.contains('dark'))
const saved = (p: Page) => p.evaluate(() => localStorage.getItem('plm.theme'))

async function openMenu(page: Page) {
  if (!(await menu(page).count())) await gear(page).click()
  await expect(menu(page)).toBeVisible()
}

/** The commonest colour on a canvas, which on these canvases is the background. */
const commonest = (p: Page, selector: string) =>
  p.evaluate((sel) => {
    const c = document.querySelector<HTMLCanvasElement>(sel)!
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data
    const n = new Map<number, number>()
    for (let i = 0; i < d.length; i += 4) {
      const k = (d[i] << 16) | (d[i + 1] << 8) | d[i + 2]
      n.set(k, (n.get(k) ?? 0) + 1)
    }
    const [k] = [...n.entries()].sort((a, b) => b[1] - a[1])[0]
    return [k >> 16, (k >> 8) & 255, k & 255]
  }, selector)
const canvasBg = (p: Page) => commonest(p, 'canvas.gc-cv')
const miniBg = (p: Page) => commonest(p, 'canvas.gc-mini')

test('the menu has a Theme group above Language: three buttons, System chosen, a group with a name', async ({ page }) => {
  await open(page)
  await openMenu(page)
  await expect(menu(page).locator('.sm-head')).toHaveText(['Theme', 'Language'])
  await expect(seg(page).getByRole('button')).toHaveText(['System', 'Light', 'Dark'])
  await expect(btn(page, 'System')).toHaveAttribute('aria-pressed', 'true')
  await expect(btn(page, 'Light')).toHaveAttribute('aria-pressed', 'false')
  await expect(btn(page, 'Dark')).toHaveAttribute('aria-pressed', 'false')
  const t = (await seg(page).boundingBox())!
  const l = (await menu(page).getByRole('menuitemradio').first().boundingBox())!
  expect(t.y).toBeLessThan(l.y)
  // the menu opens on the current language, as before
  const list = menu(page).getByRole('menu')
  await expect(list).toHaveAttribute('aria-activedescendant', (await menu(page).getByRole('menuitemradio', { name: 'English' }).getAttribute('id'))!)
})

test('picking Dark repaints the canvas dark at once, the menu stays open; the choice survives a reload', async ({ page }) => {
  await open(page)
  expect(await isDark(page)).toBe(false)
  expect(await canvasBg(page)).toEqual(LIGHT_BG)
  await openMenu(page)
  await btn(page, 'Dark').click()
  await expect(btn(page, 'Dark')).toHaveAttribute('aria-pressed', 'true')
  await expect(btn(page, 'System')).toHaveAttribute('aria-pressed', 'false')
  expect(await isDark(page)).toBe(true)
  await expect.poll(() => canvasBg(page)).toEqual(DARK_BG)
  await expect(menu(page)).toBeVisible()
  await expect(gear(page)).toHaveAttribute('aria-expanded', 'true')
  expect(await saved(page)).toBe('"dark"')

  await page.reload()
  await expect(page.locator('.work.ready')).toBeVisible()
  expect(await isDark(page)).toBe(true)
  await expect.poll(() => canvasBg(page)).toEqual(DARK_BG)
  await openMenu(page)
  await expect(btn(page, 'Dark')).toHaveAttribute('aria-pressed', 'true')
})

test('Light holds against a dark system; System hands the choice back to it', async ({ page }) => {
  await open(page, 1200, 'dark')
  expect(await isDark(page)).toBe(true)
  await expect.poll(() => canvasBg(page)).toEqual(DARK_BG)
  await openMenu(page)
  await btn(page, 'Light').click()
  expect(await isDark(page)).toBe(false)
  await expect.poll(() => canvasBg(page)).toEqual(LIGHT_BG)
  // the system moving no longer matters
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.emulateMedia({ colorScheme: 'light' })
  await page.emulateMedia({ colorScheme: 'dark' })
  expect(await isDark(page)).toBe(false)
  // System, with the system light: light
  await page.emulateMedia({ colorScheme: 'light' })
  await btn(page, 'System').click()
  await expect(btn(page, 'System')).toHaveAttribute('aria-pressed', 'true')
  expect(await isDark(page)).toBe(false)
  await expect.poll(() => canvasBg(page)).toEqual(LIGHT_BG)
  expect(await saved(page)).toBe('""')
  // and it follows the system live again
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect.poll(() => isDark(page)).toBe(true)
  await expect.poll(() => canvasBg(page)).toEqual(DARK_BG)
})

test('Dark held against a light system survives a reload; System then follows the system', async ({ page }) => {
  await open(page, 1200, 'light')
  await openMenu(page)
  await btn(page, 'Dark').click()
  await page.reload()
  await expect(page.locator('.work.ready')).toBeVisible()
  expect(await isDark(page)).toBe(true)
  await openMenu(page)
  await btn(page, 'System').click()
  expect(await isDark(page)).toBe(false)
})

test('a dark reload is dark before the page body exists (no light flash)', async ({ page }) => {
  await open(page, 1200, 'light')
  await openMenu(page)
  await btn(page, 'Dark').click()
  await page.addInitScript(() => {
    const w = window as unknown as { __atBody?: boolean }
    new MutationObserver((_, o) => {
      if (!document.body) return
      w.__atBody = document.documentElement.classList.contains('dark')
      o.disconnect()
    }).observe(document, { childList: true, subtree: true })
  })
  await page.reload()
  await expect(page.locator('.work.ready')).toBeVisible()
  expect(await page.evaluate(() => (window as unknown as { __atBody?: boolean }).__atBody)).toBe(true)
})

test('a stored value that is not a theme reads as System', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('plm.theme', '"sepia"'))
  await open(page, 1200, 'dark')
  expect(await isDark(page)).toBe(true)
  await openMenu(page)
  await expect(btn(page, 'System')).toHaveAttribute('aria-pressed', 'true')
})

test('the minimap and both graph levels follow a switch', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('plm.canvas.minimap', 'true'))
  await open(page)
  await expect(page.locator('canvas.gc-mini')).toBeVisible()
  // (the minimap is only redrawn when a frame is: the switch itself asks for one)
  await openMenu(page)
  const both = async (want: number[]) => {
    await expect.poll(() => canvasBg(page)).toEqual(want)
    await expect.poll(() => miniBg(page)).toEqual(want)
  }
  await btn(page, 'Dark').click()
  await both(DARK_BG)
  await btn(page, 'Light').click()
  await both(LIGHT_BG)
  await page.keyboard.press('Escape')
  await expect(menu(page)).toHaveCount(0)
  // level 2
  const [x, y] = (await page.evaluate(() => (window as unknown as W).__plm.canvas.enterPoint('menu')))!
  await page.mouse.click(x, y)
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__plm.canvas.level())).toBe('state:menu')
  await settle(page)
  await openMenu(page)
  await btn(page, 'Dark').click()
  await both(DARK_BG)
  await btn(page, 'Light').click()
  await both(LIGHT_BG)
})

test('keyboard: the gear opens the menu, ← → on the theme row change the theme, Esc closes with it kept', async ({ page }) => {
  await open(page)
  await gear(page).focus()
  await page.keyboard.press('ArrowDown')
  const list = menu(page).getByRole('menu')
  await expect(list).toBeFocused()
  await page.keyboard.press('Home')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await expect(btn(page, 'Dark')).toHaveAttribute('aria-pressed', 'true')
  expect(await isDark(page)).toBe(true)
  await page.keyboard.press('ArrowLeft')
  await expect(btn(page, 'Light')).toHaveAttribute('aria-pressed', 'true')
  await expect(menu(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(menu(page)).toHaveCount(0)
  await expect(gear(page)).toBeFocused()
  expect(await saved(page)).toBe('"light"')
})

test('a click outside closes the menu and keeps the picked theme; a language pick still closes it', async ({ page }) => {
  await open(page)
  await openMenu(page)
  await btn(page, 'Dark').click()
  await page.locator('.scn-name').click()
  await expect(menu(page)).toHaveCount(0)
  expect(await isDark(page)).toBe(true)
  await openMenu(page)
  await menu(page).getByRole('menuitemradio', { name: 'English' }).click()
  await expect(menu(page)).toHaveCount(0)
  expect(await isDark(page)).toBe(true)
})

// The theme group is named in the panel's language alone ("name the settings gear and the theme
// group in the panel language alone"); only the language group keeps its English word.
test('every language names the group and its buttons, and 400 px fits', async ({ page }) => {
  await open(page, 400)
  for (const [name, head, names] of [
    ['日本語', 'テーマ', ['システム', 'ライト', 'ダーク']],
    ['繁體中文', '主題', ['系統', '淺色', '深色']],
    ['简体中文', '主题', ['系统', '浅色', '深色']],
    ['English', 'Theme', ['System', 'Light', 'Dark']],
  ] as const) {
    await openMenu(page)
    await menu(page).getByRole('menuitemradio', { name }).click()
    await expect(menu(page)).toHaveCount(0)
    await openMenu(page)
    await expect(menu(page).locator('.sm-head').first()).toHaveText(head)
    await expect(menu(page).getByRole('group', { name: head }).getByRole('button')).toHaveText(names as unknown as string[])
    const m = (await menu(page).boundingBox())!
    expect(m.x).toBeGreaterThanOrEqual(0)
    expect(m.x + m.width).toBeLessThanOrEqual(400)
    await page.keyboard.press('Escape')
    await expect(menu(page)).toHaveCount(0)
  }
})
