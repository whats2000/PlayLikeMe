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
  groupTitle(key: string): { x: number; y: number; fullHeight: number } | null
  groups(): { key: string; eid: string | null; folded: boolean }[]
}
type W = { __plm: { canvas: Hook } }
const settle = (p: Page) => p.waitForFunction(() => !(window as unknown as W).__plm.canvas.busy())
const view = (p: Page) =>
  p.evaluate(() => {
    const v = (window as unknown as W).__plm.canvas.view()
    return [v.s.toFixed(3), Math.round(v.tx), Math.round(v.ty)].join(' ')
  })
const crumbStep = (p: Page) => p.locator('[data-region="timeline"] .tl-track').getAttribute('aria-valuenow')
const follow = (p: Page) => p.getByTestId('l2-follow')

/** The toy run is in `list` once: four more steps there, a different rule deciding at each (the
 * any-time one at the third), so the view has somewhere to go. */
const DECIDES = ['pick_row_1', 'pick_row_2', 'close_popup', 'pick_row_0']
async function longerRun(page: Page, decides: (string | null)[]): Promise<void> {
  await page.route('**/api/ui/run*', async (route) => {
    const res = await route.fetch()
    const d = await res.json()
    const steps = d.run?.steps
    const at = steps?.find((x: { state: string }) => x.state === 'list')
    if (at) {
      const from = steps.length
      // (the fixture cleared the list step's own frame)
      const frame = steps[from - 1].frame
      const fired = at.rules.find((x: { event_id: string }) => x.event_id === 'pick_row_1')
      decides.forEach((id) => {
        const last = steps[steps.length - 1]
        if (!id) {
          // a step where no rule was checked
          steps.push({ ...at, frame, seq: last.seq + 1, t_ms: last.t_ms + 500, rules: [], fired: [] })
          return
        }
        // the rule named takes the record of the one that fired, and that one takes its
        const rules = at.rules.map((x: { event_id: string }) =>
          x.event_id === id ? { ...fired, event_id: id } : x.event_id === 'pick_row_1' ? { ...at.rules.find((y: { event_id: string }) => y.event_id === id), event_id: 'pick_row_1' } : x,
        )
        steps.push({ ...at, frame, seq: last.seq + 1, t_ms: last.t_ms + 500, rules, fired: [id] })
      })
      // a kept frame: the previews open
      d.run.frame_ranges.push([from, steps.length - 1, true])
    }
    await route.fulfill({ response: res, json: d })
  })
}
const folds = (p: Page) => p.evaluate(() => (window as unknown as W).__plm.canvas.groups().map((g) => [g.key, g.folded]))

