import type { Locator, Page } from '@playwright/test'
import { expect, openPanel, test } from './helpers'
import { coarse } from './glide'

// One tooltip look everywhere, the demo's: 11.5 px text on 1.4 lines, 4 x 8 px padding, 5 px
// corners, the page's colours inverted, at most 320 px wide, no arrow, no shadow; it fades in over
// 120 ms while sliding 3 px.
type W = { __plm: { canvas: { wires(): { a: string; b: string; mid: [number, number] }[]; busy(): boolean } } }

async function look(tip: Locator) {
  return tip.evaluate((e) => {
    const c = getComputedStyle(e)
    const root = getComputedStyle(document.documentElement)
    const probe = document.createElement('i')
    document.body.append(probe)
    probe.style.color = root.getPropertyValue('--fg')
    const fg = getComputedStyle(probe).color
    probe.style.color = root.getPropertyValue('--bg')
    const bg = getComputedStyle(probe).color
    probe.remove()
    return {
      fontSize: c.fontSize,
      lineHeight: c.lineHeight,
      padding: c.padding,
      radius: c.borderRadius,
      background: c.backgroundColor,
      color: c.color,
      shadow: c.boxShadow,
      whiteSpace: c.whiteSpace,
      fg,
      bg,
    }
  })
}
function expectDemoLook(l: Awaited<ReturnType<typeof look>>) {
  expect(l.fontSize).toBe('11.5px')
  expect(parseFloat(l.lineHeight)).toBeCloseTo(16.1, 1)
  expect(l.padding).toBe('4px 8px')
  expect(l.radius).toBe('5px')
  expect(l.background).toBe(l.fg)
  expect(l.color).toBe(l.bg)
  expect(l.shadow).toBe('none')
  expect(l.whiteSpace).toBe('pre-line')
}

async function open(page: Page, theme: 'light' | 'dark') {
  await openPanel(page, { width: 1200, theme, e2e: true })
  await expect(page.locator('.work.ready')).toBeVisible()
  await page.waitForFunction(() => !!(window as unknown as W).__plm?.canvas?.wires().length)
  await page.waitForFunction(() => !(window as unknown as W).__plm.canvas.busy())
}

for (const theme of ['light', 'dark'] as const) {
  test(`${theme}: a button's tooltip has the demo's look, its key as a chip, and fades in over 120 ms`, async ({ page }) => {
    await open(page, theme)
    const btn = page.locator('.ih-close')
    const box = (await btn.boundingBox())!
    // every frame from the hover: the text's opacity and vertical offset
    const rec = page.evaluate(
      () =>
        new Promise<{ t: number; op: number; dy: number }[]>((done) => {
          const out: { t: number; op: number; dy: number }[] = []
          const t0 = performance.now()
          const tick = () => {
            const tx = document.querySelector('#plm-vtip:not([hidden])')
            if (tx) {
              const m = new DOMMatrixReadOnly(getComputedStyle(tx).transform)
              out.push({ t: performance.now() - t0, op: +getComputedStyle(tx).opacity, dy: m.f })
            }
            if (performance.now() - t0 < 1500 && !(out.length && out.at(-1)!.op === 1 && out.length > 3)) requestAnimationFrame(tick)
            else done(out)
          }
          requestAnimationFrame(tick)
        }),
    )
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 3 })
    const frames = await rec
    const tip = page.locator('#plm-vtip')
    await expect(tip).toBeVisible()
    await expect(tip).toHaveAttribute('role', 'tooltip')
    expectDemoLook(await look(tip))
    // the key is a chip
    await expect(tip.locator('kbd')).toHaveText('Esc')
    // the button is described by it while it shows
    await expect(btn).toHaveAttribute('aria-describedby', 'plm-vtip')
    // it sits 6 px below the button, over everything (the inspector header included)
    const tb = (await tip.boundingBox())!
    expect(tb.y - (box.y + box.height)).toBeCloseTo(6, 0)
    expect(await hits(page)).toBe(true)
    // the fade: from the first visible frame to full in about 120 ms, sliding 3 px into place
    const shown = frames.filter((f) => f.op > 0)
    expect(shown.length).toBeGreaterThan(1)
    const full = shown.find((f) => f.op >= 0.999)!
    expect(full.t - shown[0].t).toBeLessThan(170 + coarse(frames))
    expect(full.t - shown[0].t).toBeGreaterThan(60 - coarse(frames))
    // it grows out of its anchor: below the button it starts nearer it (higher) and moves down
    expect(shown[0].dy).toBeLessThan(-0.5)
    expect(shown[0].dy).toBeGreaterThanOrEqual(-3)
    expect(full.dy).toBe(0)
    // leaving fades it out over about 120 ms, back toward the anchor
    const out = fade(page, '#plm-vtip')
    await page.mouse.move(box.x - 60, box.y + 200, { steps: 2 })
    const gone = await out
    expectFadeOut(gone)
    expect(gone.filter((f) => f.op > 0 && f.op < 1).every((f) => f.dy <= 0)).toBe(true)
    expect(Math.min(...gone.map((f) => f.dy))).toBeLessThan(-0.5)
    // ... staying over everything while it fades
    expect(gone.filter((f) => f.op > 0 && f.op < 1).every((f) => f.hit)).toBe(true)
    // and the button is no longer described by it
    await expect(btn).not.toHaveAttribute('aria-describedby', /plm-vtip/)
    await expect(page.locator('#plm-vtip', { hasText: 'Esc' })).toHaveCount(0)
  })
}

