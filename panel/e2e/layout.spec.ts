import type { Page } from '@playwright/test'
import { expect, expectNoSidewaysScroll, openPanel, test } from './helpers'

const canvas = (p: Page) => p.locator('[data-region="canvas"]')
const inspector = (p: Page) => p.locator('[data-region="inspector"]')
const sash = (p: Page) => p.locator('.work [role="separator"]')
const box = async (p: Page, which: (p: Page) => ReturnType<Page['locator']>) => (await which(p).boundingBox())!

async function open(page: Page, width: number, theme: 'light' | 'dark' = 'light') {
  await openPanel(page, { width, theme })
  await expect(page.locator('.work.ready')).toBeVisible()
}

test('at 1200 px the inspector is right of the canvas; at 750 px it is below', async ({ page }) => {
  await open(page, 1200)
  let c = await box(page, canvas)
  let i = await box(page, inspector)
  expect(i.x).toBeGreaterThanOrEqual(c.x + c.width - 1)
  expect(Math.abs(i.y - c.y)).toBeLessThan(1)

  await page.setViewportSize({ width: 750, height: 800 })
  await expect(page.locator('.work')).toHaveAttribute('data-dock', 'bottom')
  await expect(async () => {
    c = await box(page, canvas)
    i = await box(page, inspector)
    expect(i.y).toBeGreaterThanOrEqual(c.y + c.height - 1)
    expect(Math.abs(i.width - c.width)).toBeLessThan(1)
  }).toPass()
  await expectNoSidewaysScroll(page)
})

test('dragging the sash by 80 px changes the size by 80, and it survives a reload', async ({ page }) => {
  await open(page, 1200)
  const w0 = (await box(page, inspector)).width
  const s = await box(page, sash)
  const x = s.x + s.width / 2
  const y = s.y + s.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x - 40, y, { steps: 4 })
  await page.mouse.move(x - 80, y, { steps: 4 })
  await page.mouse.up()
  const w1 = (await box(page, inspector)).width
  expect(Math.abs(w1 - w0 - 80)).toBeLessThanOrEqual(2)

  await page.reload()
  await expect(page.locator('.work.ready')).toBeVisible()
  expect(Math.abs((await box(page, inspector)).width - w1)).toBeLessThanOrEqual(1)

  // double-click restores the default, keyboard moves 10 / 50
  await sash(page).dblclick()
  await expect(async () => expect(Math.abs((await box(page, inspector)).width - w0)).toBeLessThanOrEqual(1)).toPass()
  await sash(page).focus()
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('Shift+ArrowLeft')
  await expect(async () => expect(Math.abs((await box(page, inspector)).width - (w0 + 60))).toBeLessThanOrEqual(1)).toPass()
})

test('the sash keeps the canvas and the inspector at their minimums', async ({ page }) => {
  await open(page, 1200)
  const s = await box(page, sash)
  const y = s.y + s.height / 2
  await page.mouse.move(s.x + s.width / 2, y)
  await page.mouse.down()
  await page.mouse.move(0, y, { steps: 6 })
  await page.mouse.up()
  expect((await box(page, canvas)).width).toBeGreaterThanOrEqual(199)
  const s2 = await box(page, sash)
  await page.mouse.move(s2.x + s2.width / 2, y)
  await page.mouse.down()
  await page.mouse.move(1199, y, { steps: 6 })
  await page.mouse.up()
  expect((await box(page, inspector)).width).toBeGreaterThanOrEqual(259)
})

test('Esc closes the inspector; the canvas takes the space; the button opens it again', async ({ page }) => {
  await open(page, 1200)
  await page.locator('.work').click({ position: { x: 20, y: 20 } })
  await page.keyboard.press('Escape')
  await expect(async () => expect((await box(page, inspector)).width).toBeLessThan(1)).toPass()
  expect((await box(page, canvas)).width).toBeGreaterThan(1190)
  await expect(page.locator('button.tb-insp')).toHaveAttribute('aria-pressed', 'false')
  await page.locator('button.tb-insp').click()
  await expect(async () => expect((await box(page, inspector)).width).toBeGreaterThan(300)).toPass()
})

