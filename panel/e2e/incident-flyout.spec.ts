import type { Locator, Page } from '@playwright/test'
import { expect, openPanel, test } from './helpers'
import { AHEAD, ahead } from './glide'

// A step with an incident has its report one press away: the alert's reason is a plain heading, and
// under it 報告 (a toggle) and 除錯 sit side by side. The report is an album - one big picture, the
// incident's story as a wrapping strip, then the fields - pulled out beside a side-docked inspector
// or above it when it is docked at the bottom, and over it where the canvas has no room.
// The toy run's incident (#6, an unknown screen) follows `menu` (#3) and two unknown steps (#4, #5);
// step 6 is its pause, step 7 the run's stop marker.

const LOAD = { timeout: 30_000 }
const slider = (p: Page) => p.locator('[data-region="timeline"] .tl-track')
const insp = (p: Page) => p.locator('[data-region="inspector"]')
const ii = (p: Page) => insp(p).locator('.ii')
const fly = (p: Page) => p.locator('#incident-flyout')
const rep = (p: Page) => insp(p).locator('.alert .inc-rep')
const dbg = (p: Page) => insp(p).locator('.alert [data-a="debug"]')
const thumbs = (p: Page) => fly(p).locator('button.rep-t')
const big = (p: Page) => fly(p).locator('.rep-big')
const cap = (p: Page) => fly(p).locator('.rep-cap')
const viewer = (p: Page) => insp(p).locator('.fvw')
type W = { __plm: { canvas: { nodeRect(k: string): Rect | null; busy(): boolean } } }
interface Rect { x: number; y: number; width: number; height: number }
type Dock = 'left' | 'right' | 'bottom'

async function open(page: Page, opts: { width?: number; height?: number; theme?: 'light' | 'dark'; locale?: string; reduced?: boolean; dock?: Dock } = {}) {
  if (opts.locale) await page.addInitScript((l) => localStorage.setItem('plm.locale', JSON.stringify(l)), opts.locale)
  if (opts.dock)
    await page.addInitScript((d) => {
      if (!localStorage.getItem('plm.layout'))
        localStorage.setItem('plm.layout', JSON.stringify({ inspectorOpen: true, preferredDock: d, sizes: { inspectorSide: 380, inspectorBottom: 290, frame: 240, log: 156 } }))
    }, opts.dock)
  if (opts.reduced) await page.emulateMedia({ reducedMotion: 'reduce' })
  await openPanel(page, { width: opts.width ?? 1000, theme: opts.theme ?? 'light', scenario: 'toy', run: 'toy-0001', e2e: true })
  if (opts.height) await page.setViewportSize({ width: opts.width ?? 1000, height: opts.height })
  await expect(slider(page)).toHaveAttribute('aria-valuemax', /^[1-9]\d*$/, LOAD)
  await expect(page.locator('.work.ready')).toBeVisible()
  if (opts.reduced) await page.emulateMedia({ reducedMotion: 'reduce' })
}
async function goTo(page: Page, i: number) {
  await slider(page).focus()
  await page.keyboard.press('Home')
  for (let k = 0; k < i; k++) await page.keyboard.press('ArrowRight')
  await expect(slider(page)).toHaveAttribute('aria-valuenow', String(i))
}
const box = async (l: Locator) => (await l.boundingBox())!
const out = (page: Page) => expect(fly(page)).toHaveClass(/\bon\b/)
const shut = (page: Page) => expect(fly(page)).not.toHaveClass(/\bon\b/)
/** the slide has played: the report stands still, and the inspector it stands against too */
async function settled(page: Page) {
  let last = ''
  await expect
    .poll(async () => {
      const b = JSON.stringify([await fly(page).boundingBox(), await insp(page).boundingBox()])
      const same = b === last
      last = b
      return same
    })
    .toBe(true)
}

async function toIncident(page: Page, opts?: Parameters<typeof open>[1]) {
  await open(page, opts)
  await goTo(page, 6)
  await expect(rep(page)).toBeVisible()
}