/** whether the tip is the topmost thing at its own centre (it takes no pointer; this asks as if it did) */
const hits = (page: Page) =>
  page.evaluate(() => {
    const e = document.getElementById('plm-vtip')!
    const r = e.getBoundingClientRect()
    e.style.pointerEvents = 'auto'
    const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
    e.style.pointerEvents = ''
    return !!top && e.contains(top)
  })

/** every frame of the element at `sel`, for 600 ms or until it is gone: opacity (its own times
    its parent's) and vertical offset */
function fade(page: Page, sel: string) {
  return page.evaluate(
    (s) =>
      new Promise<{ t: number; op: number; dy: number; hit: boolean }[]>((done) => {
        const out: { t: number; op: number; dy: number; hit: boolean }[] = []
        const t0 = performance.now()
        const tick = () => {
          const found = document.querySelector<HTMLElement>(s)
          const e = found && getComputedStyle(found).display !== 'none' ? found : null
          if (e) {
            const m = new DOMMatrixReadOnly(getComputedStyle(e).transform)
            const r = e.getBoundingClientRect()
            e.style.pointerEvents = 'auto'
            const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
            e.style.pointerEvents = ''
            out.push({ t: performance.now() - t0, op: +getComputedStyle(e).opacity * +getComputedStyle(e.parentElement!).opacity, dy: m.f, hit: !!top && e.contains(top) })
          } else out.push({ t: performance.now() - t0, op: 0, dy: 0, hit: false })
          if (performance.now() - t0 < 600 && !(out.length > 1 && out.at(-1)!.op === 0 && !e)) requestAnimationFrame(tick)
          else done(out)
        }
        requestAnimationFrame(tick)
      }),
    sel,
  )
}
/** the tip was fully shown, then faded through in-between frames to gone in about 120 ms */
function expectFadeOut(fr: { t: number; op: number }[]) {
  expect(fr[0].op).toBeGreaterThan(0.99)
  const mid = fr.filter((f) => f.op > 0.01 && f.op < 0.99)
  expect(mid.length).toBeGreaterThan(0)
  const end = fr.find((f) => f.t > mid[0].t && f.op === 0)!
  expect(end).toBeTruthy()
  const start = fr.findLast((f) => f.t < mid[0].t)!
  expect(end.t - start.t).toBeGreaterThan(60)
  expect(end.t - start.t).toBeLessThan(220 + coarse(fr))
}

