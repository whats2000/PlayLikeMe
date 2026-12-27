// What a step did, drawn on its frame: one mark at a time and then all of them, the tools that come
// and go together, the marks' switch (for every step, and it says so), and a step that did nothing.
import type { Locator, Page } from '@playwright/test'
import { expect, openPanel, test } from './helpers'
import { AHEAD, ahead } from './glide'

const slider = (page: Page) => page.locator('[data-region="timeline"] .tl-track')
const viewer = (page: Page) => page.locator('[data-region="inspector"] .fv')
const says = (root: Locator) => root.locator('.op-says')
const ACTS = [
  { event: 'pick_row_1', index: 0, kind: 'click', at: [497, 171] },
  { event: 'pick_row_1', index: 1, kind: 'key', key: 'Enter' },
  { event: 'pick_row_1', index: 2, kind: 'wheel', at: [250, 250], notches: 3 },
]

/** the toy run as a live one that recorded its inputs */
type Doc = { run: { steps: Record<string, unknown>[] }; scenario: { states: { id: string; events: { id: string; actions: { params: object }[] }[] }[] } }
async function acted(page: Page, more?: (run: Doc['run'], doc: Doc) => void): Promise<void> {
  await page.route('**/api/ui/run*', async (route) => {
    const res = await route.fetch()
    const j = await res.json()
    if (j.run) {
      j.run.mode = 'live'
      j.run.steps.forEach((s: Record<string, unknown>, i: number) => {
        s.acts = i === 0 ? [{ event: 'start', index: 0, kind: 'click', at: [308, 279] }] : i === 1 ? ACTS : i === 2 ? [{ event: 'ok', index: 0, kind: 'drag', at: [317, 288], to: [509, 284] }] : []
      })
      more?.(j.run, j)
    }
    await route.fulfill({ response: res, json: j })
  })
}
async function open(page: Page, width: number, theme: 'light' | 'dark' = 'light', route = true): Promise<void> {
  if (route) await acted(page)
  await openPanel(page, { width, theme, scenario: 'toy', run: 'toy-0001', e2e: true })
  await expect(slider(page)).toHaveAttribute('aria-valuemax', /^[1-9]\d*$/, { timeout: 30_000 })
  await expect(page.locator('.work.ready')).toBeVisible()
}
async function stepTo(page: Page, i: number): Promise<void> {
  await slider(page).focus()
  await page.keyboard.press('Home')
  for (let k = 0; k < i; k++) await page.keyboard.press('ArrowRight')
  await expect(slider(page)).toHaveAttribute('aria-valuenow', String(i))
}
/** each mark of step 1 as it changes over `ms`, or longer until all three are bright again after
 * playing: B bright, d faint (the frames between left out) */
const look = (page: Page, ms: number) =>
  page.evaluate(async (ms) => {
    const out: string[] = []
    const t = performance.now()
    while (performance.now() - t < ms || (out.length > 1 && out.at(-1) !== 'BBB' && performance.now() - t < 3 * ms)) {
      const v = [0, 1, 2]
        .map((i) => {
          const e = document.querySelector(`[data-region="inspector"] .fv [data-op="pick_row_1:${i}"]`)
          const o = e ? Number(getComputedStyle(e).opacity) : -1
          return o > 0.95 ? 'B' : o >= 0 && o < 0.3 ? 'd' : '~'
        })
        .join('')
      if (!v.includes('~') && out.at(-1) !== v) out.push(v)
      await new Promise(requestAnimationFrame)
    }
    return out.filter((v, i) => v !== 'ddd' || i === 0).filter((v, i, a) => v !== a[i - 1]).join(' ')
  }, ms)
const opacity = (l: Locator) => l.evaluate((e) => Number(getComputedStyle(e).opacity))

