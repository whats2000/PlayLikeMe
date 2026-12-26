// A run much longer than what is shown: the overview over the timeline, jumps, and the log's whole run.
// The daemon's answers are made up (a run of 10 hours takes too long to build); tests/test_ui_stretch.py
// checks the real ones.
import type { Page } from '@playwright/test'
import { around, ERR, glance, longRun, N, part, step, WARN } from '../src/testing/longRun'
import { expect, openPanel, test } from './helpers'
import { AHEAD, ahead } from './glide'

const track = (page: Page) => page.locator('.tl-track')
const strip = (page: Page) => page.getByTestId('overview')
const at = async (page: Page) => Number(((await track(page).getAttribute('aria-valuetext')) ?? '').match(/^#(\d+)/)?.[1] ?? -1)

async function long(page: Page, width = 1200, theme: 'light' | 'dark' = 'light', total = N): Promise<void> {
  await page.route('**/api/ui/run?*', (r) => r.fulfill({ json: longRun(Number(new URL(r.request().url()).searchParams.get('range_ms')), total) }))
  await page.route('**/api/ui/steps?*', (r) => {
    const q = new URL(r.request().url()).searchParams
    const n = (k: string) => Number(q.get(k))
    return r.fulfill({ json: q.has('seq') ? around(n('seq'), n('range_ms'), total) : part(n('from'), n('to'), total) })
  })
  await page.route('**/api/ui/overview?*', (r) => r.fulfill({ json: glance(Number(new URL(r.request().url()).searchParams.get('bucket_ms')), total) }))
  await page.route('**/api/ui/notable?*', (r) => r.fulfill({ json: { steps: [step(WARN), step(ERR)], next: null } }))
  await page.route('**/api/runs/toy-0001/steps/*', (r) => r.fulfill({ json: { rules: [] } }))
  // (on the context: the page's own routes are dropped as a test ends, and these frames are made up)
  await page.context().route('**/frames/**', (r) => r.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"/>' }))
  await openPanel(page, { width, theme, scenario: 'toy', run: 'toy-0001' })
  await expect(strip(page)).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('.ov-bar').first()).toBeAttached()
  // the row has grown to its two lines
  await expect.poll(async () => (await page.locator('.tl').boundingBox())!.height).toBe(46)
}
const x = async (page: Page, f: number) => { const b = (await strip(page).boundingBox())!; return [b.x + b.width * f, b.y + b.height / 2] as const }

test('a press on the strip goes to that time; an arrow then moves one step; ⏭ is live again', async ({ page }) => {
  await long(page)
  expect(await at(page)).toBe(N - 1)
  await page.mouse.click(...(await x(page, 0.25)))
  await expect.poll(() => at(page)).toBeLessThan(N * 0.26)
  const s = await at(page)
  expect(s).toBeGreaterThan(N * 0.24)
  await page.keyboard.press('ArrowRight')
  await expect.poll(() => at(page)).toBe(s + 1)
  await expect(page.locator('.tl-live')).not.toHaveAttribute('aria-disabled')
  await page.locator('.tl-live').click()
  await expect.poll(() => at(page)).toBe(N - 1)
  await expect(page.locator('.tl-live')).toHaveAttribute('aria-disabled', 'true')
})

test('a press beside a mark goes to its step; ⏮ to the start of the run', async ({ page }) => {
  await long(page)
  const m = (await page.locator('.ov-mark[data-bad]').boundingBox())!
  await page.mouse.click(m.x + 4, m.y + 8)
  await expect.poll(() => at(page)).toBe(ERR)
  await page.locator('.tl-first').click()
  await expect.poll(() => at(page)).toBe(0)
  await expect(page.locator('.tl-first')).toHaveAttribute('aria-disabled', 'true')
})

/** how tall the bands are drawn, of their own 24 px */
const open = (page: Page) => page.locator('.tl-svg').evaluate((e) => e.getBoundingClientRect().height / 24)

test('a drag on an empty part draws the box; the timeline folds to a thread when it is let go, and opens on it', async ({ page }) => {
  await long(page)
  const [a, y] = await x(page, 0.2)
  const [b] = await x(page, 0.3)
  const was = await at(page)
  await page.mouse.move(a, y)
  await page.mouse.down()
  for (let k = 1; k <= 10; k++) await page.mouse.move(a + ((b - a) * k) / 10, y)
  const box = (await page.locator('.ov-box').boundingBox())!
  expect([Math.abs(box.x - a) < 3, Math.abs(box.x + box.width - b) < 3]).toEqual([true, true])
  // nothing is read while it is drawn
  expect([await at(page), await open(page)]).toEqual([was, 1])
  await page.evaluate(() => {
    const w = window as unknown as { seen: number[] }
    w.seen = []
    const tick = () => { w.seen.push(document.querySelector('.tl-svg')!.getBoundingClientRect().height / 24); if (w.seen.length < 60) requestAnimationFrame(tick) }
    requestAnimationFrame(tick)
  })
  await page.mouse.up()
  await expect.poll(() => at(page)).toBeLessThan(N * 0.3)
  expect(await at(page)).toBeGreaterThan(N * 0.2)
  await page.waitForFunction(() => (window as unknown as { seen: number[] }).seen.length >= 60)
  const seen = await page.evaluate(() => (window as unknown as { seen: number[] }).seen)
  expect(Math.min(...seen)).toBeLessThan(0.3)
  expect(seen.at(-1)).toBeCloseTo(1, 2)
  // an hour of it is on the timeline, and the box is where it was let go
  expect(Number(await track(page).getAttribute('aria-valuemax'))).toBeGreaterThan(N * 0.095)
  const after = (await page.locator('.ov-box').boundingBox())!
  expect([Math.abs(after.x - box.x) < 2, Math.abs(after.width - box.width) < 2]).toEqual([true, true])
  // a double press: the length picked in the log again
  await page.mouse.dblclick(...(await x(page, 0.6)))
  await expect.poll(async () => Number(await track(page).getAttribute('aria-valuemax'))).toBeLessThan(920)
})

test('the pointer is a hand on the box, closed while it is dragged, a finger on a mark, and a cross elsewhere', async ({ page }) => {
  await long(page)
  const cursor = () => strip(page).evaluate((e) => getComputedStyle(e).cursor)
  const [px, y] = await x(page, 0.5)
  await page.mouse.move(px, y)
  expect(await cursor()).toBe('crosshair')
  // a press brings the box under it
  await page.mouse.click(px, y)
  await expect.poll(cursor).toBe('grab')
  await page.mouse.down()
  await page.mouse.move(px + 30, y)
  await expect.poll(cursor).toBe('grabbing')
  await page.mouse.up()
  await expect.poll(cursor).toBe('grab')
  await page.mouse.move(px + 200, y)
  await expect.poll(cursor).toBe('crosshair')
  const m = (await page.locator('.ov-mark[data-bad]').boundingBox())!
  await page.mouse.move(m.x + 1, y)
  await expect.poll(cursor).toBe('pointer')
  // also with the box under it, until that is taken along
  await page.mouse.click(m.x + 1, y)
  await expect.poll(() => at(page)).toBe(ERR)
  expect(await cursor()).toBe('pointer')
  await page.mouse.down()
  await page.mouse.move(m.x + 30, y)
  await expect.poll(cursor).toBe('grabbing')
  await page.mouse.up()
  await expect.poll(() => at(page)).toBeGreaterThan(ERR)
})

test('a run of ten minutes has the strip too, with no box round all of it; a part of it can be drawn, and a double press is all of it again', async ({ page }) => {
  await long(page, 1200, 'light', 600)
  const count = async () => Number(await track(page).getAttribute('aria-valuemax')) + 1
  const box = async () => (await page.locator('.ov-box').boundingBox())!
  const all = (await strip(page).boundingBox())!
  expect(await count()).toBe(600)
  const seen = () => page.locator('.ov-box').evaluate((e) => Number(getComputedStyle(e).opacity))
  expect(await seen()).toBe(0)
  // fine bars, though the daemon has one a minute at most
  expect(await page.locator('.ov-bar').count()).toBeGreaterThan(30)
  // a press goes there on the timeline
  await page.mouse.click(...(await x(page, 0.25)))
  await expect.poll(() => at(page)).toBeLessThan(160)
  expect(await count()).toBe(600)
  const [a, y] = await x(page, 0.4)
  await page.mouse.move(a, y)
  await page.mouse.down()
  for (let k = 1; k <= 10; k++) await page.mouse.move(a + (all.width * 0.2 * k) / 10, y)
  expect(await seen()).toBe(1)
  await page.mouse.up()
  await expect.poll(count).toBeLessThan(135)
  expect(await seen()).toBe(1)
  expect((await box()).width).toBeCloseTo(all.width * 0.2, -1)
  await page.mouse.dblclick(...(await x(page, 0.5)))
  await expect.poll(count).toBe(600)
  await expect.poll(seen).toBe(0)
  expect(Math.abs((await at(page)) - 300)).toBeLessThan(5)
})

test('the mark under the pointer is drawn in full and larger, on either line; the others stay as they are', async ({ page }) => {
  await long(page)
  const look = (q: string) => page.locator(q).evaluate((e) => [Number(getComputedStyle(e).opacity), e.getBoundingClientRect().width])
  const [bad, warn] = ['.ov-mark[data-bad]', '.ov-mark:not([data-bad])']
  const rest = [await look(bad), await look(warn)]
  expect(rest.map((r) => r[0])).toEqual([0.65, 0.65])
  const m = (await page.locator(bad).boundingBox())!
  await page.mouse.move(m.x + 1, m.y + 6)
  await expect.poll(async () => (await look(bad))[1]).toBeCloseTo(rest[0][1] * 2, 1)
  await expect.poll(async () => [(await look(bad))[0], (await look(warn))[0]]).toEqual([1, 0.65])
  await page.mouse.move(m.x + 100, m.y + 6)
  await expect.poll(async () => [await look(bad), await look(warn)]).toEqual(rest)
  // the timeline
  const w = (await page.locator(warn).boundingBox())!
  await page.mouse.click(w.x + w.width / 2, m.y + 6)
  await expect.poll(() => at(page)).toBe(WARN)
  const t = (await page.locator('.tl-warn').first().boundingBox())!
  await expect(page.locator('.tl-hot')).toHaveCount(0)
  await page.mouse.move(t.x + 2, t.y + 8)
  await expect(page.locator('.tl-hot')).toBeVisible()
  await page.mouse.move(t.x + 60, t.y + 8)
  await expect(page.locator('.tl-hot')).toHaveCount(0)
})

test('dragging the box takes it along as it is, and at the far right is live', async ({ page }) => {
  await long(page)
  const [x0, y] = await x(page, 0.99)
  await page.mouse.move(x0, y)
  await page.mouse.down()
  const [x1] = await x(page, 0.5)
  for (let k = 1; k <= 12; k++) await page.mouse.move(x0 + ((x1 - x0) * k) / 12, y)
  const b = (await page.locator('.ov-box').boundingBox())!
  expect(Math.abs(b.x + b.width / 2 - x1)).toBeLessThan(12)
  await page.mouse.up()
  await expect.poll(() => at(page)).toBeLessThan(N * 0.52)
  expect((await page.locator('.ov-box').boundingBox())!.width).toBeCloseTo(b.width, 0)
  await page.mouse.move(x1, y)
  await page.mouse.down()
  for (let k = 1; k <= 12; k++) await page.mouse.move(x1 + ((x0 + 20 - x1) * k) / 12, y)
  await page.mouse.up()
  await expect.poll(() => at(page)).toBe(N - 1)
})

for (const [name, q] of [['track', '.tl-track'], ['strip', '.ov'], ['sash', '.work [role="separator"]'], ['canvas', '.gc-cv']] as const)
  test(`dragging the ${name} works with the page's text selected: the browser drags nothing of its own`, async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('plm.layout', JSON.stringify({ inspectorOpen: true, preferredDock: 'right', sizes: { inspectorSide: 380, inspectorBottom: 290, frame: 240, log: 156 } })))
    await long(page)
    await page.evaluate(() => {
      const w = window as unknown as { own: string[] }
      w.own = []
      for (const k of ['dragstart', 'pointercancel']) addEventListener(k, (e) => { if (!e.defaultPrevented) w.own.push(k) })
      getSelection()!.selectAllChildren(document.body)
    })
    const b = (await page.locator(q).first().boundingBox())!
    const [x0, y] = [b.x + b.width * 0.8, b.y + b.height * (name === 'canvas' ? 0.9 : 0.5)]
    await page.mouse.move(x0, y)
    await page.mouse.down()
    const seen = new Set<number>()
    for (let k = 1; k <= 12; k++) {
      await page.mouse.move(x0 - k * 40, y)
      await page.waitForTimeout(30)
      seen.add(name === 'sash' || name === 'strip' ? (await page.locator(name === 'strip' ? '.ov-box' : q).first().boundingBox())!.width + (await page.locator(q).first().boundingBox())!.x : await at(page))
    }
    await page.mouse.up()
    expect(await page.evaluate(() => (window as unknown as { own: string[] }).own)).toEqual([])
    if (name !== 'canvas') expect(seen.size).toBeGreaterThan(name === 'track' ? 8 : 2)
  })

