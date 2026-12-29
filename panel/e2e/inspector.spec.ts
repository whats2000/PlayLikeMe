import type { Locator, Page } from '@playwright/test'
import { expect, expectNoSidewaysScroll, openPanel, test } from './helpers'

const slider = (page: Page) => page.locator('[data-region="timeline"] .tl-track')
const LOAD = { timeout: 30_000 }
const insp = (page: Page) => page.locator('[data-region="inspector"]')
const viewer = (page: Page) => insp(page).locator('.fv')
const openRules = (page: Page) => insp(page).locator('.rules .ru.open .ru-name')
type W = { __plm: { canvas: { selected(): string[]; view(): { s: number } } } }

async function open(page: Page, opts: { width?: number; theme?: 'light' | 'dark'; run?: string } = {}) {
  await openPanel(page, { width: opts.width ?? 1200, theme: opts.theme ?? 'light', scenario: 'toy', run: opts.run ?? 'toy-0001', e2e: true })
  await expect(slider(page)).toHaveAttribute('aria-valuemax', /^[1-9]\d*$/, LOAD)
  await expect(page.locator('.work.ready')).toBeVisible()
}
/** go to step `i` from the timeline's keyboard */
async function stepTo(page: Page, i: number) {
  await slider(page).focus()
  await page.keyboard.press('Home')
  for (let k = 0; k < i; k++) await page.keyboard.press('ArrowRight')
  await expect(slider(page)).toHaveAttribute('aria-valuenow', String(i))
}
const rectOf = async (l: Locator) => (await l.boundingBox())!
const inside = (a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }) =>
  a.x >= b.x - 0.5 && a.y >= b.y - 0.5 && a.x + a.width <= b.x + b.width + 0.5 && a.y + a.height <= b.y + b.height + 0.5
/** the transform scale of the viewer's stage */
const stageScale = (page: Page) =>
  viewer(page).locator('> .fv-stage').evaluate((e) => new DOMMatrix(getComputedStyle(e).transform).a)