/** a rect sampled once per frame while `act` runs: the report's and the inspector content's */
function sample(page: Page, ms = 450) {
  return page.evaluate(
    (ms) =>
      new Promise<{ t: number; fly: number[]; ii: number[]; vis: string }[]>((done) => {
        const f = document.querySelector('#incident-flyout')!
        const i = document.querySelector('[data-region="inspector"] .ii')!
        const xs: { t: number; fly: number[]; ii: number[]; vis: string }[] = []
        const began = performance.now()
        // `ms` from its first change: the act may come late
        let t0: number | null = null
        const r = (e: Element) => {
          const b = e.getBoundingClientRect()
          return [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)]
        }
        const tick = (t: number) => {
          xs.push({ t, fly: r(f), ii: r(i), vis: getComputedStyle(f).visibility })
          if (t0 === null && String(xs.at(-1)!.fly) !== String(xs[0].fly)) t0 = performance.now()
          if (t0 === null ? performance.now() - began < 5000 : performance.now() - t0 < ms) requestAnimationFrame(tick)
          else done(xs)
        }
        tick(performance.now())
      }),
    ms,
  )
}
/** a path along one coordinate (0 = x, 1 = y) from one end to the other over the motion's time, never back */
function glides(fr: { t: number; fly: number[] }[], axis: 0 | 1, least: number) {
  const xs = fr.map((f) => f.fly[axis])
  const [a, b] = [xs[0], xs.at(-1)!]
  expect(Math.abs(a - b)).toBeGreaterThan(least)
  expect(ahead(fr.map((f) => ({ t: f.t, v: f.fly[axis] })), 180)).toBeLessThan(AHEAD)
  // monotone: it never jumps back
  const dir = Math.sign(b - a)
  for (let k = 1; k < xs.length; k++) expect(Math.sign(xs[k] - xs[k - 1]) * dir).toBeGreaterThanOrEqual(0)
}

test.describe('the alert', () => {
  test('its reason is a plain heading; under it, right-aligned, 報告 then 除錯 in one outlined style; 報告 stays pressed while the report is out', async ({ page }) => {
    await toIncident(page)
    const alert = insp(page).locator('.alert')
    await expect(alert.locator('.alert-t')).toHaveText('The game showed a screen this scenario does not know.')
    // the heading opens nothing
    await alert.locator('.alert-t').click()
    await shut(page)
    await expect(alert.locator('svg.chev')).toHaveCount(0)
    await expect(alert.locator(':scope > button')).toHaveText(['Report', 'Debug'])
    const a = await box(alert)
    const h = await box(alert.locator('.alert-t'))
    const r = await box(rep(page))
    const d = await box(dbg(page))
    // a line of their own under the heading, right-aligned, side by side, the same height
    expect(r.y).toBeGreaterThan(h.y + h.height - 1)
    expect(Math.abs(r.y - d.y)).toBeLessThan(1)
    expect(r.height).toBe(d.height)
    expect(r.x + r.width).toBeLessThan(d.x)
    expect(Math.abs(d.x + d.width - (a.x + a.width - 9))).toBeLessThan(2)
    const style = (l: Locator) => l.evaluate((e) => ({ b: getComputedStyle(e).borderTopWidth, r: getComputedStyle(e).borderRadius, f: getComputedStyle(e).fontSize, bg: getComputedStyle(e).backgroundColor }))
    const rs = await style(rep(page))
    expect(rs).toEqual(await style(dbg(page)))
    await expect(rep(page)).toHaveAttribute('aria-pressed', 'false')
    await expect(rep(page)).toHaveAttribute('aria-description', 'Incident report')
    await expect(dbg(page)).toHaveAttribute('aria-description', /agent/)
    await rep(page).click()
    await out(page)
    await expect(rep(page)).toHaveAttribute('aria-pressed', 'true')
    // pressed: tinted red, also under the pointer
    await page.mouse.move(0, 0)
    await expect.poll(async () => (await style(rep(page))).bg).not.toBe(rs.bg)
    await rep(page).click()
    await shut(page)
    await expect(rep(page)).toHaveAttribute('aria-pressed', 'false')
  })

  test('zh-TW: 報告 and 除錯', async ({ page }) => {
    await toIncident(page, { locale: 'zh-TW' })
    await expect(insp(page).locator('.alert > button')).toHaveText(['報告', '除錯'])
    await expect(rep(page)).toHaveAttribute('aria-description', '事故報告')
  })

  test('Enter and Space work 報告 from the keyboard', async ({ page }) => {
    await toIncident(page)
    await rep(page).focus()
    await page.keyboard.press('Enter')
    await out(page)
    await page.keyboard.press('Space')
    await shut(page)
  })
})