test('opening slides the content in from the docked edge, not a fade', async ({ page }) => {
  await open(page, 1200)
  await page.locator('button.tb-insp').click()
  await expect(async () => expect((await box(page, inspector)).width).toBeLessThan(1)).toPass()
  await page.locator('button.tb-insp').click()
  // mid-slide: the panel is partly out and its content is fully opaque, as wide as the open panel
  await expect(async () => {
    const w = (await box(page, inspector)).width
    expect(w).toBeGreaterThan(1)
    expect(w).toBeLessThan(370)
  }).toPass({ intervals: [10] })
  const content = page.locator('[data-region="inspector"] .ii')
  expect(await content.evaluate((e) => getComputedStyle(e).opacity)).toBe('1')
  expect((await content.boundingBox())!.width).toBeGreaterThan(370)
})

test('dragging the header previews the dock and the choice is remembered', async ({ page }) => {
  await open(page, 1200)
  const h = page.locator('.ih-t')
  const hb = (await h.boundingBox())!
  await page.mouse.move(hb.x + 10, hb.y + hb.height / 2)
  await page.mouse.down()
  await page.mouse.move(150, 200, { steps: 8 })
  await expect(page.locator('.dock-drop.on')).toBeVisible()
  await expect(page.locator('.dock-ghost')).toBeVisible()
  // Esc cancels
  await page.keyboard.press('Escape')
  await expect(page.locator('.dock-drop')).toHaveCount(0)
  await page.mouse.up()
  await expect(page.locator('.work')).toHaveAttribute('data-dock', 'right')
  await expect(inspector(page)).toBeVisible()
  expect((await box(page, inspector)).width).toBeGreaterThan(300) // Esc went to the drag, not to closing

  await page.mouse.move(hb.x + 10, hb.y + hb.height / 2)
  await page.mouse.down()
  await page.mouse.move(150, 200, { steps: 8 })
  await page.mouse.up()
  await expect(page.locator('.work')).toHaveAttribute('data-dock', 'left')
  await expect(async () => {
    const c = await box(page, canvas)
    const i = await box(page, inspector)
    expect(i.x + i.width).toBeLessThanOrEqual(c.x + 1)
  }).toPass()

  await page.reload()
  await expect(page.locator('.work.ready')).toBeVisible()
  await expect(page.locator('.work')).toHaveAttribute('data-dock', 'left')
})

test('under 1000 px a side drop says too narrow and changes nothing', async ({ page }) => {
  await open(page, 750)
  const hb = (await page.locator('.ih-t').boundingBox())!
  await page.mouse.move(hb.x + 10, hb.y + hb.height / 2)
  await page.mouse.down()
  await page.mouse.move(100, 120, { steps: 8 })
  await expect(page.locator('.dock-drop.on')).toBeVisible()
  const label = await page.locator('.dock-drop span').textContent()
  await page.mouse.up()
  expect(label).not.toBe('')
  await page.setViewportSize({ width: 1200, height: 800 })
  await expect(page.locator('.work')).toHaveAttribute('data-dock', 'right')
})

test('motion follows --motion, and none under reduced motion', async ({ page }) => {
  await open(page, 1200)
  const dur = () => inspector(page).evaluate((e) => getComputedStyle(e).transitionDuration.split(', '))
  expect(await dur()).toContain('0.18s')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.reload()
  await expect(page.locator('.work.ready')).toBeVisible()
  for (const d of await dur()) expect(d).toBe('0s')
})

for (const width of [400, 600, 750, 1000, 1200])
  for (const theme of ['light', 'dark'] as const)
    test(`layout at ${width} ${theme} has no sideways scroll`, async ({ page }) => {
      await open(page, width, theme)
      await expect(inspector(page)).toBeVisible()
      await expectNoSidewaysScroll(page)
    })