test('Tab onto a button shows its tip at once', async ({ page }) => {
  await open(page, 'light')
  await page.locator('.cc .cc-b').first().focus()
  await page.keyboard.press('Tab')
  await expect(page.locator('.cc-pct')).toBeFocused()
  const t0 = Date.now()
  const pctTip = (await page.locator('.cc-pct').getAttribute('aria-label'))!
  const tip = page.locator('#plm-vtip')
  await expect(tip).toBeVisible({ timeout: 1000 })
  await expect(tip).toHaveText(pctTip)
  // shown on focus, not after the hover wait
  expect(Date.now() - t0).toBeLessThan(300)
  await expect(page.locator('.cc-pct')).toHaveAttribute('aria-describedby', 'plm-vtip')
  // Tab on: the next button's tip, and the zoom button's is gone
  await page.keyboard.press('Tab')
  const inTip = (await page.locator('.cc .cc-b').nth(1).getAttribute('aria-label'))!
  await expect(tip).toHaveText(inTip)
  await expect(page.locator('#plm-vtip', { hasText: pctTip })).toHaveCount(0)
  await expect(page.locator('.cc-pct')).not.toHaveAttribute('aria-describedby', /plm-vtip/)
})

test('after a click no hover tip shows under the still pointer until the pointer moves', async ({ page }) => {
  await open(page, 'light')
  const pct = (await page.locator('.cc-pct').boundingBox())!
  const zin = (await page.locator('.cc .cc-b').nth(1).boundingBox())!
  const p = [pct.x + pct.width / 2, pct.y + pct.height / 2] as const
  await page.mouse.move(p[0], p[1])
  await page.mouse.down()
  await page.mouse.up()
  // the layout moves the zoom-in button under the pointer, which has not moved
  await page.locator('.cc').evaluate((e, dx) => ((e as HTMLElement).style.transform = `translateX(${dx}px)`), p[0] - (zin.x + zin.width / 2))
  await page.waitForTimeout(800)
  const tip = page.locator('#plm-vtip')
  await expect(tip).toBeHidden()
  // the pointer moves: the button under it gets its tip
  await page.mouse.move(p[0] + 4, p[1])
  await expect(tip).toBeVisible({ timeout: 1500 })
})

test('the canvas, timeline, status and health tips share that look', async ({ page }) => {
  await open(page, 'light')
  // a wire's tip on the canvas
  const w = await page.evaluate(() => (window as unknown as W).__plm.canvas.wires().find((x) => [x.a, x.b].sort().join() === 'list,menu')!)
  await page.mouse.move(w.mid[0], w.mid[1] + 3)
  await expect(page.locator('.gc-tip')).toBeVisible()
  expectDemoLook(await look(page.locator('.gc-tip')))
  // the timeline's step tip
  const tr = (await page.locator('.tl-track').boundingBox())!
  await page.mouse.move(tr.x + tr.width / 2, tr.y + tr.height / 2)
  await expect(page.locator('.tl-tip')).toBeVisible()
  expectDemoLook(await look(page.locator('.tl-tip')))
  // the health dot's versions
  const hs = (await page.locator('[data-region="timeline"] .hs').boundingBox())!
  await page.mouse.move(hs.x + hs.width / 2, hs.y + hs.height / 2)
  await expect(page.locator('.hs-tip')).toBeVisible()
  expectDemoLook(await look(page.locator('.hs-tip')))
  // the status sentence
  const st = (await page.locator('.st').first().boundingBox())!
  await page.mouse.move(st.x + 10, st.y + st.height / 2)
  await expect(page.locator('.st-tip')).toBeVisible()
  expectDemoLook(await look(page.locator('.st-tip')))
})