test.describe('the album (1000 px, beside the inspector)', () => {
  test('beside the inspector at its height; the big picture is the incident\'s, the strip its whole story, the fields under it', async ({ page }) => {
    await toIncident(page)
    const before = await box(insp(page))
    await rep(page).click()
    await out(page)
    await settled(page)
    const f = await box(fly(page))
    expect(await box(insp(page))).toEqual(before)
    await expect(fly(page)).toHaveAttribute('data-fit', 'beside')
    expect(Math.round(f.x + f.width)).toBe(Math.round(before.x))
    expect(f.y).toBeCloseTo(before.y, 0)
    expect(f.height).toBeCloseTo(before.height, 0)
    expect(f.width).toBeCloseTo(280, 0)
    await expect(fly(page).locator('.fly-t')).toHaveText('Incident #6')
    await expect(cap(page)).toHaveText('#6 · gave up · cannot tell the screen')
    await expect(big(page).locator('img')).toHaveAttribute('src', /^\/frames\/run\/toy-0001\//)
    await expect(fly(page).locator('.rep-gh')).toHaveText(['Start', 'No action ×2', 'End'])
    await expect(thumbs(page).locator('.rep-n')).toHaveText(['3', '4', '5', '6'])
    // start green, the incident red, the lost ones no edge
    const edges = await thumbs(page).evaluateAll((bs) => bs.map((b) => getComputedStyle(b).boxShadow))
    expect(edges[0]).toContain('inset')
    expect(edges[1]).not.toBe(edges[0])
    expect(edges[3]).not.toBe(edges[0])
    await expect(thumbs(page).nth(3)).toHaveAttribute('aria-selected', 'true')
    await expect(fly(page).locator('p.note', { hasText: 'Nothing recorded after it' })).toBeVisible()
    await expect(fly(page).locator('.kv > span')).toHaveText(['Kind', 'cannot tell the screen', 'Expected screen', '—', 'Status', 'stuck', 'Time', '0.6s since start', 'Scenario version', 'v1'])
    // 724 px high: 68 px pictures, the big one under 38 % of the report
    expect((await box(thumbs(page).first())).height).toBeCloseTo(68, 0)
    expect((await box(big(page))).height).toBeLessThanOrEqual(f.height * 0.38 + 1)
    // the timeline did not move, nothing was selected
    await expect(slider(page)).toHaveAttribute('aria-valuenow', '6')
    await expect(page.locator('.ih-t')).toHaveText('#6')
  })

  test('a short report (650 px window) has smaller pictures', async ({ page }) => {
    await toIncident(page, { height: 650 })
    await rep(page).click()
    await out(page)
    expect((await box(thumbs(page).first())).height).toBeCloseTo(52, 0)
  })

  test('a click or ← → Home End changes the big picture only: the timeline and the inspector\'s viewer stay', async ({ page }) => {
    await toIncident(page)
    const own = await viewer(page).locator('img').first().getAttribute('src')
    await rep(page).click()
    await out(page)
    const incident = await big(page).locator('img').getAttribute('src')
    await thumbs(page).first().click()
    await expect(cap(page)).toHaveText('#3 · menu · last recognised')
    expect(await big(page).locator('img').getAttribute('src')).not.toBe(incident)
    // the picked one has a 2 px accent outline
    const ol = await thumbs(page).first().evaluate((e) => getComputedStyle(e).outlineWidth)
    expect(ol).toBe('2px')
    await page.keyboard.press('ArrowRight')
    await expect(cap(page)).toHaveText('#4 · not recognised · No action')
    await expect(thumbs(page).nth(1)).toBeFocused()
    await page.keyboard.press('End')
    await expect(cap(page)).toHaveText('#6 · gave up · cannot tell the screen')
    await page.keyboard.press('Home')
    await expect(cap(page)).toHaveText('#3 · menu · last recognised')
    await expect(slider(page)).toHaveAttribute('aria-valuenow', '6')
    expect(await viewer(page).locator('img').first().getAttribute('src')).toBe(own)
    await expect(insp(page).locator('.fv-note')).toHaveCount(0)
    await out(page)
  })
})

test.describe('it shuts on', () => {
  test('✕, Esc and 報告 again; Esc gives the focus back to 報告 and leaves the inspector', async ({ page }) => {
    await toIncident(page)
    await rep(page).click()
    await out(page)
    await rep(page).click()
    await shut(page)
    await rep(page).click()
    await out(page)
    await fly(page).locator('.fly-x').click()
    await shut(page)
    await rep(page).click()
    await out(page)
    await thumbs(page).first().focus()
    await page.keyboard.press('Escape')
    await shut(page)
    await expect(rep(page)).toBeFocused()
    await expect(insp(page)).toBeVisible()
    expect((await box(insp(page))).width).toBeGreaterThan(200)
  })

  test('any timeline action, and coming back to the incident does not open it again', async ({ page }) => {
    await toIncident(page)
    await rep(page).click()
    await out(page)
    await slider(page).focus()
    await page.keyboard.press('ArrowLeft')
    await shut(page)
    await page.keyboard.press('ArrowRight')
    await expect(slider(page)).toHaveAttribute('aria-valuenow', '6')
    await page.waitForTimeout(300)
    await shut(page)
    await expect(rep(page)).toHaveAttribute('aria-pressed', 'false')
    await rep(page).click()
    await out(page)
    const t = await box(slider(page))
    await page.mouse.click(t.x + t.width * 0.1, t.y + t.height / 2)
    await shut(page)
  })

  test('another selection on the canvas, and a closed inspector', async ({ page }) => {
    await toIncident(page)
    await rep(page).click()
    await out(page)
    const list = await page.evaluate(() => (window as unknown as W).__plm.canvas.nodeRect('s:list'))
    expect(list).not.toBeNull()
    await page.mouse.click(list!.x + list!.width / 2, list!.y + list!.height * 0.6)
    await shut(page)
    await goTo(page, 6)
    await rep(page).click()
    await out(page)
    await page.locator('button.ih-close').click()
    await shut(page)
  })
})

test.describe('no room beside it', () => {
  for (const width of [750, 600])
    test(`${width} px docked right: over the whole inspector from its edge; the inspector's sash stays above it`, async ({ page }) => {
      await toIncident(page, { width, dock: 'right' })
      await expect(page.locator('.work')).toHaveAttribute('data-dock', 'right')
      const before = await box(insp(page))
      await rep(page).click()
      await out(page)
      await expect(fly(page)).toHaveAttribute('data-fit', 'cover')
      await settled(page)
      const f = await box(fly(page))
      expect(await box(insp(page))).toEqual(before)
      expect(f.x).toBeCloseTo(before.x, 0)
      expect(f.y).toBeCloseTo(before.y, 0)
      expect(f.width).toBeCloseTo(before.width, 0)
      expect(f.height).toBeCloseTo(before.height, 0)
      // the focus went into the report (報告 is under it); ✕ hands it back
      await expect(fly(page).locator('.fly-x')).toBeFocused()
      // the report has no sash of its own: the inspector's sizes both
      await expect(fly(page).locator('[role="separator"]')).toHaveCount(0)
      const sash = page.locator('.work > .sash')
      const s = await box(sash)
      await page.mouse.move(s.x + s.width / 2, s.y + s.height / 2)
      await page.mouse.down()
      await page.mouse.move(s.x + s.width / 2 + 20, s.y + s.height / 2, { steps: 4 })
      await page.mouse.up()
      await expect.poll(async () => Math.round((await box(fly(page))).width)).toBe(Math.round(before.width - 20))
      expect(Math.round((await box(fly(page))).width)).toBe(Math.round((await box(insp(page))).width))
      await page.keyboard.press('Escape')
      await shut(page)
      await expect(rep(page)).toBeFocused()
    })
})

test.describe('docked at the bottom: above the inspector, or over it where the height is short', () => {
  // at the default height, and tall: a taller report stays two columns, as the inspector does
  for (const [width, tall] of [
    [750, 0],
    [1000, 0],
    [1000, 160],
  ] as const)
    test(`${width} px${tall ? ', dragged taller' : ''}: laid out as the inspector: the picture on the left where its frame is, the rest beside it`, async ({ page }) => {
      await toIncident(page, { width, dock: 'bottom' })
      if (tall) {
        const s = await box(page.locator('.work > .sash'))
        await page.mouse.move(s.x + s.width / 2, s.y + s.height / 2)
        await page.mouse.down()
        await page.mouse.move(s.x + s.width / 2, s.y + s.height / 2 - tall, { steps: 4 })
        await page.mouse.up()
      }
      const frame = await box(viewer(page))
      await rep(page).click()
      await out(page)
      await settled(page)
      if (tall) expect((await box(fly(page))).height).toBeGreaterThan(430)
      const pic = await box(fly(page).locator('.rep-big'))
      const c = await box(cap(page))
      const side = await box(fly(page).locator('.rep-side'))
      const f = await box(fly(page))
      // the same column as the inspector's frame: left edge, width, and down to the bottom
      expect(Math.abs(pic.x - frame.x)).toBeLessThanOrEqual(2)
      expect(Math.abs(pic.y + pic.height - (f.y + f.height))).toBeLessThanOrEqual(2)
      expect(pic.height).toBeGreaterThan(f.height - 50)
      // (its width follows its own height, which its header makes a little different from the inspector's)
      expect(Math.abs(pic.width - Math.max(160, Math.min((pic.height * 16) / 9, f.width - 308)))).toBeLessThanOrEqual(3)
      // beside it: the caption over the strip and the fields
      expect(c.x).toBeGreaterThan(pic.x + pic.width)
      expect(side.x).toBeCloseTo(c.x, 0)
      expect(side.y).toBeGreaterThanOrEqual(c.y + c.height - 1)
      expect(side.width).toBeGreaterThanOrEqual(280)
      expect(side.y + side.height).toBeLessThanOrEqual(f.y + f.height + 1)
    })

  for (const width of [750, 400])
    test(`${width} px wide, 800 high: it rises above the inspector, both in view; its top edge is its own sash`, async ({ page }) => {
      await toIncident(page, { width })
      await expect(page.locator('.work')).toHaveAttribute('data-dock', 'bottom')
      const before = await box(insp(page))
      const run = sample(page)
      await rep(page).click()
      const opening = await run
      await out(page)
      await expect(fly(page)).toHaveAttribute('data-fit', 'beside')
      await settled(page)
      const f = await box(fly(page))
      expect(f.x).toBeCloseTo(before.x, 0)
      expect(f.width).toBeCloseTo(before.width, 0)
      expect(Math.round(f.height)).toBe(260)
      expect(f.y + f.height).toBeCloseTo(before.y, 0)
      // the inspector stays where it was, in reach; the canvas keeps its 120 px
      expect(await box(insp(page))).toEqual(before)
      await expect(insp(page)).not.toHaveAttribute('inert', '')
      const w = await box(page.locator('.work'))
      expect(f.y - w.y).toBeGreaterThanOrEqual(120)
      glides(opening, 1, 250)
      // its top edge, dragged down: its own height, the inspector's stays
      const sash = fly(page).locator('[role="separator"]')
      await expect(sash).toHaveAttribute('aria-orientation', 'horizontal')
      const s = await box(sash)
      expect(Math.abs(s.y + s.height / 2 - f.y)).toBeLessThanOrEqual(1)
      await page.mouse.move(f.x + 60, s.y + s.height / 2)
      await page.mouse.down()
      await page.mouse.move(f.x + 60, s.y + s.height / 2 + 40, { steps: 4 })
      await page.mouse.up()
      await expect.poll(async () => Math.round((await box(fly(page))).height)).toBe(220)
      expect(await box(insp(page))).toEqual(before)
      // dragged to the top it stops where the canvas keeps 120 px, still above the inspector
      const s2 = await box(sash)
      await page.mouse.move(f.x + 60, s2.y + s2.height / 2)
      await page.mouse.down()
      await page.mouse.move(f.x + 60, 5, { steps: 4 })
      await page.mouse.up()
      await expect.poll(async () => Math.round((await box(fly(page))).y - w.y)).toBe(120)
      await expect(fly(page)).toHaveAttribute('data-fit', 'beside')
      await page.keyboard.press('Escape')
      await shut(page)
      await expect(rep(page)).toBeFocused()
    })

  for (const width of [750, 400])
    test(`${width} px wide, 650 high: no room above, it rises over the inspector at its height, and back`, async ({ page }) => {
      await toIncident(page, { width, height: 650 })
      const before = await box(insp(page))
      const run = sample(page)
      await rep(page).click()
      const opening = await run
      await out(page)
      await expect(fly(page)).toHaveAttribute('data-fit', 'cover')
      await settled(page)
      expect(await box(fly(page))).toEqual(before)
      await expect(fly(page).locator('.fly-x')).toBeFocused()
      await expect(fly(page).locator('[role="separator"]')).toHaveCount(0)
      glides(opening, 1, before.height - 10)
      // the inspector stays under it
      expect(new Set(opening.map((s) => s.ii[1])).size).toBe(1)
      const back = sample(page)
      await page.keyboard.press('Escape')
      glides(await back, 1, before.height - 10)
      await shut(page)
      await expect(rep(page)).toBeFocused()
    })

  test('750 px: wide, the picture is on the left and the rest beside it', async ({ page }) => {
    await toIncident(page, { width: 750 })
    await rep(page).click()
    await out(page)
    await settled(page)
    const b = await box(big(page))
    const t = await box(thumbs(page).first())
    expect(t.x).toBeGreaterThan(b.x + b.width)
    expect(t.y).toBeLessThan(b.y + b.height)
    expect((await box(fly(page).locator('.kv'))).x).toBeGreaterThan(b.x + b.width)
  })

  test('400 px: narrow, one column, the picture on top', async ({ page }) => {
    await toIncident(page, { width: 400 })
    await rep(page).click()
    await out(page)
    await settled(page)
    const b = await box(big(page))
    const t = await box(thumbs(page).first())
    expect(t.y).toBeGreaterThan(b.y + b.height)
  })

  test('over the inspector, the sash above it sets the height the two share: closing brings the inspector back at that height', async ({ page }) => {
    await toIncident(page, { width: 750, height: 700 })
    await rep(page).click()
    await out(page)
    await expect(fly(page)).toHaveAttribute('data-fit', 'cover')
    await settled(page)
    const f0 = await box(fly(page))
    const sash = page.locator('.work > .sash')
    const s = await box(sash)
    await page.mouse.move(s.x + s.width / 2, s.y + s.height / 2)
    await page.mouse.down()
    await page.mouse.move(s.x + s.width / 2, s.y + s.height / 2 - 60, { steps: 4 })
    await page.mouse.up()
    await expect.poll(async () => Math.round((await box(fly(page))).height)).toBe(Math.round(f0.height + 60))
    const f1 = await box(fly(page))
    await fly(page).locator('.fly-x').click()
    await shut(page)
    await expect.poll(async () => Math.round((await box(insp(page))).height)).toBe(Math.round(f1.height))
    expect((await box(insp(page))).y).toBeCloseTo(f1.y, 0)
  })
})

test.describe('its own width beside the inspector', () => {
  for (const dock of ['right', 'left'] as const)
    test(`${dock}: its outer edge is a sash; the width is its own, kept across a reload; a double-click brings 280 back`, async ({ page }) => {
      await toIncident(page, { width: 1200, dock })
      await expect(page.locator('.work')).toHaveAttribute('data-dock', dock)
      const i0 = await box(insp(page))
      await rep(page).click()
      await out(page)
      await settled(page)
      const sash = fly(page).locator('[role="separator"]')
      await expect(sash).toHaveAttribute('aria-label', 'Incident report size')
      const s = await box(sash)
      const f0 = await box(fly(page))
      // its outer edge (toward the canvas)
      const edge = dock === 'right' ? f0.x : f0.x + f0.width
      expect(Math.abs(s.x + s.width / 2 - edge)).toBeLessThanOrEqual(1)
      const dx = dock === 'right' ? -60 : 60
      await page.mouse.move(s.x + s.width / 2, s.y + 200)
      await page.mouse.down()
      await page.mouse.move(s.x + s.width / 2 + dx, s.y + 200, { steps: 4 })
      await page.mouse.up()
      await expect.poll(async () => Math.round((await box(fly(page))).width)).toBe(340)
      // the inspector's width stays
      expect(await box(insp(page))).toEqual(i0)
      await page.reload()
      await expect(slider(page)).toHaveAttribute('aria-valuemax', /^[1-9]\d*$/, LOAD)
      await expect(page.locator('.work.ready')).toBeVisible(LOAD)
      await goTo(page, 6)
      await rep(page).click()
      await out(page)
      await settled(page)
      expect(Math.round((await box(fly(page))).width)).toBe(340)
      await sash.dblclick()
      await expect.poll(async () => Math.round((await box(fly(page))).width)).toBe(280)
      // the keyboard as the inspector's sash: arrows move 10 px
      await sash.focus()
      await page.keyboard.press(dock === 'right' ? 'ArrowLeft' : 'ArrowRight')
      await expect.poll(async () => Math.round((await box(fly(page))).width)).toBe(290)
    })

  test('it is never so wide that the canvas keeps less than 200 px', async ({ page }) => {
    await toIncident(page, { width: 1200, dock: 'right' })
    await rep(page).click()
    await out(page)
    await settled(page)
    const sash = fly(page).locator('[role="separator"]')
    await expect(sash).toHaveAttribute('aria-valuemax', String(1200 - 380 - 200))
    const s = await box(sash)
    await page.mouse.move(s.x + 3, s.y + 200)
    await page.mouse.down()
    await page.mouse.move(5, s.y + 200, { steps: 4 })
    await page.mouse.up()
    await expect.poll(async () => Math.round((await box(fly(page))).x)).toBe(200)
  })
})

test('switching the dock while it is out moves it to the new place: from beside to above it', async ({ page }) => {
  await toIncident(page, { width: 1200 })
  await rep(page).click()
  await out(page)
  await insp(page).getByRole('button', { name: 'Dock position (or drag the header)' }).click()
  await page.getByRole('menuitem', { name: 'Dock: bottom' }).click()
  await expect(page.locator('.work')).toHaveAttribute('data-dock', 'bottom')
  await out(page)
  await expect(fly(page)).toHaveAttribute('data-fit', 'beside')
  await settled(page)
  const f = await box(fly(page))
  const i = await box(insp(page))
  expect(f.y + f.height).toBeCloseTo(i.y, 0)
  expect(Math.round(f.height)).toBe(260)
  await fly(page).locator('.fly-x').click()
  await shut(page)
  await expect(insp(page)).not.toHaveAttribute('inert', '')
})

test('every word is the panel language\'s (zh-TW)', async ({ page }) => {
  await toIncident(page, { locale: 'zh-TW' })
  await rep(page).click()
  await out(page)
  await expect(fly(page).locator('.fly-t')).toHaveText('事故 #6')
  await expect(fly(page).locator('.fly-s')).toHaveText('· 認不出畫面')
  await expect(fly(page).locator('.rep-gh')).toHaveText(['起點', '沒有動作 ×2', '終點'])
  await expect(cap(page)).toHaveText('#6 · 放棄 · 認不出畫面')
  await expect(fly(page).locator('.kv > span').first()).toHaveText('種類')
  await expect(fly(page).locator('p.note', { hasText: '之後沒有紀錄' })).toBeVisible()
})

for (const theme of ['light', 'dark'] as const)
  test(`${theme}: the report is the inspector's colour and its picked picture is marked`, async ({ page }) => {
    await toIncident(page, { theme })
    await rep(page).click()
    await out(page)
    const colours = () =>
      page.evaluate(() => {
        const bg = (s: string) => getComputedStyle(document.querySelector(s)!).backgroundColor
        const ol = (s: string) => getComputedStyle(document.querySelector(s)!).outlineColor
        return { fly: bg('#incident-flyout'), insp: bg('[data-region="inspector"] .ii'), on: ol('#incident-flyout .rep-t.on'), off: ol('#incident-flyout .rep-t:not(.on)') }
      })
    await expect.poll(async () => (await colours()).fly === (await colours()).insp).toBe(true)
    const c = await colours()
    expect(c.on).not.toBe(c.off)
  })

test.describe('motion', () => {
  test('beside: it slides out and back, about a motion time, never jumping', async ({ page }) => {
    await toIncident(page)
    for (const close of [false, true]) {
      const run = sample(page)
      await rep(page).click()
      const fr = await run
      const xs = fr.map((s) => s.fly[0])
      glides(fr, 0, 250)
      if (close) expect(xs[0]).toBeLessThan(xs.at(-1)!)
      else expect(xs[0]).toBeGreaterThan(xs.at(-1)!)
      if (!close) await out(page)
    }
    await shut(page)
  })

  // closing the inspector takes the report with it: from where each is, to the docked edge, in step
  for (const [dock, width] of [
    ['right', 1200],
    ['left', 1200],
    ['right', 600],
    ['bottom', 1200],
  ] as const)
    test(`the inspector closed while it is out, ${dock} at ${width} px: the report leaves with it, no jump`, async ({ page }) => {
      await toIncident(page, { width, dock })
      await rep(page).click()
      await out(page)
      await settled(page)
      const i0 = await box(insp(page))
      const f0 = await box(fly(page))
      const run = page.evaluate(
        () =>
          new Promise<{ f: number[]; i: number[] }[]>((done) => {
            const r = (s: string) => {
              const b = document.querySelector(s)!.getBoundingClientRect()
              return [b.left, b.top, b.right, b.bottom]
            }
            const xs: { f: number[]; i: number[] }[] = []
            const t0 = performance.now()
            const tick = () => {
              xs.push({ f: r('#incident-flyout'), i: r('[data-region="inspector"]') })
              if (performance.now() - t0 < 450) requestAnimationFrame(tick)
              else done(xs)
            }
            tick()
          }),
      )
      await page.locator('.tb-insp').click()
      const xs = await run
      await shut(page)
      // the report's leading edge against the inspector's: the same share of its own way, every frame
      const side = dock === 'bottom' ? 1 : dock === 'right' ? 0 : 2
      const size = dock === 'bottom' ? i0.height : i0.width
      const way = width !== 1200 ? size : dock === 'bottom' ? f0.height + i0.height : f0.width + i0.width
      for (const x of xs) {
        const done = Math.abs(x.i[side] - xs[0].i[side]) / size
        expect(Math.abs(Math.abs(x.f[side] - xs[0].f[side]) / way - done)).toBeLessThan(0.03)
      }
      expect(Math.abs(xs.at(-1)!.f[side] - xs[0].f[side])).toBeCloseTo(way, -1)
    })

  test('with reduced motion it is there and gone at once', async ({ page }) => {
    await toIncident(page, { reduced: true })
    await rep(page).click()
    await out(page)
    const i = await box(insp(page))
    expect(Math.round((await box(fly(page))).x + 280)).toBe(Math.round(i.x))
    await rep(page).click()
    await shut(page)
    await expect(fly(page)).toBeHidden()
  })

  test('with reduced motion so it is at the bottom', async ({ page }) => {
    await toIncident(page, { width: 750, reduced: true })
    const i = await box(insp(page))
    const run = sample(page, 200)
    await rep(page).click()
    const xs = await run
    // two places only: where it was and where it ends
    expect(new Set(xs.map((s) => s.fly[1])).size).toBeLessThanOrEqual(2)
    expect((await box(fly(page))).y).toBeCloseTo(i.y - 260, 0)
  })
})

test.describe('the step header keeps its time', () => {
  for (const width of [1000, 600, 400])
    test(`${width} px: the time is whole; the state word gives way, and the whole line is the tip`, async ({ page }) => {
      await toIncident(page, { width })
      const sub = page.locator('.ih-sub')
      await expect(sub.locator('.ih-tm')).toHaveText(/^· \d+(\.\d+)?s$/)
      const s = await box(sub)
      const tm = await box(sub.locator('.ih-tm'))
      expect(tm.x + tm.width).toBeLessThanOrEqual(s.x + s.width + 0.5)
      expect(await sub.locator('.ih-tm').evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true)
      const word = (await sub.locator('.ih-w').textContent())!
      if (width <= 400 || width === 1000) expect(word).toBe('unknown')
      else expect(word).toBe('unknown screen')
      await sub.hover()
      await expect(page.locator('[role="tooltip"]')).toHaveText('unknown screen · 0.6s')
    })
})

test.describe('its header works as the inspector\'s', () => {
  const rects = (p: Page) =>
    p.evaluate(() => {
      const r = (q: string) => {
        const b = document.querySelector(q)!.getBoundingClientRect()
        return [b.x, b.y, b.width, b.height].map(Math.round)
      }
      return { fly: r('#incident-flyout'), work: r('.work') }
    })
  for (const dock of ['right', 'left', 'bottom'] as const)
    test(`docked ${dock}: ⤢ lays it over the whole work area, the picture on the left, and back; Esc restores before it closes`, async ({ page }) => {
      await toIncident(page, { dock })
      await rep(page).click()
      await out(page)
      await settled(page)
      const own = (await rects(page)).fly
      await fly(page).locator('button.fly-max').click()
      await expect.poll(async () => { const r = await rects(page); return r.fly.join() === r.work.join() }).toBe(true)
      const b = await box(big(page))
      const s = await box(fly(page).locator('.rep-strip'))
      expect(b.x + b.width).toBeLessThanOrEqual(s.x)
      expect(b.height).toBeGreaterThan(300)
      await page.keyboard.press('Escape')
      await expect.poll(async () => (await rects(page)).fly).toEqual(own)
      await page.keyboard.press('Escape')
      await expect(fly(page)).not.toHaveClass(/\bon\b/)
    })

  test('⋯ moves the two to another side with the report still out; so does a drag of its header', async ({ page }) => {
    await toIncident(page)
    await rep(page).click()
    await out(page)
    await settled(page)
    await fly(page).locator('button.fly-more').click()
    await page.getByRole('menuitem', { name: /bottom/i }).click()
    await expect(page.locator('.work')).toHaveAttribute('data-dock', 'bottom')
    await expect(fly(page)).toHaveClass(/\bon\b/)
    await expect(fly(page)).toHaveAttribute('data-fit', 'beside')
    await settled(page)
    const t = await box(fly(page).locator('.fly-t'))
    const w = await box(page.locator('.work'))
    await page.mouse.move(t.x + 10, t.y + 5)
    await page.mouse.down()
    await page.mouse.move(w.x + 60, w.y + 60, { steps: 6 })
    await expect(page.locator('.dock-drop.on')).toBeVisible()
    await page.mouse.up()
    await expect(page.locator('.work')).toHaveAttribute('data-dock', 'left')
    await expect(page.locator('.dock-drop')).toHaveCount(0)
    await expect(fly(page)).toHaveClass(/\bon\b/)
  })
})
