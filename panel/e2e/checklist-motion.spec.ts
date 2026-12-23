// The checklist's Motion line, measured frame by frame (requestAnimationFrame sampling): the approved
// demo's 180 ms with the `--ease` curve cubic-bezier(.2,.7,.3,1); a level enter or leave is one
// 300 ms camera move; tooltips fade in over 120 ms ease-out; and none of it under
// prefers-reduced-motion. Where the ship lacks a motion the test is test.fail() with a `// GAP:` note.
import type { Page } from '@playwright/test'
import {
  bezier,
  changeOf,
  CUBIC_OUT,
  EASE,
  fitCurve,
  cv,
  enter,
  expect,
  framesOf,
  type Frame,
  isOpen,
  open,
  settle,
  slider,
  spanOf,
  stepTo,
  test,
  title,
} from './checklist-kit'
import { guards } from './helpers'

/** 180 ms ±40; with a curve, the length that fits every frame to it, and no frame far off it */
function expectMotion(c: ReturnType<typeof changeOf>, what: string, curve?: (t: number) => number, ms = 180) {
  expect(c, `${what}: it moved`).not.toBeNull()
  let len = c!.ms
  if (curve) {
    const fit = fitCurve(c!, curve)
    len = fit.ms
    expect(fit.err, `${what}: off the curve`).toBeLessThan(0.15)
  }
  expect(len, `${what}: duration`).toBeGreaterThan(ms - 40)
  expect(len, `${what}: duration`).toBeLessThan(ms + 40)
  expect(c!.between, `${what}: in-between frames`).toBeGreaterThanOrEqual(3)
  expect(c!.monotonic, `${what}: one way only`).toBe(true)
}
const easeOf = (page: Page, sel: string) => page.locator(sel).first().evaluate((e) => getComputedStyle(e).transitionTimingFunction)
const noAnimations = (page: Page) => page.waitForFunction(() => document.getAnimations().length === 0)

/** a hosted run waiting for a screen, whose wait runs out after `limitMs` (the status then changes) */
async function waiting(page: Page, limitMs: number) {
  await page.route('**/api/ui/run*', async (route) => {
    const res = await route.fetch()
    const j = await res.json()
    if (j.run) {
      Object.assign(j.run, { status: 'running', kind: 'live', reason: null })
      j.run.steps = j.run.steps.slice(0, 4)
      Object.assign(j.run.steps[3], { status: 'expecting', fired: ['start'] })
      j.run.frame_ranges = [[0, 3, true]]
      for (const st of j.scenario.states) for (const e of st.events) if (e.expect) Object.assign(e.expect, { timeout_ms: limitMs, on_timeout: 'pause' })
    }
    await route.fulfill({ response: res, json: j })
  })
}

/** Every motion of the checklist, done once: whether the change happened, and how many frames
 * were caught in between (0 when it was instant). */