test('the canvas, timeline, status and health tips fade out over about 120 ms', async ({ page }) => {
  await open(page, 'light')
  // empty canvas above the states (level 1 laid out for its canvas puts result where 600, 300 is)
  const cb = (await page.locator('.gc-cv').boundingBox())!
  const awayAt = { x: 600, y: cb.y + 80 }
  expect(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.classList.contains('gc-cv'), [awayAt.x, awayAt.y])).toBe(true)
  const away = () => page.mouse.move(awayAt.x, awayAt.y, { steps: 2 })
  const check = async (sel: string, hover: () => Promise<void>) => {
    await away()
    await hover()
    await expect(page.locator(sel)).toBeVisible()
    await page.waitForTimeout(250)
    const out = fade(page, sel)
    await away()
    expectFadeOut(await out)
  }
  const w = await page.evaluate(() => (window as unknown as W).__plm.canvas.wires().find((x) => [x.a, x.b].sort().join() === 'list,menu')!)
  await check('.gc-tip', () => page.mouse.move(w.mid[0], w.mid[1] + 3))
  const tr = (await page.locator('.tl-track').boundingBox())!
  await check('.tl-tip', () => page.mouse.move(tr.x + tr.width / 2, tr.y + tr.height / 2))
  const hs = (await page.locator('[data-region="timeline"] .hs').boundingBox())!
  await check('.hs-tip', () => page.mouse.move(hs.x + hs.width / 2, hs.y + hs.height / 2))
  const st = (await page.locator('.st').first().boundingBox())!
  await check('.st-tip', () => page.mouse.move(st.x + 10, st.y + st.height / 2))
})

test('a tip whose button goes away goes with it', async ({ page }) => {
  await open(page, 'light')
  // into the menu state: its breadcrumb has a back button with a tip
  const [x, y] = (await page.evaluate(() => (window as unknown as { __plm: { canvas: { enterPoint(s: string): [number, number] | null } } }).__plm.canvas.enterPoint('menu')))!
  await page.mouse.click(x, y)
  await page.waitForFunction(() => (window as unknown as { __plm: { canvas: { level(): string } } }).__plm.canvas.level() === 'state:menu')
  await page.waitForFunction(() => !(window as unknown as W).__plm.canvas.busy())
  const up = page.locator('.bc-up')
  const label = (await up.textContent())!.trim()
  await page.keyboard.press('Shift+Tab') // a key press first, so focus by script counts as keyboard focus
  await up.focus()
  const tip = page.locator('#plm-vtip')
  await expect(tip).toHaveClass(/\bon\b/)
  // Enter goes back up: the button is gone, and so is its tip
  await page.keyboard.press('Enter')
  await expect(up).toHaveCount(0)
  await expect(tip).toBeHidden()
  await expect(page.locator('[aria-describedby~="plm-vtip"]')).toHaveCount(0)
  expect(label.length).toBeGreaterThan(0)
})

test('hovering one button, then another before the wait is over, shows only the second tip', async ({ page }) => {
  await open(page, 'light')
  const a = (await page.locator('.cc .cc-b').first().boundingBox())!
  const b = (await page.locator('.cc-pct').boundingBox())!
  const seen = page.evaluate(
    () =>
      new Promise<string[]>((done) => {
        const out = new Set<string>()
        const t0 = performance.now()
        const tick = () => {
          const t = document.getElementById('plm-vtip')
          if (t && !t.hidden && t.textContent) out.add(t.textContent)
          if (performance.now() - t0 < 1200) requestAnimationFrame(tick)
          else done([...out])
        }
        requestAnimationFrame(tick)
      }),
  )
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
  await page.waitForTimeout(150)
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
  expect(await seen).toEqual([(await page.locator('.cc-pct').getAttribute('aria-label'))!])
})