test('scrubbing to the first fired step shows an expanded rule containing start', async ({ page }) => {
  await open(page)
  await stepTo(page, 0)
  await expect(openRules(page)).toHaveCount(1)
  await expect(insp(page).locator('.rules .ru.open')).toContainText('start')
  // the selection moved to the step's state: the header names it, the canvas ring is on it
  await expect(page.locator('.ih-t')).toHaveText('menu')
  // the line beside it is the step it shows and when, as the demo's header says it
  await expect(page.locator('.ih-sub')).toHaveText(/^#0 · [\d.]+s$/)
  expect(await page.evaluate(() => (window as unknown as W).__plm.canvas.selected())).toEqual(['state:menu'])
  // the next step: header, frame and rules change with no click
  await page.keyboard.press('ArrowRight')
  await expect(page.locator('.ih-t')).toHaveText('list')
  await expect(openRules(page)).toHaveText(['pick_row_1'])
  await expect(viewer(page).locator('> .fv-stage img')).toHaveAttribute('src', /9576c1c359dac51b\?max=\d+$/)
  await expect(viewer(page).locator('rect.bx')).toHaveCount(2)
})

test('after zooming the viewer twice, the box stays inside the image', async ({ page }) => {
  await open(page)
  await stepTo(page, 0)
  const box = viewer(page).locator('rect.bx').first()
  await expect(box).toBeVisible()
  const img = viewer(page).locator('> .fv-stage img')
  await expect.poll(async () => img.evaluate((e) => (e as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
  const s0 = await stageScale(page)
  for (let k = 0; k < 2; k++) {
    const b = await rectOf(box)
    // zoom at the box's top-left corner: what is under the pointer stays under it
    await page.mouse.move(b.x, b.y)
    await page.mouse.wheel(0, -240)
    await expect.poll(() => stageScale(page)).toBeGreaterThan(s0 * (k + 1.2))
    const a = await rectOf(box)
    expect(Math.abs(a.x - b.x)).toBeLessThanOrEqual(1.5)
    expect(Math.abs(a.y - b.y)).toBeLessThanOrEqual(1.5)
    expect(inside(a, await rectOf(img))).toBe(true)
  }
  // zoomed: the percentage shows; the zoom is kept on the next step
  await expect(viewer(page).locator('.fv-zoom')).toBeVisible()
  const zoomed = await stageScale(page)
  await slider(page).focus()
  await page.keyboard.press('ArrowRight')
  await expect(page.locator('.ih-t')).toHaveText('list')
  expect(await stageScale(page)).toBeCloseTo(zoomed, 5)
  // a double-click fits again (and does not maximise the inspector)
  await viewer(page).dblclick()
  await expect.poll(() => stageScale(page)).toBeCloseTo(s0, 3)
  await expect(page.locator('.work.max')).toHaveCount(0)
})

test('the viewer pans by dragging, zooms with + - 0, and the wheel never moves the canvas', async ({ page }) => {
  await open(page)
  await stepTo(page, 0)
  const canvasView = () => page.evaluate(() => (window as unknown as W).__plm.canvas.view())
  const before = await canvasView()
  const v = await rectOf(viewer(page))
  await page.mouse.move(v.x + v.width / 2, v.y + v.height / 2)
  await page.mouse.wheel(0, -200)
  expect(await canvasView()).toEqual(before)
  const img = viewer(page).locator('> .fv-stage img')
  const i0 = await rectOf(img)
  await page.mouse.down()
  await page.mouse.move(v.x + v.width / 2 + 30, v.y + v.height / 2 + 12, { steps: 4 })
  await page.mouse.up()
  const i1 = await rectOf(img)
  expect(i1.x - i0.x).toBeCloseTo(30, 0)
  expect(i1.y - i0.y).toBeCloseTo(12, 0)
  // the drag neither selected anything nor dragged the dock
  await expect(page.locator('.dock-drop')).toHaveCount(0)
  await viewer(page).focus()
  const s = await stageScale(page)
  await page.keyboard.press('+')
  await expect.poll(() => stageScale(page)).toBeCloseTo(s * 1.25, 3)
  await page.keyboard.press('-')
  await expect.poll(() => stageScale(page)).toBeCloseTo(s, 3)
  await page.keyboard.press('0')
  await expect(viewer(page)).not.toHaveClass(/zoomed/)
  // the percentage fits too
  await page.mouse.wheel(0, -200)
  await expect(viewer(page)).toHaveClass(/zoomed/)
  await viewer(page).locator('.fv-zoom').click()
  await expect(viewer(page)).not.toHaveClass(/zoomed/)
})

test('one rule open at a time; the clicked row stays where it was', async ({ page }) => {
  await open(page)
  await stepTo(page, 1)
  const row = (name: string) => insp(page).locator('.ru', { has: page.locator('.ru-name', { hasText: new RegExp(`^${name}$`) }) })
  // blocked reads "blocked at N", grey
  await expect(row('pick_row_0').locator('.ru-verdict')).toHaveText('blocked at 2')
  const y0 = (await rectOf(row('pick_row_0').locator('.rh'))).y
  await row('pick_row_0').locator('.rh').click()
  await expect(openRules(page)).toHaveText(['pick_row_0'])
  await page.waitForTimeout(400)
  expect(Math.abs((await rectOf(row('pick_row_0').locator('.rh'))).y - y0)).toBeLessThanOrEqual(2)
  // its condition reads value · need
  await expect(row('pick_row_0').locator('.cd').nth(1)).toContainText('12 · need >= 50')
  // a condition with a region opens its evidence: only its box
  await row('pick_row_0').locator('.cd').first().click()
  await expect(viewer(page).locator('rect.bx')).toHaveCount(1)
  // the step changes: back to the rule that fired there
  await slider(page).focus()
  await page.keyboard.press('ArrowLeft')
  await expect(openRules(page)).toHaveText(['start'])
})

test('a cleared step shows the recorded frame faint; a step that never had one a placeholder', async ({ page }) => {
  await open(page, { run: 'toy-0002' })
  await stepTo(page, 0)
  // nothing is selected on an unknown first step? the run shows the step; either way the frame says why
  await expect(viewer(page).locator('.fv-note')).toHaveText('No frame')
  await expect(viewer(page).locator('> .fv-stage img')).toHaveCount(0)
  await expect(viewer(page).locator('.fv-zoom')).toHaveCount(0)
  await page.keyboard.press('ArrowRight')
  await expect(viewer(page).locator('.fv-note')).toHaveText('Cleared')
  await expect(viewer(page)).toHaveClass(/faint/)
  await expect(viewer(page).locator('rect.bx')).toHaveCount(0)
  await expect(viewer(page).locator('.fv-zoom')).toHaveCount(0)
  // it cannot zoom
  // the frame is fitted a moment after the step's words show: its scale is read once it stands still
  let s: number | null = null
  if (await viewer(page).locator('> .fv-stage').count())
    await expect
      .poll(async () => {
        const last = s
        s = await stageScale(page)
        return s === last
      })
      .toBe(true)
  const v = await rectOf(viewer(page))
  await page.mouse.move(v.x + v.width / 2, v.y + v.height / 2)
  await page.mouse.wheel(0, -300)
  if (s !== null) expect(await stageScale(page)).toBeCloseTo(s, 5)
})

test("the frame's lower edge is a sash; its height is remembered", async ({ page }) => {
  await open(page)
  await stepTo(page, 0)
  const sash = insp(page).locator('.fv-sash')
  const h0 = (await rectOf(viewer(page))).height
  const sb = await rectOf(sash)
  await page.mouse.move(sb.x + sb.width / 2, sb.y + sb.height / 2)
  await page.mouse.down()
  await page.mouse.move(sb.x + sb.width / 2, sb.y + sb.height / 2 - 60, { steps: 5 })
  await page.mouse.up()
  await expect.poll(async () => (await rectOf(viewer(page))).height).toBeCloseTo(h0 - 60, 0)
  await page.reload()
  await expect(slider(page)).toHaveAttribute('aria-valuemax', /^[1-9]\d*$/, LOAD)
  await expect.poll(async () => (await rectOf(viewer(page))).height).toBeCloseTo(h0 - 60, 0)
})

test('the pen beside parameters is locked and says why', async ({ page }) => {
  await open(page)
  await stepTo(page, 0)
  const pen = insp(page).locator('button.pen').first()
  await expect(pen).toHaveAttribute('aria-disabled', 'true')
  await expect(pen).toHaveAttribute('aria-description', 'Editing comes in the next stage (view only for now)')
  // aria-disabled: Playwright would wait for it to be enabled; a person can still click it
  await pen.click({ force: true })
  await expect(page.locator('.p-toast-message')).toContainText('Editing comes in the next stage')
})

test('an incident row in the run view takes the timeline to its step: no view of its own opens, the step shows its reason, frame and rules', async ({ page }) => {
  // the run opens on its last step (the stop marker), where the run view lists its incidents
  await open(page)
  await expect(slider(page)).toHaveAttribute('aria-valuenow', '7')
  await insp(page).locator('button.row', { hasText: '#6' }).click()
  await expect(slider(page)).toHaveAttribute('aria-valuenow', '6')
  // an unknown screen: nothing selected, the step itself with why the run stopped
  await expect(page.locator('.ih-t')).toHaveText('#6')
  await expect(page.locator('.ih-sub')).toHaveText(/^unknown( screen)? · \S+$/)
  await expect(insp(page).locator('.alert')).toContainText('does not know')
  await expect(viewer(page).locator('> .fv-stage img')).toHaveAttribute('src', /^\/frames\/run\//)
  await expect(insp(page).locator('.rules .ru.open')).toHaveCount(1)
  // the details are out only when the alert's toggle says so
  await expect(page.locator('#incident-flyout')).not.toHaveClass(/\bon\b/)
})

test('340 px zh-TW: an incident\'s alert says the panel\'s words with its button under the text', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('plm.locale', JSON.stringify('zh-TW')))
  await open(page, { width: 340 })
  await stepTo(page, 6)
  const alert = insp(page).locator('.alert')
  const text = alert.locator('.alert-t')
  const btn = alert.locator('[data-a="debug"]')
  await expect(alert).toBeVisible()
  const said = (await text.textContent())!
  expect(said).toMatch(/[\u4e00-\u9fff]/)
  expect(said).not.toMatch(/[A-Za-z]{3,}/)
  const a = await rectOf(alert)
  const b = await rectOf(btn)
  const t = await rectOf(text)
  expect(inside(b, a)).toBe(true)
  expect(b.y).toBeGreaterThanOrEqual(t.y + t.height - 0.5)
  expect(b.height).toBeCloseTo(26, 0)
  expect(await alert.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true)
  await expectNoSidewaysScroll(page)
})

// a paused step's alert: the sentence in the panel language, the room to read it, the button inside
for (const width of [340, 600])
  test(`${width} px zh-TW: a paused step's alert reads in Chinese in at most 3 lines, with its button under the text`, async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('plm.locale', JSON.stringify('zh-TW')))
    await open(page, { width })
    await stepTo(page, 6)
    const alert = insp(page).locator('.alert')
    const text = alert.locator('.alert-t')
    const btn = alert.locator('[data-a="debug"]')
    await expect(alert).toBeVisible()
    // not the daemon's English sentence: the panel's words
    const said = (await text.textContent())!
    expect(said).toMatch(/[\u4e00-\u9fff]/)
    expect(said).not.toMatch(/[A-Za-z]{3,}/)
    // the served sentence, then the longest one the daemon has (a recovery that failed 8 times)
    const long = '遊戲顯示了這個腳本不認得的畫面，嘗試復原 8 次後仍未回到認得的畫面。'
    for (const sentence of [null, long]) {
      if (sentence) await text.evaluate((e, x) => (e.textContent = x), sentence)
      const m = await text.evaluate((e) => {
        const r = document.createRange()
        r.selectNodeContents(e)
        const lines = new Set([...r.getClientRects()].map((x) => Math.round(x.top)))
        return { lines: lines.size, width: e.getBoundingClientRect().width, em: parseFloat(getComputedStyle(e).fontSize) }
      })
      expect(m.lines).toBeLessThanOrEqual(3)
      const a = await rectOf(alert)
      const b = await rectOf(btn)
      const t = await rectOf(text)
      expect(inside(b, a)).toBe(true)
      expect(inside(t, a)).toBe(true)
      expect(b.height).toBeCloseTo(26, 0)
      // the text has the row beside the icon (never squeezed under 16em); the button is always on its
      // own line under it, its right edge on the alert's content edge
      expect(m.width).toBeGreaterThanOrEqual(m.em * 16 - 1)
      expect(b.y).toBeGreaterThanOrEqual(t.y + t.height - 0.5)
      const padR = await alert.evaluate((e) => parseFloat(getComputedStyle(e).paddingRight) + parseFloat(getComputedStyle(e).borderRightWidth))
      expect(Math.abs(b.x + b.width - (a.x + a.width - padR))).toBeLessThanOrEqual(1)
      // nothing overflows: the alert holds its content, the page does not scroll sideways
      expect(await alert.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true)
      await expectNoSidewaysScroll(page)
      test.info().annotations.push({ type: 'measured', description: JSON.stringify({ width, sentence: sentence ? 'long' : 'served', lines: m.lines, textW: Math.round(m.width), alert: [Math.round(a.width), Math.round(a.height)], button: [Math.round(b.x - a.x), Math.round(b.y - a.y)] }) })
    }
  })

for (const theme of ['light', 'dark'] as const)
  test(`400 px ${theme}: the inspector content fits with no sideways scroll`, async ({ page }) => {
    await open(page, { width: 400, theme })
    await stepTo(page, 1)
    await expect(openRules(page)).toHaveText(['pick_row_1'])
    await expectNoSidewaysScroll(page)
    const ib = await rectOf(insp(page))
    const v = await rectOf(viewer(page))
    expect(v.x).toBeGreaterThanOrEqual(ib.x)
    expect(v.x + v.width).toBeLessThanOrEqual(ib.x + ib.width + 0.5)
  })

test('a closed inspector asks no frames while scrubbing; an open one asks them at its own size', async ({ page }) => {
  await open(page)
  await page.getByRole('button', { name: /^Close/ }).click()
  await expect(page.locator('.work')).toHaveClass(/closed/)
  await expect(insp(page).locator('.ib')).toHaveCount(0)
  // the canvas's thumbnails are its own (max=640); anything else would be the inspector's
  const asked: string[] = []
  page.on('request', (r) => {
    const u = new URL(r.url())
    if (u.pathname.startsWith('/frames/') && u.searchParams.get('max') !== '640') asked.push(u.pathname + u.search)
  })
  await stepTo(page, 6)
  await stepTo(page, 2)
  await page.waitForTimeout(400)
  expect(asked).toEqual([])

  // open: at fit the frame is asked scaled to the viewer
  await page.locator('.tb-insp').click()
  await expect(page.locator('.work')).not.toHaveClass(/closed/)
  await stepTo(page, 0)
  const img = viewer(page).locator('> .fv-stage img')
  await expect(img).toHaveAttribute('src', /\?max=\d+$/)
  const box = await rectOf(viewer(page))
  const dpr = await page.evaluate(() => devicePixelRatio)
  const max = Number(new URL((await img.getAttribute('src'))!, 'http://x').searchParams.get('max'))
  expect(max).toBeGreaterThanOrEqual(Math.max(box.width, box.height) * dpr - 1)
  // zoomed past the fit, the full frame comes once the view settles
  const b = await rectOf(viewer(page))
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
  await page.mouse.wheel(0, -400)
  await expect(img).toHaveAttribute('src', /^\/frames\/[^?]+$/)
})

test('an evidence focus loads the full frame once it settles', async ({ page }) => {
  await open(page)
  await stepTo(page, 1)
  const img = viewer(page).locator('> .fv-stage img')
  await expect(img).toHaveAttribute('src', /\?max=\d+$/)
  const row = insp(page).locator('.ru', { has: page.locator('.ru-name', { hasText: /^pick_row_1$/ }) })
  await row.locator('.cd').first().click()
  await expect(viewer(page).locator('rect.bx')).toHaveCount(1)
  await expect(img).toHaveAttribute('src', /^\/frames\/[^?]+$/)
})

test('a rule and evidence opened, closed, another step, reopened: the deciding rule, all boxes', async ({ page }) => {
  await open(page)
  await stepTo(page, 1)
  const row = (name: string) => insp(page).locator('.ru', { has: page.locator('.ru-name', { hasText: new RegExp(`^${name}$`) }) })
  await row('pick_row_0').locator('.rh').click()
  await row('pick_row_0').locator('.cd').first().click()
  await expect(viewer(page).locator('rect.bx')).toHaveCount(1)
  await page.getByRole('button', { name: /^Close/ }).click()
  await expect(page.locator('.work')).toHaveClass(/closed/)
  await expect(insp(page).locator('.ib')).toHaveCount(0)
  await stepTo(page, 0)
  await page.locator('.tb-insp').click()
  await expect(openRules(page)).toHaveText(['start'])
  await expect(insp(page).locator('.cd.on')).toHaveCount(0)
})

// The demo's header for a state: its kind's icon, the name, the dwell in muted small text, an
// outlined Enter button (icon + word, 26 px, 6 px corners, the strong border on the card colour),
// then ⋯ ⤢ ✕ as plain 28 px buttons, 6 px after Enter.
for (const theme of ['light', 'dark'] as const)
  test(`${theme}: a state's header has the demo's icon, dwell and outlined Enter`, async ({ page }) => {
    await open(page, { theme, width: 750 }) // wide enough for Enter's word
    await stepTo(page, 0)
    await expect(page.locator('.ih-t')).toHaveText('menu')
    const css = (sel: string) =>
      page.locator(sel).evaluate((e) => {
        const c = getComputedStyle(e)
        const r = e.getBoundingClientRect()
        const root = getComputedStyle(document.documentElement)
        const probe = document.createElement('i')
        document.body.append(probe)
        const col = (v: string) => ((probe.style.color = root.getPropertyValue(v)), getComputedStyle(probe).color)
        const vars = { fg: col('--fg'), muted: col('--muted'), strong: col('--border-strong'), card: col('--card') }
        probe.remove()
        return { x: r.x, y: r.y, w: r.width, h: r.height, size: c.fontSize, weight: c.fontWeight, color: c.color, bg: c.backgroundColor, border: c.border, radius: c.borderRadius, pad: c.padding, gap: c.gap, stroke: c.stroke, sw: c.strokeWidth, vars }
      })
    const ih = await css('.ih')
    const ic = await css('.ih .ih-ic svg')
    expect([ic.w, ic.h]).toEqual([16, 16])
    expect(ic.x - ih.x).toBeCloseTo(10, 0)
    expect(ic.stroke).toBe(ic.vars.muted)
    const title = await css('.ih-t')
    expect(title.size).toBe('13px')
    expect(title.weight).toBe('600')
    expect(title.x - (ic.x + ic.w)).toBeCloseTo(6, 0)
    const sub = await css('.ih-sub')
    expect(sub.size).toBe('12px')
    // a long line gives way before the name does; the name's digits line up
    const flex = await page.evaluate(() => {
      const c = (s: string) => getComputedStyle(document.querySelector(s)!)
      return { t: c('.ih-t').flexShrink, sub: c('.ih-sub').flexShrink, num: c('.ih-t').fontVariantNumeric }
    })
    expect(Number(flex.sub)).toBeGreaterThan(Number(flex.t))
    expect(flex.num).toBe('tabular-nums')
    expect(sub.color).toBe(sub.vars.muted)
    const enter = await css('.ih-enter')
    // Enter is its icon alone, as the plain buttons after it (owner, 2026-12-27)
    expect([enter.w, enter.h]).toEqual([28, 28])
    expect(enter.color).toBe(enter.vars.muted)
    const eic = await css('.ih-enter svg')
    expect([eic.w, eic.h]).toEqual([16, 16])
    await expect(page.locator('.ih-enter')).toHaveAccessibleName('Enter')
    const more = await css('.ih-more')
    expect(more.x - (enter.x + enter.w)).toBeCloseTo(2, 0)
    expect([more.w, more.h]).toEqual([28, 28])
    expect(more.color).toBe(more.vars.muted)
    // still enters
    await page.locator('.ih-enter').click()
    await expect(page.locator('.bc-state')).toHaveText('menu')
  })

// The demo's zoom chip at the viewer's top-right: a fit icon before the percentage, 28 px high,
// 6 px sides, 4 px gap, muted 11.5 px text on the side colour; a click fits the frame.
for (const theme of ['light', 'dark'] as const)
  test(`${theme}: the viewer's zoom chip shows the fit icon before the percentage`, async ({ page }) => {
    await open(page, { theme })
    await stepTo(page, 0)
    const fv = viewer(page)
    const img = fv.locator('> .fv-stage img')
    await expect.poll(async () => img.evaluate((e) => (e as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
    const f = await rectOf(fv)
    await page.mouse.move(f.x + f.width / 2, f.y + f.height / 2)
    const chip = fv.locator('.fv-zoom')
    await expect(chip).toHaveCSS('opacity', '1')
    const css = await chip.evaluate((e) => {
      const c = getComputedStyle(e)
      const r = e.getBoundingClientRect()
      const svg = e.querySelector('svg')
      const sr = svg?.getBoundingClientRect()
      const txt = e.querySelector('span')
      const root = getComputedStyle(document.documentElement)
      const probe = document.createElement('i')
      document.body.append(probe)
      probe.style.color = root.getPropertyValue('--muted')
      const muted = getComputedStyle(probe).color
      probe.style.color = `color-mix(in srgb, ${root.getPropertyValue('--side')} 85%, transparent)`
      const side = getComputedStyle(probe).color
      probe.remove()
      return {
        r: { x: r.x, y: r.y, w: r.width, h: r.height },
        svg: sr ? { x: sr.x, w: sr.width, h: sr.height, stroke: getComputedStyle(svg!).stroke, sw: getComputedStyle(svg!).strokeWidth } : null,
        txt: txt ? { x: txt.getBoundingClientRect().x, text: txt.textContent } : null,
        pad: c.padding, gap: c.gap, size: c.fontSize, color: c.color, bg: c.backgroundColor, radius: c.borderRadius, muted, side,
      }
    })
    expect(css.svg).not.toBeNull()
    expect([css.svg!.w, css.svg!.h]).toEqual([14, 14])
    expect(css.svg!.stroke).toBe(css.muted)
    expect(css.svg!.x - css.r.x).toBeCloseTo(6, 0)
    expect(css.txt!.text).toMatch(/^\d+%$/)
    expect(css.txt!.x - (css.svg!.x + css.svg!.w)).toBeCloseTo(4, 0)
    expect(css.r.h).toBe(28)
    expect(css.pad).toBe('0px 6px')
    expect(css.size).toBe('11.5px')
    expect(css.color).toBe(css.muted)
    expect(css.bg).toBe(css.side)
    expect(css.radius).toBe('6px')
    // at the top-right, 4 px in
    expect(f.x + f.width - (css.r.x + css.r.w)).toBeLessThanOrEqual(6)
    expect(css.r.y - f.y).toBeLessThanOrEqual(6)
    // a click still fits: zoom in, click, back to the fitted scale
    const s0 = await stageScale(page)
    await page.mouse.wheel(0, -240)
    await expect.poll(() => stageScale(page)).toBeGreaterThan(s0 * 1.2)
    await chip.click()
    await expect.poll(() => stageScale(page)).toBeCloseTo(s0, 2)
  })

// plm2-inspector-step: the demo's list and header, in the product
test('a scrub: the header says which step, the rules are grouped by lane, the fired one says where it led', async ({ page }) => {
  await open(page, { width: 750 })
  await stepTo(page, 1)
  await expect(page.locator('.ih-t')).toHaveText('list')
  await expect(page.locator('.ih-sub')).toHaveText(/^#1 · \S+ since start$/)
  // the dwell is its tip
  await page.locator('.ih-sub').hover()
  // (the timeline's own tip may still be fading out)
  await expect(page.locator('.plm-tip').filter({ hasText: /^stayed \S+$/ })).toBeVisible()
  await expect(insp(page).locator('.rg')).toHaveText(['Any time', 'list'])
  await expect(insp(page).locator('.rules .ru.open .ru-verdict')).toHaveText('fired → result')
  // each label comes before its first rule: Any time, close_popup, list, pick_row_0 ...
  const order = await insp(page).locator('.rules > *').evaluateAll((els) =>
    els.map((e) => (e.classList.contains('rg') ? '## ' + e.textContent : (e.querySelector('.ru-name')?.textContent ?? ''))),
  )
  expect(order).toEqual(['## Any time', 'close_popup', '## list', 'pick_row_0', 'pick_row_1', 'pick_row_2'])
})

// what is used least goes into ⋯ in a narrow header: the ways in and out and × stay whole
test('at its narrowest the header keeps × and the level buttons, and ⋯ has the rest', async ({ page }) => {
  await open(page, { width: 1200 })
  await stepTo(page, 1)
  const head = page.locator('.ih')
  await expect(head.locator('.ih-max')).toBeVisible()
  await expect(head.locator('.jm-pick')).toBeVisible()
  // the canvas side of the sash dragged over to the right, past the narrowest
  const s = (await page.locator('.work > .sash').boundingBox())!
  await page.mouse.move(s.x + s.width / 2, s.y + 200)
  await page.mouse.down()
  await page.mouse.move(s.x + 300, s.y + 200, { steps: 8 })
  await page.mouse.up()
  await expect.poll(async () => (await head.boundingBox())!.width).toBeLessThan(280)
  await expect(head.locator('.ih-max')).toHaveCount(0)
  await expect(head.locator('.jm-pick')).toHaveCount(0)
  const h = (await head.boundingBox())!
  for (const b of ['.ih-back', '.ih-enter', '.ih-more', '.ih-close']) {
    const r = (await head.locator(b).boundingBox())!
    expect(r.width, b).toBe(28)
    expect(r.x + r.width, b).toBeLessThanOrEqual(h.x + h.width)
  }
  // 「這張其實是…」 opens its own menu under ⋯, and stays
  await head.locator('.ih-more').click()
  await page.getByRole('menuitem', { name: 'Actually this is…' }).click()
  await page.waitForTimeout(500)
  await expect(page.locator('.jm [role="menuitem"]')).toHaveCount(4)
  await page.keyboard.press('Escape')
  await expect(page.locator('.jm [role="menuitem"]')).toHaveCount(0)
  await head.locator('.ih-more').click()
  await page.getByRole('menuitem', { name: /^Maximise/ }).click()
  await expect(page.locator('.work')).toHaveClass(/max/)
  await expect(head.locator('.ih-max')).toBeVisible() // room again
})

// a header with no room for the whole line says it short, rather than cut it
for (const [locale, full, enter] of [
  ['en', /^#1 · \S+ since start$/, 'Enter'],
  ['zh-TW', /^#1 · 開始後 \S+$/, '進入'],
] as const)
  test(`${locale}: a state's header shows its whole line where it fits, else the short one`, async ({ page }) => {
    await page.addInitScript((l) => localStorage.setItem('plm.locale', JSON.stringify(l)), locale)
    await open(page, { width: 750 })
    await stepTo(page, 1)
    const sub = page.locator('.ih-sub')
    const uncut = () => sub.evaluate((e) => e.scrollWidth <= e.clientWidth)
    await expect(sub).toHaveText(full)
    for (const width of [400, 1200, 1000]) {
      await page.setViewportSize({ width, height: 800 })
      // (at 400 px the whole line has room in some languages)
      if (width > 400) await expect(sub).toHaveText(/^#1 · [\d.]+s$/)
      await expect.poll(uncut, { message: `${width} px` }).toBe(true) // the dock may still be changing sides
      await expect(page.getByRole('button', { name: enter, exact: true })).toBeVisible()
    }
    // the whole line and the dwell are the tip
    await sub.hover()
    await expect(page.locator('.plm-tip')).toHaveText(locale === 'en' ? /^#1 · \S+ since start · stayed \S+$/ : /^#1 · 開始後 \S+ · 停留 \S+$/)
    // room again: whole again
    await page.setViewportSize({ width: 750, height: 800 })
    await expect(sub).toHaveText(full)
  })

test('a rule with several conditions says whether all must hold or any one', async ({ page }) => {
  await open(page, { width: 750 })
  await stepTo(page, 1)
  await expect(insp(page).locator('.rules .ru.open .rb .op')).toHaveText('all must hold')
  // one condition: nothing to say
  await stepTo(page, 0)
  await expect(insp(page).locator('.rules .ru.open .cd')).toHaveCount(1)
  await expect(insp(page).locator('.rules .ru.open .op')).toHaveCount(0)
})

for (const width of [600, 750])
  test(`${width} px: a step with an incident shows its alert, 報告 and 除錯 under it, and the rules too`, async ({ page }) => {
    await open(page, { width })
    await stepTo(page, 6)
    const alert = insp(page).locator('.alert')
    await expect(alert).toBeVisible()
    const into = alert.locator('.inc-rep')
    await expect(into).toBeVisible()
    await expect(into).toHaveAttribute('aria-pressed', 'false')
    // the alert does not squeeze the rules to a sliver: a row and its first condition show
    await expect.poll(async () => (await insp(page).locator('.ib-sc').boundingBox())!.height).toBeGreaterThanOrEqual(75)
    await expect(insp(page).locator('.rules .ru.open .rh')).toBeInViewport()
    // one click: the incident's report comes out (here in the inspector's place), and the step stays put
    await into.click()
    await expect(into).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('#incident-flyout.on .rep-t').first()).toBeVisible()
    await expect(page.locator('.ih-t')).toHaveText('#6')
  })
