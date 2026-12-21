import type { Page } from '@playwright/test'
import { expect, expectNoSidewaysScroll, openPanel, test } from './helpers'

// The settings gear and its language menu (plm2-locale, option A).

interface Hook {
  view(): { s: number; tx: number; ty: number }
  level(): string
  groups(): { key: string; eid: string | null; title: string; folded: boolean }[]
  enterPoint(sid: string): [number, number] | null
  nodeRect(key: string): { x: number; y: number; width: number; height: number } | null
  busy(): boolean
  selected(): string[]
}
type W = { __plm: { canvas: Hook } }
const cv = (p: Page) => ({
  view: () => p.evaluate(() => (window as unknown as W).__plm.canvas.view()),
  level: () => p.evaluate(() => (window as unknown as W).__plm.canvas.level()),
  groups: () => p.evaluate(() => (window as unknown as W).__plm.canvas.groups()),
  enterPoint: (sid: string) => p.evaluate((s) => (window as unknown as W).__plm.canvas.enterPoint(s), sid),
  nodeRect: (k: string) => p.evaluate((key) => (window as unknown as W).__plm.canvas.nodeRect(key), k),
  selected: () => p.evaluate(() => (window as unknown as W).__plm.canvas.selected()),
})
const settle = (p: Page) => p.waitForFunction(() => !(window as unknown as W).__plm.canvas.busy())

async function open(page: Page, width = 1200, theme: 'light' | 'dark' = 'light') {
  await openPanel(page, { width, theme, e2e: true })
  await expect(page.locator('.work.ready')).toBeVisible()
  await page.waitForFunction(() => !!(window as unknown as W).__plm?.canvas?.nodeRect('s:menu'))
  await settle(page)
}

const gear = (p: Page) => p.locator('.tb button.tb-set')
const menu = (p: Page) => p.locator('.sm-menu')
const option = (p: Page, name: string) => menu(p).getByRole('menuitemradio', { name })
const lang = (p: Page) => p.evaluate(() => document.documentElement.lang)
const anyTitle = async (p: Page) => (await cv(p).groups()).find((g) => g.key === 'g:any')?.title

async function pick(page: Page, name: string) {
  await gear(page).click()
  await expect(menu(page)).toBeVisible()
  await option(page, name).click()
  await expect(menu(page)).toHaveCount(0)
}

test('the gear is the last thing in the title bar, right of the inspector toggle, 28 px, icon only', async ({ page }) => {
  await open(page)
  expect(await lang(page)).toBe('en')
  const g = (await gear(page).boundingBox())!
  const insp = (await page.locator('.tb button.tb-insp').boundingBox())!
  expect(g.x).toBeGreaterThanOrEqual(insp.x + insp.width)
  expect(Math.round(g.width)).toBe(28)
  expect(Math.round(g.height)).toBe(28)
  expect(await page.locator('.tb > *').last().evaluate((e) => e.classList.contains('tb-set'))).toBe(true)
  await expect(gear(page)).toHaveText('')
  await expect(gear(page)).toHaveAttribute('aria-label', 'Settings')
  await gear(page).hover()
  await expect(page.locator('#plm-vtip')).toHaveText('Settings')
})

