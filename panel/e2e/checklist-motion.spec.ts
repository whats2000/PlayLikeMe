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
  isOpen,
  open,
  settle,
  spanOf,
  stepTo,
  test,
  title,
} from './checklist-kit'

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

  test('group collapse: the fade, then the shrink, one move (the owner chose 240 ms for the two steps)', async ({ page }) => {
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

  test('node collapse: a level-2 node opens and closes its preview in about 180 ms', async ({ page }) => {
    await open(page, 1400)
    await enter(page, 'list')
    // pick_row_0 stopped before its detector: that node shows one line until clicked
    const key = 'n:pick_row_0:conditions:2'
    const n = (await cv(page).nodeRect(key))!
    const grow = changeOf(await framesOf(page, { m: { node: key, part: 'm' } }, () => page.mouse.click(n.x + n.width / 2, n.y + n.height - 6)), 'm', 1e-4)
    expectMotion(grow, 'open', CUBIC_OUT)
    await settle(page)
    await page.waitForTimeout(450) // a second press within 400 ms of the first is ignored (no double-click flash)
    const n2 = (await cv(page).nodeRect(key))!
    const shrink = changeOf(await framesOf(page, { m: { node: key, part: 'm' } }, () => page.mouse.click(n2.x + n2.width / 2, n2.y + 20)), 'm', 1e-4)
    expectMotion(shrink, 'close', CUBIC_OUT)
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

  // GAP: the selection ring is drawn at full strength on the first frame; it does not come in over 180 ms
  test('selection ring: 180 ms', async ({ page }) => {
    test.fail()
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
    expectMotion(c, 'ring')
  })

  // GAP: the lit path of a new transition draws over 270 ms (1.5 x --motion), not 180 ms
  test('the fired path lighting: 180 ms', async ({ page }) => {
    test.fail()
    await open(page, 1400, 'light', { run: 'toy-0001' })
    await stepTo(page, 0)
    await settle(page)
    const fr = await framesOf(page, { k: { flash: true } }, () => page.keyboard.press('ArrowRight'))
    const c = changeOf(fr, 'k')
    expect(c, 'a wire lit').not.toBeNull()
    expect(c!.to).toBe(1)
    expectMotion(c, 'lighting', (t) => t)
  })

  test('status changes: the old words slide out and the new slide in, 180 ms with the --ease curve', async ({ page }) => {
    await waiting(page, 1500)
    await open(page, 1200, 'light', { run: 'toy-0001' })
    const st = page.locator('[data-region="titlebar"] .st')
    await expect(st).toHaveAttribute('data-k', 'waiting')
    // the slide that brought "Waiting" in is over
    await expect(page.locator('[data-region="titlebar"] .st .stv-leave-active')).toHaveCount(0)
    const fr = await framesOf(page, { out: { sel: '[data-region="titlebar"] .st .stv-leave-active', style: 'opacity' } }, async () => {
      await expect(st).toHaveAttribute('data-k', 'failed', { timeout: 6000 })
    }, 4000)
    // the old words leave over the motion, then are taken away (the frame they are gone is the end)
    const i0 = fr.findIndex((f) => f.v.out !== null)
    const i1 = fr.findIndex((f, i) => i > i0 && f.v.out === null)
    expect(i0).toBeGreaterThan(0)
    expect(i1).toBeGreaterThan(i0)
    const ends = fr.slice(0, i1 + 1).map((f, i) => (i === i1 ? { ...f, v: { out: 0 } } : i < i0 ? { ...f, v: { out: 1 } } : f))
    expectMotion(changeOf(ends, 'out', 1e-4), 'slide out', EASE)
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

  test('none with reduced motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await waiting(page, 1500)
    await open(page, 1400, 'light', { run: 'toy-0001' })
    const st = page.locator('[data-region="titlebar"] .st')
    const instant = (c: ReturnType<typeof changeOf>, what: string) => {
      if (c) expect.soft(c.between, `${what}: in-between frames`).toBeLessThanOrEqual(1)
    }
    // the status change (the wait runs out about 1.5 s after the load)
    const sfr = await framesOf(page, { out: { sel: '[data-region="titlebar"] .st .stv-leave-active', style: 'opacity' }, ty: { sel: '[data-region="titlebar"] .st .stv', style: 'ty' } }, async () => {
      await expect(st).toHaveAttribute('data-k', 'failed', { timeout: 6000 })
    }, 3000)
    expect.soft(sfr.filter((f) => f.v.out !== null && f.v.out > 0.01 && f.v.out < 0.99).length, 'status slide').toBe(0)
    expect.soft(sfr.filter((f) => f.v.ty !== null && Math.abs(f.v.ty) > 0.5).length, 'status slide').toBe(0)
    // inspector close and open
    const w = { w: { sel: '[data-region="inspector"]', rect: 'width' as const } }
    instant(changeOf(await framesOf(page, w, () => page.locator('button.tb-insp').click(), 400), 'w', 0.5), 'inspector close')
    instant(changeOf(await framesOf(page, w, () => page.locator('button.tb-insp').click(), 400), 'w', 0.5), 'inspector open')
    // dock change
    await page.locator('button.ih-more').click()
    instant(changeOf(await framesOf(page, { x: { sel: '[data-region="inspector"]', rect: 'x' } }, () => page.getByRole('menuitem', { name: /Dock: left/ }).click(), 400), 'x', 0.5), 'dock change')
    // a group fold
    const g = (await cv(page).groupTitle('g:any'))!
    const gf = await framesOf(page, { fade: { group: 'g:any', part: 'fade' }, shrink: { group: 'g:any', part: 'shrink' } }, () => page.mouse.click(g.x + 8, g.y + g.height / 2), 400)
    expect.soft(gf.filter((f) => (f.v.fade! > 0.01 && f.v.fade! < 0.99) || (f.v.shrink! > 0.01 && f.v.shrink! < 0.99)).length, 'group fold').toBe(0)
    // the fired path
    await stepTo(page, 0)
    await page.keyboard.press('ArrowRight')
    expect.soft(await cv(page).flash(), 'fired path lighting').toBeNull()
    // a level enter: no zoom, no fade
    const [x, y] = (await cv(page).enterPoint('list'))!
    const lf = await framesOf(page, { s: { view: 's' }, cv: { sel: '.gc-cv', style: 'opacity' } }, () => page.mouse.click(x, y), 500)
    expect.soft(lf.filter((f) => f.v.cv !== null && f.v.cv > 0.01 && f.v.cv < 0.99).length, 'level fade').toBe(0)
    // (it may jump in two steps: onto the node, then to level 2's own view; never a glide)
    expect.soft(lf.filter((f, i) => i > 0 && Math.abs(f.v.s! / lf[i - 1].v.s! - 1) > 1e-3).length, 'level camera').toBeLessThanOrEqual(2)
    await expect.poll(() => cv(page).level()).toBe('state:list')
    // a tooltip shows at full strength at once
    const b = (await page.locator('button.ih-close').boundingBox())!
    const tf = await framesOf(page, { op: { sel: '#plm-vtip:not([hidden])', style: 'opacity' } }, () => page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 3 }), 1200)
    expect.soft(tf.filter((f) => f.v.op !== null && f.v.op > 0.01 && f.v.op < 0.99).length, 'tooltip fade').toBe(0)
  })
})
