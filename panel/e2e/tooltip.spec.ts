import type { Locator, Page } from '@playwright/test'
import { expect, openPanel, test } from './helpers'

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
            const tx = document.querySelector('.p-tooltip .p-tooltip-text')
            if (tx) {
              const root = getComputedStyle(tx.parentElement!)
              const m = new DOMMatrixReadOnly(getComputedStyle(tx).transform)
              out.push({ t: performance.now() - t0, op: +root.opacity * +getComputedStyle(tx).opacity, dy: m.f })
            }
            if (performance.now() - t0 < 1500 && !(out.length && out.at(-1)!.op === 1 && out.length > 3)) requestAnimationFrame(tick)
            else done(out)
          }
          requestAnimationFrame(tick)
        }),
    )
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 3 })
    const frames = await rec
    const tip = page.locator('.p-tooltip .p-tooltip-text')
    await expect(tip).toBeVisible()
    expectDemoLook(await look(tip))
    // the key is a chip
    await expect(tip.locator('kbd')).toHaveText('Esc')
    // no arrow
    expect(await page.locator('.p-tooltip .p-tooltip-arrow').evaluate((e) => getComputedStyle(e).display)).toBe('none')
    // the fade: from the first visible frame to full in about 120 ms, sliding 3 px into place
    const shown = frames.filter((f) => f.op > 0)
    expect(shown.length).toBeGreaterThan(1)
    const full = shown.find((f) => f.op >= 0.999)!
    expect(full.t - shown[0].t).toBeLessThan(170)
    expect(full.t - shown[0].t).toBeGreaterThan(60)
    expect(Math.abs(shown[0].dy)).toBeGreaterThan(0.5)
    expect(Math.abs(shown[0].dy)).toBeLessThanOrEqual(3)
    expect(full.dy).toBe(0)
  })
}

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