test('a tip whose words change stays centred on its button; a resize hides it', async ({ page }) => {
  await open(page, 'light')
  const max = page.locator('.ih-max')
  await page.keyboard.press('Shift+Tab')
  await max.focus()
  const tip = page.locator('#plm-vtip')
  await expect(tip).toHaveText((await max.getAttribute('aria-label'))!)
  // Enter maximises: the label and the tip's words change while it shows
  await page.keyboard.press('Enter')
  await expect(tip).toHaveText((await max.getAttribute('aria-label'))!)
  await page.waitForTimeout(300)
  const centre = async () => {
    const [t, m] = [(await tip.boundingBox())!, (await max.boundingBox())!]
    return { dx: t.x + t.width / 2 - (m.x + m.width / 2), top: t.y - (m.y + m.height) }
  }
  const c = await centre()
  // centred under it, or held 6 px inside the window's right edge
  const right = await page.evaluate(() => innerWidth - 6)
  const tb = (await tip.boundingBox())!
  if (tb.x + tb.width < right - 0.5) expect(Math.abs(c.dx)).toBeLessThan(1)
  else expect(tb.x + tb.width).toBeCloseTo(right, 0)
  expect(c.top).toBeCloseTo(6, 0)
  await page.setViewportSize({ width: 1100, height: 800 })
  await expect(tip).toBeHidden()
})

test('a tip hidden, shown again and hidden keeps its words through its last fade', async ({ page }) => {
  await open(page, 'light')
  await page.keyboard.press('Shift+Tab') // focus by script now counts as keyboard focus
  const frames = await page.evaluate(
    () =>
      new Promise<{ t: number; op: number; text: string }[]>((done) => {
        const a = document.querySelector<HTMLElement>('.cc-pct')!
        const b = document.querySelector<HTMLElement>('.cc .cc-b')!
        const out: { t: number; op: number; text: string }[] = []
        a.focus()
        const t0 = performance.now()
        // shown, hidden, shown again (another button), hidden again within the first fade's time
        setTimeout(() => a.blur(), 200)
        setTimeout(() => b.focus(), 230)
        setTimeout(() => b.blur(), 320)
        const tick = () => {
          const t = document.getElementById('plm-vtip')!
          out.push({ t: performance.now() - t0, op: t.hidden ? 0 : +getComputedStyle(t).opacity, text: t.textContent ?? '' })
          if (performance.now() - t0 < 700) requestAnimationFrame(tick)
          else done(out)
        }
        requestAnimationFrame(tick)
      }),
  )
  const blank = frames.filter((f) => f.op > 0.01 && f.text === '')
  expect(blank, 'frames where the fading tip had lost its words').toEqual([])
  // the last fade (from 320 ms, 120 ms long) runs to its end: it is not cut off by the first hide's clean-up at 370 ms
  expect(frames.some((f) => f.t > 385 && f.t < 440 && f.op > 0.01 && f.text !== '')).toBe(true)
})

test('Esc hides a focused button\'s tip and still does what Esc does', async ({ page }) => {
  await open(page, 'light')
  await expect(page.locator('.work')).not.toHaveClass(/closed/)
  await page.keyboard.press('Shift+Tab')
  await page.locator('.cc-pct').focus()
  const tip = page.locator('#plm-vtip')
  await expect(tip).toHaveClass(/\bon\b/)
  await page.keyboard.press('Escape')
  await expect(tip).toBeHidden()
  // nothing else was open: Esc closed the inspector, as it does without a tip
  await expect(page.locator('.work')).toHaveClass(/closed/)
})

test('Esc hides the tip even when what Esc does keeps the focus where it is (restoring a maximised inspector)', async ({ page }) => {
  await open(page, 'light')
  await page.locator('.ih-max').click()
  await expect(page.locator('.ih-max')).toHaveAttribute('aria-pressed', 'true')
  await page.mouse.move(2, 2)
  await page.keyboard.press('Shift+Tab')
  await page.locator('.ih-max').focus()
  const tip = page.locator('#plm-vtip')
  await expect(tip).toHaveClass(/\bon\b/)
  await page.keyboard.press('Escape')
  // Esc restored the inspector (its usual first step) and focus stayed on the button
  await expect(page.locator('.ih-max')).toHaveAttribute('aria-pressed', 'false')
  await expect(page.locator('.ih-max')).toBeFocused()
  await expect(tip).toBeHidden()
})
