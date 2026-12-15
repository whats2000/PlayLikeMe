import type { Page } from '@playwright/test'
import { expect, openPanel, test } from './helpers'

// plm2-level2: on a step change the inspector always shows the new step (its state, the deciding
// rule, the evidence); the group or node selected before keeps its ring on the canvas, and a
// click on it again brings back its detail.
interface Hook {
  level(): string
  enterPoint(sid: string): [number, number] | null
  nodeRect(key: string): { x: number; y: number; width: number; height: number } | null
  busy(): boolean
  selected(): string[]
}
type W = { __plm: { canvas: Hook } }
const cv = (p: Page) => ({
  level: () => p.evaluate(() => (window as unknown as W).__plm.canvas.level()),
  enterPoint: (sid: string) => p.evaluate((x) => (window as unknown as W).__plm.canvas.enterPoint(x), sid),
  nodeRect: (k: string) => p.evaluate((x) => (window as unknown as W).__plm.canvas.nodeRect(x), k),
  selected: () => p.evaluate(() => (window as unknown as W).__plm.canvas.selected()),
})
const settle = (p: Page) => p.waitForFunction(() => !(window as unknown as W).__plm.canvas.busy())
const slider = (p: Page) => p.locator('[data-region="timeline"] [role="slider"]')
const heading = (p: Page) => p.locator('.ih .ih-t')

test('a scrub on level 2 shows the step; the node keeps its ring and a click brings its detail back', async ({ page }) => {
  await openPanel(page, { width: 1200, theme: 'light', e2e: true })
  await expect(page.locator('.work.ready')).toBeVisible()
  await page.waitForFunction(() => !!(window as unknown as W).__plm?.canvas?.nodeRect('s:menu'))
  await settle(page)
  const [x, y] = (await cv(page).enterPoint('menu'))!
  await page.mouse.click(x, y)
  await expect.poll(() => cv(page).level()).toBe('state:menu')
  await settle(page)

  // a node selected: the inspector shows its detail
  const key = 'n:start:decide:0'
  const r = (await cv(page).nodeRect(key))!
  await page.mouse.click(r.x + r.width / 2, r.y + 8)
  await settle(page)
  const sel = await cv(page).selected()
  expect(sel).toHaveLength(1)
  const detail = await heading(page).textContent()
  expect(detail).not.toMatch(/^#\d+/)
  await expect(page.locator('.ih button.jm-pick')).toHaveCount(0)

  // a step change: the inspector shows that step, 這張其實是… with it; the ring stays
  await slider(page).focus()
  await page.keyboard.press('ArrowLeft')
  await settle(page)
  await expect(heading(page)).toHaveText(/^#\d+$/)
  await expect(page.locator('.ih button.jm-pick')).toBeVisible()
  expect(await cv(page).selected()).toEqual(sel)

  // a click on it again: its detail is back
  const r2 = (await cv(page).nodeRect(key))!
  await page.mouse.click(r2.x + r2.width / 2, r2.y + 8)
  await settle(page)
  await expect(heading(page)).toHaveText(detail!)
  expect(await cv(page).selected()).toEqual(sel)
})