test('the box glides to a press, and the row does not jump', async ({ page }) => {
  await long(page)
  const [px, py] = await x(page, 0.3)
  await page.evaluate(() => {
    const w = window as unknown as { seen: [number, number, number][] }
    w.seen = []
    const box = document.querySelector('.ov-box')!
    const row = document.querySelector('.tl')!
    const tick = (t: number) => {
      w.seen.push([box.getBoundingClientRect().x, row.getBoundingClientRect().height, t])
      if (w.seen.length < 40) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
  await page.mouse.click(px, py)
  await page.waitForFunction(() => (window as unknown as { seen: unknown[] }).seen.length >= 40)
  const seen = await page.evaluate(() => (window as unknown as { seen: [number, number, number][] }).seen)
  const xs = seen.map((s) => s[0])
  expect(new Set(seen.map((s) => s[1]))).toEqual(new Set([46]))
  expect(xs[0] - xs.at(-1)!).toBeGreaterThan(4)
  expect(ahead(seen.map(([v, , t]) => ({ t, v })), 180)).toBeLessThan(AHEAD)
  for (let i = 1; i < xs.length; i++) expect(xs[i]).toBeLessThanOrEqual(xs[i - 1] + 0.5)
})

test('the range is picked in the log and kept', async ({ page }) => {
  await long(page)
  await page.locator('[data-log-button]').first().click()
  await page.getByTestId('range').click()
  await page.getByRole('menuitemradio').nth(2).click()
  await expect.poll(async () => Number(await track(page).getAttribute('aria-valuemax'))).toBeGreaterThan(3500)
  await expect(page.getByTestId('range')).toBeFocused()
  expect(await page.evaluate(() => localStorage.getItem('plm.range'))).toBe('60')
})

test('the log with only warnings and errors lists the whole run; a line goes to its moment', async ({ page }) => {
  await long(page)
  await page.locator('[data-log-button]').first().click()
  await page.locator('.evf-level--info').click()
  const line = page.locator('[role="treeitem"]').filter({ hasText: `#${WARN}` }).last()
  await line.click()
  await expect.poll(() => at(page)).toBe(WARN)
  await page.keyboard.press('F8')
  await expect.poll(() => at(page)).toBe(ERR)
})

test('the wheel past the top of the log brings the stretch before, at the same line', async ({ page }) => {
  await long(page)
  await page.locator('[data-log-button]').first().click()
  const list = page.locator('.evl-list')
  await list.hover()
  await list.evaluate((e) => { e.scrollTop = 0 })
  const top = async () => Number(((await page.locator('[role="treeitem"]').first().textContent()) ?? '').match(/#(\d+)/)?.[1] ?? N)
  // the list draws its top a frame after the scroll
  await expect.poll(top).toBeLessThan(N - 890)
  const first = await top()
  await page.mouse.wheel(0, -60)
  await expect.poll(async () => Number(((await track(page).getAttribute('aria-valuemax')) ?? ''))).toBeGreaterThan(800)
  await expect(page.locator('.tl')).toHaveClass(/past/)
  await expect(page.locator('[role="treeitem"]').filter({ hasText: `#${first}` }).first()).toBeVisible()
  expect(await list.evaluate((e) => e.scrollTop)).toBeGreaterThan(100)
})

for (const width of [400, 600, 750, 1200])
  for (const theme of ['light', 'dark'] as const)
    test(`the two lines fit at ${width} px (${theme})`, async ({ page }) => {
      await long(page, width, theme)
      const box = async (q: string) => (await page.locator(q).boundingBox())!
      const [row, over, line, first, live, pos, dot] = [await box('.tl'), await box('.ov'), await box('.tl-track'), await box('.tl-first'), await box('.tl-live'), await box('.tl-pos'), await box('.tl .hs')]
      expect(row.height).toBe(46)
      // the strip and the track are one column; ⏮ and ⏭ on either side of it, then the time
      expect([over.x, over.width]).toEqual([line.x, line.width])
      expect(line.width).toBeGreaterThan(width / 2)
      expect(first.x + first.width).toBeLessThanOrEqual(line.x)
      expect(live.x).toBeGreaterThanOrEqual(line.x + line.width)
      expect(pos.x).toBeGreaterThanOrEqual(live.x + live.width - 1)
      expect(Math.abs(first.y + first.height / 2 - (line.y + line.height / 2))).toBeLessThanOrEqual(1)
      expect(Math.abs(live.y + live.height / 2 - (line.y + line.height / 2))).toBeLessThanOrEqual(1)
      expect(over.y + over.height).toBeLessThanOrEqual(line.y)
      for (const b of [over, line, first, live, pos, dot]) {
        expect(b.y).toBeGreaterThanOrEqual(row.y)
        expect(b.y + b.height).toBeLessThanOrEqual(row.y + row.height)
        expect(b.x + b.width).toBeLessThanOrEqual(width)
      }
    })