async function everyMotion(page: Page): Promise<Record<string, { changed: boolean; between: number }>> {
  const out: Record<string, { changed: boolean; between: number }> = {}
  const mid = (fr: Frame[], key: string, a: number, b: number) =>
    fr.filter((f) => f.v[key] !== null && f.v[key]! > Math.min(a, b) + 0.01 * Math.abs(b - a) && f.v[key]! < Math.max(a, b) - 0.01 * Math.abs(b - a)).length
  const st = page.locator('[data-region="titlebar"] .st')
  // the status change (the wait runs out a few seconds after the load)
  await expect(st).toHaveAttribute('data-k', 'waiting')
  await expect.poll(() => page.locator('[data-region="titlebar"] .st :is(.stv-enter-active, .stv-leave-active)').count()).toBe(0)
  const sfr = await framesOf(
    page,
    { out: { sel: '[data-region="titlebar"] .st .stv-leave-active', style: 'opacity' }, in: { sel: '[data-region="titlebar"] .st .stv-enter-active', style: 'ty' } },
    () => expect(st).toHaveAttribute('data-k', 'failed', { timeout: 8000 }),
    6000,
  )
  out.status = { changed: (await st.getAttribute('data-k')) === 'failed', between: Math.max(mid(sfr, 'out', 1, 0), mid(sfr, 'in', 8, 0)) }
  // inspector close and open, and a dock change
  const w = { w: { sel: '[data-region="inspector"]', rect: 'width' as const } }
  for (const what of ['inspector close', 'inspector open']) {
    await noAnimations(page)
    const was = await isOpen(page)
    const c = changeOf(await framesOf(page, w, () => page.locator('button.tb-insp').click(), 500), 'w', 0.5)
    await expect.poll(() => isOpen(page)).toBe(!was)
    out[what] = { changed: true, between: c?.between ?? 0 }
  }
  await noAnimations(page)
  await page.locator('button.ih-more').click()
  const item = page.getByRole('menuitem', { name: /Dock: left/ })
  await expect(item).toBeVisible()
  await noAnimations(page)
  const dc = changeOf(await framesOf(page, { x: { sel: '[data-region="inspector"]', rect: 'x' } }, () => item.click(), 500), 'x', 0.5)
  await expect(page.locator('.work')).toHaveAttribute('data-dock', 'left')
  out.dock = { changed: true, between: dc?.between ?? 0 }
  // a group fold
  await noAnimations(page)
  await settle(page)
  const g = (await cv(page).groupTitle('g:any'))!
  const gf = await framesOf(page, { fade: { group: 'g:any', part: 'fade' }, shrink: { group: 'g:any', part: 'shrink' } }, () => page.mouse.click(g.x + 8, g.y + g.height / 2), 500)
  await expect.poll(async () => (await cv(page).groupTitle('g:any'))!.folded).toBe(!g.folded)
  out['group fold'] = { changed: true, between: Math.max(mid(gf, 'fade', 0, 1), mid(gf, 'shrink', 0, 1)) }
  // the fired path, once the step has changed
  await stepTo(page, 0)
  await settle(page)
  const ff = await framesOf(page, { k: { flash: true } }, () => page.keyboard.press('ArrowRight'), 600)
  await expect(slider(page)).toHaveAttribute('aria-valuenow', '1')
  out['fired path'] = { changed: true, between: mid(ff, 'k', 0, 1) }
  // a level enter: the camera and the fade
  await settle(page)
  const [x, y] = (await cv(page).enterPoint('list'))!
  const lf = await framesOf(page, { s: { view: 's' }, cv: { sel: '.gc-cv', style: 'opacity' } }, () => page.mouse.click(x, y), 700)
  await expect.poll(() => cv(page).level()).toBe('state:list')
  // (with no motion it may jump in two steps: onto the node, then to level 2's own view; never a glide)
  const glide = lf.filter((f, i) => i > 0 && Math.abs(f.v.s! / lf[i - 1].v.s! - 1) > 1e-3).length
  out.level = { changed: true, between: mid(lf, 'cv', 0, 1) + Math.max(0, glide - 2) }
  await settle(page)
  // a level-2 node's preview opening
  const key = 'n:pick_row_0:conditions:2'
  const n = (await cv(page).nodeRect(key))!
  const m0 = (await cv(page).preview(key))!.m
  const pf = await framesOf(page, { m: { node: key, part: 'm' } }, () => page.mouse.click(n.x + n.width / 2, n.y + n.height - 6), 500)
  await expect.poll(async () => (await cv(page).preview(key))!.m).not.toBe(m0)
  out.preview = { changed: true, between: mid(pf, 'm', m0, (await cv(page).preview(key))!.m) }
  // a tooltip
  const b = (await page.locator('button.ih-close').boundingBox())!
  const tf = await framesOf(page, { op: { sel: '#plm-vtip:not([hidden])', style: 'opacity' } }, () => page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 3 }), 1200)
  out.tooltip = { changed: tf.some((f) => f.v.op === 1), between: mid(tf, 'op', 0, 1) }
  return out
}