test('the menu: header, each language in its own script, the current checked, focus on it; it grows from the gear', async ({ page }) => {
  await open(page)
  await gear(page).click()
  await expect(menu(page)).toBeVisible()
  await expect(gear(page)).toHaveAttribute('aria-expanded', 'true')
  await expect(menu(page).getByRole('menu')).toHaveAccessibleName('Settings')
  await expect(menu(page).locator('.sm-head')).toHaveText(['Theme', 'Language'])
  // the languages, then (after a line) Advanced…
  await expect(menu(page).locator('.sm-label')).toHaveText(['English', '繁體中文', '简体中文', '日本語', '한국어', 'Advanced…'])
  await expect(option(page, 'English')).toHaveAttribute('aria-checked', 'true')
  await expect(option(page, '日本語')).toHaveAttribute('aria-checked', 'false')
  await expect(option(page, '日本語')).toHaveAttribute('lang', 'ja')
  // focus is on the menu, on the current option
  const list = menu(page).getByRole('menu')
  await expect(list).toBeFocused()
  const cur = await option(page, 'English').getAttribute('id')
  await expect(list).toHaveAttribute('aria-activedescendant', cur!)
  // under the gear, flush with its right edge, growing from that corner
  const g = (await gear(page).boundingBox())!
  await settle(page)
  await expect(async () => {
    const m = (await menu(page).boundingBox())!
    expect(m.y).toBeGreaterThanOrEqual(g.y + g.height)
    expect(Math.abs(m.x + m.width - (g.x + g.width))).toBeLessThanOrEqual(1)
  }).toPass()
  expect(await menu(page).evaluate((e) => getComputedStyle(e).transformOrigin)).toMatch(/px 0px$/)
  // open, the gear looks pressed, also under the pointer (as the inspector toggle does when on)
  await gear(page).hover()
  const bg = (sel: string) => page.locator(sel).evaluate((e) => getComputedStyle(e).backgroundColor)
  // (polled: the button's background has its own short transition)
  const on = await bg('.tb button.tb-insp')
  await expect.poll(() => bg('.tb button.tb-set')).toBe(on)
  // the gear again closes it, no change; the shrink starts on the very next frames
  await page.evaluate(() => {
    const w = window as unknown as { __op: number[] }
    w.__op = []
    const loop = () => {
      const m = document.querySelector('.sm-menu')
      if (!m) return
      w.__op.push(+getComputedStyle(m).opacity)
      requestAnimationFrame(loop)
    }
    requestAnimationFrame(loop)
  })
  await gear(page).click()
  await expect(menu(page)).toHaveCount(0)
  await expect(gear(page)).toHaveAttribute('aria-expanded', 'false')
  expect(await lang(page)).toBe('en')
  // ease-out: within the first ~5 frames of the shrink the menu is already well on its way out
  const op = await page.evaluate(() => (window as unknown as { __op: number[] }).__op)
  const start = op.findIndex((o) => o < 1)
  expect(start).toBeGreaterThanOrEqual(0)
  expect(op[start + 4] ?? 0).toBeLessThan(0.75)
})

test('picking a language switches the whole panel at once, keeps selection, zoom and step, and survives a reload', async ({ page }) => {
  await open(page)
  // a selection, a zoom and an earlier step to keep
  const r = (await cv(page).nodeRect('s:menu'))!
  await page.mouse.click(r.x + 40, r.y + 12)
  await expect.poll(() => cv(page).selected()).toEqual(['state:menu'])
  await page.getByRole('button', { name: 'Zoom in' }).click()
  await settle(page)
  const slider = page.locator('.tl-track')
  await slider.focus()
  await page.keyboard.press('Home')
  const step = await slider.getAttribute('aria-valuenow')
  const view = await cv(page).view()
  const anyEn = await anyTitle(page)
  const tlEn = await page.locator('[data-region="timeline"]').getAttribute('aria-label')

  await pick(page, '日本語')
  await expect(gear(page)).toBeFocused()
  expect(await lang(page)).toBe('ja')
  await expect(gear(page)).toHaveAttribute('aria-label', '設定')
  await expect(page.locator('[data-region="timeline"]')).toHaveAttribute('aria-label', 'タイムライン')
  expect(tlEn).toBe('Timeline')
  // the canvas' own words follow
  await expect.poll(() => anyTitle(page)).toBe('いつでも')
  expect(anyEn).toBe('Any time')
  // the author's names do not
  await expect(page.locator('.ih-t')).toHaveText('menu')
  // nothing else moved
  expect(await cv(page).selected()).toEqual(['state:menu'])
  expect(await cv(page).view()).toEqual(view)
  await expect(slider).toHaveAttribute('aria-valuenow', step!)
  expect(await page.evaluate(() => localStorage.getItem('plm.locale'))).toBe('"ja"')

  await pick(page, '繁體中文')
  expect(await lang(page)).toBe('zh-TW')
  await expect(page.locator('[data-region="timeline"]')).toHaveAttribute('aria-label', '時間軸')
  await pick(page, '简体中文')
  expect(await lang(page)).toBe('zh-CN')
  await expect(page.locator('[data-region="timeline"]')).toHaveAttribute('aria-label', '时间轴')

  await page.reload()
  await expect(page.locator('.work.ready')).toBeVisible()
  expect(await lang(page)).toBe('zh-CN')
  await expect(page.locator('[data-region="timeline"]')).toHaveAttribute('aria-label', '时间轴')
  await gear(page).click()
  await expect(option(page, '简体中文')).toHaveAttribute('aria-checked', 'true')
})

