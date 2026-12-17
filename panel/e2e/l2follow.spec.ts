import type { Page } from '@playwright/test'
import { expect, openPanel, test } from './helpers'

// Level 2's view goes along with the run until the author moves it; then the step's words go on
// changing and the picture stays, until 繼續跟隨 (or the state is entered again).
interface Hook {
  level(): string
  enterPoint(sid: string): [number, number] | null
  nodeRect(key: string): { x: number; y: number; width: number; height: number } | null
  busy(): boolean
  view(): { s: number; tx: number; ty: number }
  groups(): { key: string; eid: string | null; folded: boolean }[]
}
type W = { __plm: { canvas: Hook } }
const settle = (p: Page) => p.waitForFunction(() => !(window as unknown as W).__plm.canvas.busy())
const view = (p: Page) =>
  p.evaluate(() => {
    const v = (window as unknown as W).__plm.canvas.view()
    return [v.s.toFixed(3), Math.round(v.tx), Math.round(v.ty)].join(' ')
  })
const crumbStep = (p: Page) => p.locator('[data-region="timeline"] [role="slider"]').getAttribute('aria-valuenow')
const follow = (p: Page) => p.getByTestId('l2-follow')

/** The toy run is in `list` once: four more steps there, a different rule deciding at each (the
 * any-time one at the third), so the view has somewhere to go. */
const DECIDES = ['pick_row_1', 'pick_row_2', 'close_popup', 'pick_row_0']
async function longerRun(page: Page): Promise<void> {
  await page.route('**/api/ui/run*', async (route) => {
    const res = await route.fetch()
    const d = await res.json()
    const steps = d.run?.steps
    const at = steps?.find((x: { state: string }) => x.state === 'list')
    if (at) {
      const fired = at.rules.find((x: { event_id: string }) => x.event_id === 'pick_row_1')
      DECIDES.forEach((id, i) => {
        const last = steps[steps.length - 1]
        // the rule named takes the record of the one that fired, and that one takes its
        const rules = at.rules.map((x: { event_id: string }) =>
          x.event_id === id ? { ...fired, event_id: id } : x.event_id === 'pick_row_1' ? { ...at.rules.find((y: { event_id: string }) => y.event_id === id), event_id: 'pick_row_1' } : x,
        )
        steps.push({ ...at, seq: last.seq + 1, t_ms: last.t_ms + 500, rules, fired: i === 0 ? at.fired : at.fired && typeof at.fired === 'string' ? id : at.fired })
      })
    }
    await route.fulfill({ response: res, json: d })
  })
}
const folds = (p: Page) => p.evaluate(() => (window as unknown as W).__plm.canvas.groups().map((g) => [g.key, g.folded]))

/** into `list`, standing on the first of its added steps */
async function enterList(page: Page): Promise<void> {
  await longerRun(page)
  await openPanel(page, { width: 1200, theme: 'light', e2e: true })
  await expect(page.locator('.work.ready')).toBeVisible()
  await page.waitForFunction(() => !!(window as unknown as W).__plm?.canvas?.nodeRect('s:list'))
  await settle(page)
  const [x, y] = (await page.evaluate(() => (window as unknown as W).__plm.canvas.enterPoint('list')))!
  await page.mouse.click(x, y)
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__plm.canvas.level())).toBe('state:list')
  await settle(page)
  await page.locator('[data-region="timeline"] [role="slider"]').focus()
  await page.keyboard.press('Home')
  await expect.poll(() => crumbStep(page)).not.toBe('7')
  await walk(page, 4)
}
/** the view after each of the next `n` steps */
async function walk(page: Page, n: number): Promise<string[]> {
  const out: string[] = []
  await page.locator('[data-region="timeline"] [role="slider"]').focus()
  for (let i = 0; i < n; i++) {
    const was = await crumbStep(page)
    await page.keyboard.press('ArrowRight')
    await expect.poll(() => crumbStep(page)).not.toBe(was)
    await page.waitForTimeout(150)
    await settle(page)
    out.push(await view(page))
  }
  return out
}
async function dragEmpty(page: Page): Promise<void> {
  const box = (await page.locator('canvas.gc-cv').boundingBox())!
  const x = box.x + 14
  const y = box.y + box.height - 60
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 60, y - 40, { steps: 4 })
  await page.mouse.up()
}

test('entered, the view goes along with the run; a click on a node keeps it going', async ({ page }) => {
  await enterList(page)
  expect(new Set(await walk(page, 3)).size).toBeGreaterThan(1)
  await expect(follow(page)).toHaveCount(0)
  const r = (await page.evaluate(() => {
    const c = (window as unknown as W).__plm.canvas
    return c.nodeRect('n:pick_row_1:frame:0') ?? c.nodeRect('n:pick_row_1:decide:0')
  }))!
  await page.mouse.click(r.x + r.width / 2, r.y + 8)
  await settle(page)
  await expect(follow(page)).toHaveCount(0)
})

test('a drag stops it: later steps leave the view; 繼續跟隨 goes back to the deciding group', async ({ page }) => {
  await enterList(page)
  await dragEmpty(page)
  await expect(follow(page)).toBeVisible()
  const here = await view(page)
  const laid = await folds(page)
  // (the second of these is where the any-time rule fires: followed, its group would open)
  expect(new Set(await walk(page, 2))).toEqual(new Set([here]))
  expect(await folds(page)).toEqual(laid)
  await follow(page).click()
  await page.waitForTimeout(400)
  await settle(page)
  expect(await folds(page)).not.toEqual(laid)
  expect(await view(page)).not.toBe(here)
  await expect(follow(page)).toHaveCount(0)
})

test('the wheel and the corner tools stop it too; entering the state again follows', async ({ page }) => {
  await enterList(page)
  const box = (await page.locator('canvas.gc-cv').boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.wheel(0, -120)
  await expect(follow(page)).toBeVisible()
  await follow(page).click()
  await expect(follow(page)).toHaveCount(0)
  await page.waitForTimeout(400)
  await settle(page)
  await page.locator('.cc-pct').click()
  await expect(follow(page)).toBeVisible()
  // under the corner tools, right edges in line
  await settle(page)
  const [a, b] = [(await page.locator('.cc').boundingBox())!, (await follow(page).boundingBox())!]
  expect(b.y).toBeGreaterThanOrEqual(a.y + a.height)
  expect(Math.abs(a.x + a.width - (b.x + b.width))).toBeLessThanOrEqual(1)
  expect(await follow(page).locator('svg').evaluate((e) => getComputedStyle(e).fill)).toBe('none')
  await page.locator('canvas.gc-cv').focus()
  await page.keyboard.press('Backspace')
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__plm.canvas.level())).toBe('states')
  await settle(page)
  const [x, y] = (await page.evaluate(() => (window as unknown as W).__plm.canvas.enterPoint('list')))!
  await page.mouse.click(x, y)
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__plm.canvas.level())).toBe('state:list')
  await settle(page)
  await expect(follow(page)).toHaveCount(0)
})