for (const [width, theme] of [[400, 'light'], [600, 'dark'], [750, 'light'], [1200, 'dark']] as const) {
  test(`${width} px ${theme}: the tools come and go together, fit, and stay clear of the marks`, async ({ page }) => {
    await open(page, width, theme)
    await stepTo(page, 1)
    await page.mouse.move(2, 2)
    await page.evaluate(() => (document.activeElement as HTMLElement).blur())
    const fv = viewer(page)
    const pair = fv.locator('.op-pair')
    const zoom = fv.locator('.fv-zoom')
    await expect.poll(() => opacity(pair)).toBe(0)
    await expect(fv.locator('.op')).toHaveCount(2)
    const watch = (over: boolean) =>
      page.evaluate(async (over) => {
        const q = (s: string) => Number(getComputedStyle(document.querySelector(`[data-region="inspector"] .fv ${s}`)!).opacity)
        const seen: [number, number, number][] = []
        const t = performance.now()
        while (performance.now() - t < 4000) {
          const v: [number, number, number] = [q('.op-pair'), q('.fv-zoom'), performance.now()]
          seen.push(v)
          if (v[0] === (over ? 1 : 0) && v[1] === v[0]) break
          await new Promise(requestAnimationFrame)
        }
        return seen
      }, over)
    const b = (await fv.boundingBox())!
    for (const over of [true, false]) {
      const seen = watch(over)
      if (over) await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
      else await page.mouse.move(2, 2)
      const v = await seen
      expect(v.every(([p, z]) => Math.abs(p - z) < 0.01)).toBe(true)
      expect(v.at(-1)!.slice(0, 2)).toEqual(over ? [1, 1] : [0, 0])
      expect(ahead(v.map(([p, , t]) => ({ t, v: p })), 180)).toBeLessThan(AHEAD)
    }
    const at = await Promise.all([fv.locator('[data-a=op-replay]'), fv.locator('[data-a=op-toggle]'), zoom].map((l) => l.boundingBox()))
    for (const r of at) {
      expect(Math.min(r!.width, r!.height)).toBeGreaterThanOrEqual(24)
      expect(r!.x).toBeGreaterThanOrEqual(b.x)
      expect(r!.x + r!.width).toBeLessThanOrEqual(b.x + b.width)
    }
    expect(at[0]!.x).toBeLessThan(at[1]!.x)
    expect(at[1]!.x + at[1]!.width).toBeLessThan(at[2]!.x)
    for (const m of await fv.locator('.op.click .ink, .op.wheel .ink').all()) {
      const r = (await m.boundingBox())!
      const clear = r.x + r.width <= at[0]!.x || r.y >= at[0]!.y + at[0]!.height || r.y + r.height <= at[0]!.y
      expect(clear).toBe(true)
    }
  })
}

test('a step with three actions plays them one at a time, then shows all; ↻ again', async ({ page }) => {
  await open(page, 1000)
  await stepTo(page, 0)
  const arrive = look(page, 3200)
  await slider(page).press('ArrowRight')
  expect(await arrive).toMatch(/Bdd dBd ddB BBB$/)
  await viewer(page).hover()
  const again = look(page, 3200)
  await viewer(page).locator('[data-a=op-replay]').click()
  expect(await again).toMatch(/Bdd dBd ddB BBB$/)
})

test('the switch holds for every step and the report, and says so; a replay turns it on; a reload shows them', async ({ page }) => {
  await open(page, 1000)
  await stepTo(page, 1)
  const fv = viewer(page)
  await fv.hover()
  await fv.locator('[data-a=op-toggle]').click()
  await expect(says(fv)).toHaveAttribute('data-says', 'hidden')
  await expect.poll(() => opacity(fv.locator('> .fv-stage .ops'))).toBe(0)
  await expect(fv.locator('rect.bx').first()).toBeVisible() // the evidence stays
  await page.mouse.move(2, 2)
  await stepTo(page, 2)
  await expect(says(fv)).toHaveAttribute('data-says', 'hidden')
  await fv.hover()
  await fv.locator('[data-a=op-replay]').click()
  await expect(says(fv)).toHaveCount(0)
  await expect.poll(() => opacity(fv.locator('> .fv-stage .ops'))).toBe(1)
  await fv.locator('[data-a=op-toggle]').click()
  await page.reload()
  await expect(slider(page)).toHaveAttribute('aria-valuemax', /^[1-9]\d*$/, { timeout: 30_000 })
  await expect(page.locator('.work.ready')).toBeVisible()
  await stepTo(page, 1)
  await expect.poll(() => opacity(fv.locator('> .fv-stage .ops'))).toBe(1)
  await expect(says(fv)).toHaveCount(0)
})

test('pointing at an action in the list lights its mark alone', async ({ page }) => {
  await open(page, 1200)
  await stepTo(page, 1)
  await look(page, 2600)
  const chip = page.locator('[data-region="inspector"] .rules .ru.open [data-chip="pick_row_1:2"]')
  await chip.scrollIntoViewIfNeeded()
  await chip.hover()
  await expect.poll(() => opacity(viewer(page).locator('[data-op="pick_row_1:0"]'))).toBeLessThan(0.3)
  expect(await opacity(viewer(page).locator('[data-op="pick_row_1:2"]'))).toBe(1)
})