test('keyboard: ↓ on the gear opens on the current option; ↑ ↓ Home End move; Enter picks; focus returns to the gear', async ({ page }) => {
  await open(page)
  await gear(page).focus()
  await page.keyboard.press('ArrowDown')
  const list = menu(page).getByRole('menu')
  await expect(list).toBeFocused()
  const id = async (name: string) => (await option(page, name).getAttribute('id'))!
  await expect(list).toHaveAttribute('aria-activedescendant', await id('English'))
  await page.keyboard.press('End')
  // Advanced… is last
  await expect(list).toHaveAttribute('aria-activedescendant', (await menu(page).locator('li[aria-haspopup="dialog"]').getAttribute('id'))!)
  await page.keyboard.press('ArrowUp')
  await expect(list).toHaveAttribute('aria-activedescendant', await id('한국어'))
  await page.keyboard.press('Home')
  // the theme row comes first, then the languages
  await expect(list).toHaveAttribute('aria-activedescendant', (await menu(page).getByRole('group').getAttribute('id'))!)
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowUp')
  await expect(list).toHaveAttribute('aria-activedescendant', await id('繁體中文'))
  await page.keyboard.press('Enter')
  await expect(menu(page)).toHaveCount(0)
  await expect(gear(page)).toBeFocused()
  expect(await lang(page)).toBe('zh-TW')
})

test('Esc closes the menu only (a popover layer): the language, the selection and the inspector stay', async ({ page }) => {
  await open(page)
  const r = (await cv(page).nodeRect('s:menu'))!
  await page.mouse.click(r.x + 40, r.y + 12)
  await expect.poll(() => cv(page).selected()).toEqual(['state:menu'])
  await expect(page.locator('.work')).not.toHaveClass(/closed/)
  await gear(page).click()
  await expect(menu(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(menu(page)).toHaveCount(0)
  await expect(gear(page)).toBeFocused()
  expect(await cv(page).selected()).toEqual(['state:menu'])
  await expect(page.locator('.work')).not.toHaveClass(/closed/)
  expect(await lang(page)).toBe('en')
  // a click outside closes it too, with no change
  await gear(page).click()
  await expect(menu(page)).toBeVisible()
  await page.locator('.scn-name').click()
  await expect(menu(page)).toHaveCount(0)
  expect(await lang(page)).toBe('en')
})

test('level 2: the canvas words follow the language too', async ({ page }) => {
  await open(page)
  const [x, y] = (await cv(page).enterPoint('menu'))!
  await page.mouse.click(x, y)
  await expect.poll(() => cv(page).level()).toBe('state:menu')
  await settle(page)
  const before = (await cv(page).groups()).find((g) => g.eid === 'start')!.title
  await pick(page, '日本語')
  await expect.poll(async () => (await cv(page).groups()).find((g) => g.eid === 'start')!.title).not.toBe(before)
  const after = (await cv(page).groups()).find((g) => g.eid === 'start')!.title
  // the event's own name stays as written
  expect(after).toMatch(/^2 · start · /)
  // the Any time section is worded again too
  expect((await cv(page).groups())[0].title).toMatch(/^いつでも · /)
  expect(await cv(page).level()).toBe('state:menu')
})

for (const [browser, want] of [
  ['ja-JP', 'ja'],
  ['ko-KR', 'ko'],
  ['zh-HK', 'zh-TW'],
  ['zh-SG', 'zh-CN'],
  ['fr-FR', 'en'],
] as const)
  test.describe(`nothing saved, browser ${browser}`, () => {
    test.use({ locale: browser })
    test(`starts in ${want}`, async ({ page }) => {
      await open(page)
      expect(await lang(page)).toBe(want)
    })
  })

for (const theme of ['light', 'dark'] as const)
  test(`400 px ${theme}: the gear fits, the bar does not wrap or overflow, in every language`, async ({ page }) => {
    await open(page, 400, theme)
    for (const name of ['English', '日本語', '繁體中文', '简体中文', '한국어']) {
      await pick(page, name)
      const tb = (await page.locator('.tb').boundingBox())!
      const g = (await gear(page).boundingBox())!
      expect(g.x + g.width).toBeLessThanOrEqual(400)
      expect(Math.round(tb.height)).toBe(40)
      expect(await page.locator('.tb').evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true)
      await expectNoSidewaysScroll(page)
    }
  })