test.describe('Motion', () => {
  test('inspector open and close: 180 ms with the --ease curve', async ({ page }) => {
    await open(page, 1200)
    await noAnimations(page)
    const probe = { w: { sel: '[data-region="inspector"]', rect: 'width' as const } }
    const close = changeOf(await framesOf(page, probe, () => page.locator('button.tb-insp').click()), 'w', 0.5)
    expectMotion(close, 'close', EASE)
    await expect.poll(() => isOpen(page)).toBe(false)
    const openC = changeOf(await framesOf(page, probe, () => page.locator('button.tb-insp').click()), 'w', 0.5)
    expectMotion(openC, 'open', EASE)
    expect(await easeOf(page, '[data-region="inspector"]')).toContain('cubic-bezier(0.2, 0.7, 0.3, 1)')
  })

  test('inspector dock change: 180 ms with the --ease curve', async ({ page }) => {
    await open(page, 1200)
    await noAnimations(page)
    await page.locator('button.ih-more').click()
    const item = page.getByRole('menuitem', { name: /Dock: left/ })
    await expect(item).toBeVisible()
    const fr = await framesOf(page, { x: { sel: '[data-region="inspector"]', rect: 'x' } }, () => item.click())
    await expect(page.locator('.work')).toHaveAttribute('data-dock', 'left')
    const c = changeOf(fr, 'x', 0.5)
    expectMotion(c, 'dock', EASE)
  })

  // 240 ms ±40, not the spec's 180: the approved demo's two-step fold (fade, then shrink) is 240 ms,
  // and the approved demo outranks the spec.
  test('group collapse: the fade, then the shrink, one move of 240 ms (the approved demo\'s two-step fold)', async ({ page }) => {
    await open(page, 1400)
    const g = (await cv(page).groupTitle('g:any'))!
    // the Any time group starts folded on this step: open it first
    if (g.folded) {
      await page.mouse.click(g.x + 8, g.y + g.height / 2)
      await settle(page)
    }
    const t = (await cv(page).groupTitle('g:any'))!
    const fr = await framesOf(
      page,
      { h: { group: 'g:any', part: 'fullHeight' }, fade: { group: 'g:any', part: 'fade' }, shrink: { group: 'g:any', part: 'shrink' } },
      () => page.mouse.click(t.x + 8, t.y + t.height / 2),
    )
    const total = spanOf(fr, ['fade', 'shrink'])
    expect(total).toBeGreaterThan(200)
    expect(total).toBeLessThan(280)
    const fade = changeOf(fr, 'fade')!
    const shrink = changeOf(fr, 'shrink')!
    expect(fade.between).toBeGreaterThanOrEqual(2)
    expect(shrink.between).toBeGreaterThanOrEqual(2)
    expect(changeOf(fr, 'h', 0.5)!.monotonic).toBe(true)
  })

  // 200 ms ±40, not the spec's 180: the approved demo's canvas time (canvas/motion.ts DUR), which outranks
  // the spec, as for the group above.
  test('node collapse: a level-2 node opens and closes its preview in about 200 ms', async ({ page }) => {
    await open(page, 1400)
    await enter(page, 'list')
    // pick_row_0 stopped before its detector: that node shows one line until clicked
    const key = 'n:pick_row_0:conditions:2'
    const n = (await cv(page).nodeRect(key))!
    const grow = changeOf(await framesOf(page, { m: { node: key, part: 'm' } }, () => page.mouse.click(n.x + n.width / 2, n.y + n.height - 6)), 'm', 1e-4)
    expectMotion(grow, 'open', CUBIC_OUT, 200)
    await settle(page)
    await page.waitForTimeout(450) // a second press within 400 ms of the first is ignored (no double-click flash)
    const n2 = (await cv(page).nodeRect(key))!
    const shrink = changeOf(await framesOf(page, { m: { node: key, part: 'm' } }, () => page.mouse.click(n2.x + n2.width / 2, n2.y + 20)), 'm', 1e-4)
    expectMotion(shrink, 'close', CUBIC_OUT, 200)
  })

  test('level enter and leave: one 300 ms camera move (zoom into the state node, then cross-fade)', async ({ page }) => {
    await open(page, 1400)
    const probes = { s: { view: 's' as const }, tx: { view: 'tx' as const }, shot: { sel: '.gc-shot', style: 'opacity' as const }, cv: { sel: '.gc-cv', style: 'opacity' as const } }
    const [x, y] = (await cv(page).enterPoint('list'))!
    const inFr = await framesOf(page, probes, () => page.mouse.click(x, y), 900)
    expect(await cv(page).level()).toBe('state:list')
    const tin = spanOf(inFr, Object.keys(probes))
    expect(tin).toBeGreaterThan(260)
    expect(tin).toBeLessThan(360)
    // the zoom comes first (the canvas hidden, the picture of level 1 growing), then level 2 fades in
    const firstFade = inFr.findIndex((f) => f.v.cv! > 0 && f.v.cv! < 1)
    const lastZoom = inFr.map((f) => f.v.cv === 0 && f.v.shot === 1).lastIndexOf(true)
    expect(lastZoom).toBeGreaterThan(0)
    expect(firstFade).toBeGreaterThan(lastZoom)
    await settle(page)
    await page.locator('.gc-cv').focus()
    const outFr = await framesOf(page, probes, () => page.keyboard.press('Backspace'), 900)
    expect(await cv(page).level()).toBe('states')
    const tout = spanOf(outFr, Object.keys(probes))
    expect(tout).toBeGreaterThan(260)
    expect(tout).toBeLessThan(360)
  })

  // The spec says 180 ms; the approved demo's ring is instant (litegraph's own outline, at full
  // strength on the first frame after the click), and the approved demo outranks the spec.
  test('selection ring: instant, as the approved demo', async ({ page }) => {
    await open(page, 1400)
    const r = (await cv(page).nodeRect('s:list'))!
    const t = await title(page, 's:list')
    // where the ring shows once it is there: the bluest pixel 2 to 12 px left of the node
    await page.mouse.click(t.x, t.y)
    await settle(page)
    const blues = await page.evaluate((r) => {
      const c = document.querySelector<HTMLCanvasElement>('canvas.gc-cv')!
      const b = c.getBoundingClientRect()
      const q = c.width / b.width
      const ctx = c.getContext('2d')!
      return Array.from({ length: 11 }, (_, i) => {
        const d = ctx.getImageData(Math.floor((r.x - 2 - i - b.left) * q), Math.floor((r.y + r.height / 2 - b.top) * q), 1, 1).data
        return d[2] - d[0]
      })
    }, r)
    const at: [number, number] = [r.x - 2 - blues.indexOf(Math.max(...blues)), r.y + r.height / 2]
    await page.locator('.gc-cv').focus()
    await page.keyboard.press('Escape')
    await expect.poll(() => cv(page).selected()).toEqual([])
    await settle(page)
    await page.waitForTimeout(450) // past litegraph's double-click window, so the next press is a click
    const fr = await framesOf(page, { blue: { px: at } }, () => page.mouse.click(t.x, t.y))
    const c = changeOf(fr, 'blue', 2)
    expect(c, 'the ring came').not.toBeNull()
    expect(c!.to).toBeGreaterThan(60)
    // no frame in between: from none to full at once
    expect(c!.between, 'ring: in-between frames').toBe(0)
  })

  // The spec says 180 ms; the approved demo draws the newest transition's path over 1.5 x its motion
  // (300 ms at its 200 ms, measured frame by frame), with a cubic ease-out on the drawn length. The ship
  // keeps that ratio on its own 180 ms --motion: 270 ms. The hook's k is the time fraction (linear);
  // the ease-out is applied to the drawn length.
  test('the fired path lighting: 1.5 x --motion (270 ms), as the approved demo', async ({ page }) => {
    await open(page, 1400, 'light', { run: 'toy-0001' })
    await stepTo(page, 0)
    await settle(page)
    const fr = await framesOf(page, { k: { flash: true } }, () => page.keyboard.press('ArrowRight'))
    const c = changeOf(fr, 'k')
    expect(c, 'a wire lit').not.toBeNull()
    expect(c!.to).toBe(1)
    expectMotion(c, 'lighting', (t) => t, 270)
  })

  test('status changes: the old words slide out and the new slide in, 180 ms with the --ease curve', async ({ page }) => {
    // a limit long enough that the slide which brought "Waiting" in at load is long over
    await waiting(page, 3000)
    await open(page, 1200, 'light', { run: 'toy-0001' })
    const st = page.locator('[data-region="titlebar"] .st')
    await expect(st).toHaveAttribute('data-k', 'waiting')
    await expect.poll(() => page.locator('[data-region="titlebar"] .st :is(.stv-enter-active, .stv-leave-active)').count()).toBe(0)
    // still waiting as the sampling starts: the change below is the one measured
    await expect(st).toHaveAttribute('data-k', 'waiting')
    const fr = await framesOf(
      page,
      { out: { sel: '[data-region="titlebar"] .st .stv-leave-active', style: 'opacity' }, in: { sel: '[data-region="titlebar"] .st .stv-enter-active', style: 'ty' } },
      () => expect(st).toHaveAttribute('data-k', 'failed', { timeout: 8000 }),
      6000,
    )
    // each layer moves over the motion, then loses its class (the frame it is gone is the end)
    const slide = (key: string, rest: number, end: number) => {
      const i0 = fr.findIndex((f) => f.v[key] !== null)
      const i1 = fr.findIndex((f, i) => i > i0 && f.v[key] === null)
      expect(i0, `${key}: it showed`).toBeGreaterThan(0)
      expect(i1, `${key}: it ended`).toBeGreaterThan(i0)
      return fr.slice(0, i1 + 1).map((f, i) => (i === i1 ? { ...f, v: { [key]: end } } : i < i0 ? { ...f, v: { [key]: rest } } : { ...f, v: { [key]: f.v[key] } }))
    }
    expectMotion(changeOf(slide('out', 1, 0), 'out', 1e-4), 'slide out', EASE)
    // the new words rise from 8 px below
    expectMotion(changeOf(slide('in', 8, 0), 'in', 1e-4), 'slide in', EASE)
  })

  test('tooltips fade in over 120 ms ease-out', async ({ page }) => {
    await open(page, 1200)
    const b = (await page.locator('button.ih-close').boundingBox())!
    const fr = await framesOf(page, { op: { sel: '#plm-vtip:not([hidden])', style: 'opacity' } }, () =>
      page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 3 }),
    1500)
    // from the first frame it shows (at 0) to full
    const shown = fr.filter((f) => f.v.op !== null)
    expect(shown.length).toBeGreaterThan(2)
    expectMotion(changeOf(shown, 'op', 1e-4), 'tooltip', bezier(0, 0, 0.58, 1), 120)
  })

  test('none with reduced motion (each motion is seen without the setting, then happens at once with it)', async ({ page, browser }) => {
    // every motion twice, two status waits among them: about 28 s unloaded
    test.setTimeout(120_000)
    // without the setting every probe catches its motion, so a pass below is not a probe seeing nothing
    await waiting(page, 3000)
    await open(page, 1400, 'light', { run: 'toy-0001' })
    const moving = await everyMotion(page)
    for (const [what, r] of Object.entries(moving)) {
      expect.soft(r.changed, `${what}: it happened`).toBe(true)
      expect.soft(r.between, `${what}: in-between frames without the setting`).toBeGreaterThanOrEqual(3)
    }
    // the same, in a fresh context (nothing kept from above) with prefers-reduced-motion
    const ctx = await browser.newContext({ reducedMotion: 'reduce' })
    try {
      const p2 = await ctx.newPage()
      // the same guards as the test's own page: no console or page error, no sideways scroll
      const errors = guards(p2)
      await waiting(p2, 3000)
      await open(p2, 1400, 'light', { run: 'toy-0001' })
      const still = await everyMotion(p2)
      for (const [what, r] of Object.entries(still)) {
        expect.soft(r.changed, `${what}: it happened`).toBe(true)
        expect.soft(r.between, `${what}: in-between frames with reduced motion`).toBeLessThanOrEqual(1)
      }
      await p2.waitForTimeout(100) // let a late error reach the listeners
      expect(errors).toEqual([])
      const sw = await p2.evaluate(() => {
        const e = document.scrollingElement ?? document.documentElement
        return { sw: e.scrollWidth, cw: e.clientWidth }
      })
      expect(sw.sw, 'sideways scroll').toBeLessThanOrEqual(sw.cw)
    } finally {
      await ctx.close()
    }
  })
})