/** into `list`, standing on the first of its added steps */
async function enterList(page: Page, decides: (string | null)[] = DECIDES): Promise<void> {
  await longerRun(page, decides)
  await openPanel(page, { width: 1200, theme: 'light', e2e: true })
  await expect(page.locator('.work.ready')).toBeVisible()
  await page.waitForFunction(() => !!(window as unknown as W).__plm?.canvas?.nodeRect('s:list'))
  await settle(page)
  const [x, y] = (await page.evaluate(() => (window as unknown as W).__plm.canvas.enterPoint('list')))!
  await page.mouse.click(x, y)
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__plm.canvas.level())).toBe('state:list')
  await settle(page)
  await page.locator('[data-region="timeline"] .tl-track').focus()
  await page.keyboard.press('Home')
  await expect.poll(() => crumbStep(page)).not.toBe(String(3 + decides.length))
  await walk(page, 4)
}
/** the view after each of the next `n` steps */
async function walk(page: Page, n: number): Promise<string[]> {
  const out: string[] = []
  await page.locator('[data-region="timeline"] .tl-track').focus()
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

/** go one step on, and the top of `eid`'s group on screen at every frame of the next 700 ms */
async function stepWatching(page: Page, eid: string): Promise<{ t: number; y: number }[]> {
  await page.locator('[data-region="timeline"] .tl-track').focus()
  const seen = page.evaluate(async (id) => {
    const c = (window as unknown as W).__plm.canvas
    const key = c.groups().find((g) => g.eid === id)!.key
    const out: { t: number; y: number }[] = []
    const t0 = performance.now()
    while (performance.now() - t0 < 700) {
      await new Promise(requestAnimationFrame)
      out.push({ t: performance.now() - t0, y: Math.round(c.groupTitle(key)!.y) })
    }
    return out
  }, eid)
  await page.keyboard.press('ArrowRight')
  return seen
}

test('the group that decided last stays where it is on screen when it is no longer the one', async ({ page }) => {
  await enterList(page, ['pick_row_0', 'pick_row_2', null, 'pick_row_2'])
  // the view arrives in one move, and is still once it is over
  const seen = await stepWatching(page, 'pick_row_2')
  const arrive = seen.map((f) => f.y)
  expect(new Set(arrive).size).toBeGreaterThan(1)
  const from = seen.find((f) => f.y !== arrive[0])!.t
  const end = seen.filter((f) => f.t > from + 350).map((f) => f.y)
  expect(end.length).toBeGreaterThan(0)
  expect(Math.max(...end) - Math.min(...end)).toBeLessThanOrEqual(1)
  // all of it is below the breadcrumb, where a group goes to when nothing is moving any more
  const box = (await page.locator('canvas.gc-cv').boundingBox())!
  const g = await page.evaluate(() => {
    const c = (window as unknown as W).__plm.canvas
    return c.groupTitle(c.groups().find((x) => x.eid === 'pick_row_2')!.key)!
  })
  const want = box.y + 56 + Math.max(0, (box.height - 56 - 36 - g.fullHeight) / 2)
  expect(Math.abs(g.y - want)).toBeLessThanOrEqual(2)
  // no rule checked: every preview folds, and the group does not move
  const stay = (await stepWatching(page, 'pick_row_2')).map((f) => f.y)
  const after = await page.evaluate(() => {
    const c = (window as unknown as W).__plm.canvas
    return c.groupTitle(c.groups().find((x) => x.eid === 'pick_row_2')!.key)!
  })
  expect(after.fullHeight).toBeLessThan(g.fullHeight - 20)
  expect(Math.max(...stay) - Math.min(...stay)).toBeLessThanOrEqual(1)
  await expect(follow(page)).toHaveCount(0)
})

test('a group the author opens stays under the pointer, and the next step follows on', async ({ page }) => {
  await enterList(page, ['pick_row_0', null, 'pick_row_2'])
  const top = (key: string) => page.evaluate((k) => (window as unknown as W).__plm.canvas.groupTitle(k)!, key)
  const was = await top('l2:list:@any')
  const box = (await page.locator('canvas.gc-cv').boundingBox())!
  expect(was.y).toBeGreaterThan(box.y)
  await page.mouse.click(was.x + 8, was.y + 8)
  await settle(page)
  expect(Math.abs((await top('l2:list:@any')).y - was.y)).toBeLessThanOrEqual(1)
  await expect(follow(page)).toHaveCount(0)
  const stay = (await stepWatching(page, 'pick_row_0')).map((f) => f.y)
  expect(Math.max(...stay) - Math.min(...stay)).toBeLessThanOrEqual(1)
})

test('a drag while the view is on its way lets go at once', async ({ page }) => {
  await enterList(page, ['pick_row_0', 'pick_row_2', null, 'pick_row_1'])
  await page.locator('[data-region="timeline"] .tl-track').focus()
  await page.keyboard.press('ArrowRight')
  await dragEmpty(page)
  const here = await view(page)
  await settle(page)
  expect(await view(page)).toBe(here)
  await expect(follow(page)).toBeVisible()
  expect(new Set(await walk(page, 2))).toEqual(new Set([here]))
})