test("the incident report draws each picture's own step, with the same tools and line", async ({ page }) => {
  await open(page, 1000)
  await slider(page).focus()
  await page.keyboard.press('End')
  await page.locator('.inc-rep').click()
  const big = page.locator('.rep-big')
  await expect(big).toBeVisible()
  const thumbs = page.locator('.rep-t')
  const n = await thumbs.count()
  const seen = new Set<string>()
  for (let i = 0; i < n; i++) {
    await thumbs.nth(i).click()
    if (!(await big.locator('img').count())) continue
    const marks = await big.locator('.op').count()
    await expect(big.locator('.op-pair')).toHaveCount(marks ? 1 : 0)
    await expect(says(big)).toHaveCount(marks ? 0 : 1)
    seen.add(marks ? 'acted' : 'nothing')
    if (marks) {
      // its svg lies on the picture, so a mark is where it was clicked
      const a = (await big.locator('svg.rep-ops').boundingBox())!
      const b = (await big.locator('img').boundingBox())!
      expect(Math.abs(a.x - b.x) + Math.abs(a.width - b.width) + Math.abs(a.height - b.height)).toBeLessThan(2)
    }
  }
  expect(seen.has('nothing')).toBe(true)
})

test('reduced motion: all shown at once, and a replay lights them in turn', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await open(page, 1000)
  await stepTo(page, 1)
  expect(await look(page, 700)).toBe('BBB')
  await viewer(page).hover()
  const again = look(page, 2600)
  await viewer(page).locator('[data-a=op-replay]').click()
  expect(await again).toMatch(/Bdd dBd ddB BBB$/)
})

test("a state waiting on an earlier step's picture keeps the marks of that step; its step page does not", async ({ page }) => {
  await acted(page, (run) => Object.assign(run.steps[2], { state: 'list', frame: null, rules: null, fired: [], acts: [] }))
  await open(page, 1000, 'light', false)
  await stepTo(page, 2)
  await expect(page.locator('.ih-t')).toHaveText('list')      // scrubbing selects the step's state
  await expect(viewer(page)).toHaveClass(/faint/)
  await expect(viewer(page).locator('[data-op="pick_row_1:0"]')).toHaveCount(1)
  await viewer(page).hover()
  await expect(viewer(page).locator('.op-pair')).toHaveCSS('opacity', '1')
  await page.locator('canvas.gc-cv').first().focus()
  await page.keyboard.press('Escape')
  await expect(page.locator('.ih-t')).toHaveText(/#2/)
  await expect(viewer(page)).toHaveClass(/faint/)
  await expect(viewer(page).locator('.op')).toHaveCount(0)
})

test('an older run whose rule does not hold the place says so', async ({ page }) => {
  await acted(page, (run, doc) => {
    Object.assign(run.steps[1], { acts: null, fired: ['pick_row_1'] })
    const ev = doc.scenario.states.find((s) => s.id === 'list')!.events.find((e) => e.id === 'pick_row_1')!
    ev.actions[0].params = { at: 'result.hero' }
  })
  await open(page, 400, 'light', false)
  await stepTo(page, 1)
  const line = says(viewer(page))
  await expect(line).toHaveAttribute('data-says', 'lost')
  expect(await line.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true)      // not cut
  await expect(viewer(page).locator('.op-pair')).toHaveCount(0)
  // the words are one set with the tools: the same box, and there only when they are
  const zoom = viewer(page).locator('.fv-zoom')
  await page.mouse.move(2, 2)
  await page.evaluate(() => (document.activeElement as HTMLElement).blur())
  await expect.poll(async () => [await opacity(line), await opacity(zoom)]).toEqual([0, 0])
  await viewer(page).hover()
  await expect.poll(async () => [await opacity(line), await opacity(zoom)]).toEqual([1, 1])
  const look = (l: Locator) =>
    l.evaluate((e) => {
      const s = getComputedStyle(e)
      const r = e.getBoundingClientRect()
      return [r.top, r.height, s.fontSize, s.borderRadius, s.backgroundColor, s.color]
    })
  await page.mouse.move(...(await viewer(page).boundingBox().then((b) => [b!.x + b!.width / 2, b!.y + b!.height / 2] as const)))
  await expect.poll(() => look(line)).toEqual(await look(zoom))
})
