import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, openPanel, test } from './helpers'

// A state node with an incident shows a ❗ as of the step shown: red while an incident on it is open (so on
// the incident's own step), a green ✓ from the step the run went on at. The ❗ is a button of its own: it takes the timeline to the step of the state's newest incident
// (the inspector shows that step; the incident's details slide out only from its alert's toggle). The node
// body is a plain node; no red outline, nothing "stalled".
// The toy run's incident (#6, an unknown screen) follows `menu`.

interface Rect {
  x: number
  y: number
  width: number
  height: number
}
interface Hook {
  nodeRect(key: string): Rect | null
  busy(): boolean
  badge(key: string): (Rect & { kind: 'bad' | 'ok'; hover: boolean }) | null
  tipText(): string | null
  selected(): string[]
  view(): { s: number; tx: number; ty: number }
}
type W = { __plm: { canvas: Hook } }
const cv = (p: Page) => ({
  nodeRect: (k: string) => p.evaluate((key) => (window as unknown as W).__plm.canvas.nodeRect(key), k),
  badge: (k: string) => p.evaluate((key) => (window as unknown as W).__plm.canvas.badge(key), k),
  tip: () => p.evaluate(() => (window as unknown as W).__plm.canvas.tipText()),
  selected: () => p.evaluate(() => (window as unknown as W).__plm.canvas.selected()),
  view: () => p.evaluate(() => (window as unknown as W).__plm.canvas.view()),
})
const settle = (p: Page) => p.waitForFunction(() => !(window as unknown as W).__plm.canvas.busy())
const slider = (p: Page) => p.locator('[data-region="timeline"] [role="slider"]')
const head = (p: Page) => p.locator('.ih-t')

/** the checked-in copy of the served toy run, its incident open or recovered */
async function serve(page: Page, recovered: boolean) {
  await page.route('**/api/ui/run*', async (route) => {
    const j = JSON.parse(readFileSync(new URL('../src/api/__fixtures__/toy-run.json', import.meta.url), 'utf-8'))
    j.run.incidents[0].recovered = recovered
    // it went on at the next step
    if (recovered) Object.assign(j.run.steps[7], { seq: 7, status: 'running', pause: null, rules: [] })
    await route.fulfill({ json: j })
  })
}

async function open(page: Page, opts: { recovered?: boolean; width?: number; theme?: 'light' | 'dark' } = {}) {
  await serve(page, opts.recovered ?? false)
  await openPanel(page, { width: opts.width ?? 1400, theme: opts.theme ?? 'light', scenario: 'toy', e2e: true })
  await expect(page.locator('.work.ready')).toBeVisible()
  await page.waitForFunction(() => !!(window as unknown as W).__plm?.canvas?.nodeRect('s:menu'))
  await expect(slider(page)).toHaveAttribute('aria-valuenow', '7')
  await settle(page)
}

/** the canvas pixels (rgb) at client points */
const pixels = (p: Page, pts: [number, number][]) =>
  p.evaluate((pts) => {
    const c = document.querySelector<HTMLCanvasElement>('canvas.gc-cv')!
    const b = c.getBoundingClientRect()
    const k = c.width / b.width
    const ctx = c.getContext('2d')!
    return pts.map(([x, y]) => {
      const d = ctx.getImageData(Math.floor((x - b.left) * k), Math.floor((y - b.top) * k), 1, 1).data
      return [d[0], d[1], d[2]]
    })
  }, pts)
const red = (px: number[]) => px[0] > px[1] + 70 && px[0] > px[2] + 60
const green = (px: number[]) => px[1] > px[0] + 25 && px[1] > px[2] + 12
const center = (r: Rect): [number, number] => [r.x + r.width / 2, r.y + r.height / 2]
/** whether any pixel 1 to 3 screen px out of the node's left edge (where an outline would be) matches */
async function ring(page: Page, key: string, test: (px: number[]) => boolean) {
  const r = (await cv(page).nodeRect(key))!
  const cy = r.y + r.height / 2
  return (await pixels(page, [1, 2, 3].map((d) => [r.x - d, cy] as [number, number]))).some(test)
}
/** whether the badge's own pixels (its centre) are of the colour */
async function badgeIs(page: Page, key: string, test: (px: number[]) => boolean) {
  const b = (await cv(page).badge(key))!
  const [x, y] = center(b)
  // the disc is 6.5 graph px wide each side of its centre; sample its left edge, clear of the white mark
  return (await pixels(page, [[x - 5, y]])).some(test)
}
async function clickBody(page: Page, key: string) {
  const r = (await cv(page).nodeRect(key))!
  await page.mouse.click(r.x + r.width / 2, r.y + r.height * 0.6)
}
/** the timeline stands on the incident's step and the inspector shows that step: no view of its own, nothing selected, the details still shut */
async function expectOnItsStep(page: Page) {
  await expect(slider(page)).toHaveAttribute('aria-valuenow', '6')
  await expect(head(page)).toHaveText('#6')
  await expect(page.locator('.ih-sub')).toHaveText(/^unknown( screen)? · /)
  await expect(page.locator('[data-region="inspector"] .alert .inc-rep')).toHaveAttribute('aria-pressed', 'false')
  await expect(page.locator('#incident-flyout')).not.toHaveClass(/\bon\b/)
  expect(await cv(page).selected()).toEqual([])
}

for (const theme of ['light', 'dark'] as const)
  test(`${theme}: a node with an open incident has a red ❗ and no red outline`, async ({ page }) => {
    await open(page, { theme })
    expect((await cv(page).badge('s:menu'))!.kind).toBe('bad')
    expect(await badgeIs(page, 's:menu', red)).toBe(true)
    expect(await ring(page, 's:menu', red)).toBe(false)
    // a node with no incident has no ❗
    expect(await cv(page).badge('s:list')).toBeNull()
  })

test('the node body is a plain node: a click selects the state and the inspector shows its step, not the incident', async ({ page }) => {
  await open(page)
  await clickBody(page, 's:menu')
  await expect(head(page)).toHaveText('menu')
  expect(await cv(page).selected()).toEqual(['state:menu'])
  await expect(slider(page)).toHaveAttribute('aria-valuenow', '7')
})

test('the ❗ goes to the incident: the timeline on its step, the inspector on that step', async ({ page }) => {
  await open(page)
  const [x, y] = center((await cv(page).badge('s:menu'))!)
  await page.mouse.click(x, y)
  await expectOnItsStep(page)
})

test('a recovered incident is a green ✓ after it, and a red ❗ on its own step, which says where it recovered', async ({ page }) => {
  await open(page, { recovered: true })
  expect((await cv(page).badge('s:menu'))!.kind).toBe('ok')
  expect(await badgeIs(page, 's:menu', green)).toBe(true)
  expect(await ring(page, 's:menu', red)).toBe(false)
  const [x, y] = center((await cv(page).badge('s:menu'))!)
  await page.mouse.move(x, y, { steps: 3 })
  await expect.poll(() => cv(page).tip()).toContain('later recovered at #7')
  await page.mouse.click(x, y)
  await expectOnItsStep(page)
  await expect.poll(async () => (await cv(page).badge('s:menu'))!.kind).toBe('bad')
  // its alert points on to the step the run went on at
  const back = page.locator('[data-region="inspector"] .alert .alert-back')
  await expect(back).toHaveText('later recovered at #7')
  await back.click()
  await expect(slider(page)).toHaveAttribute('aria-valuenow', '7')
  await expect(page.locator('[data-region="inspector"] .alert')).toHaveCount(0)
  await expect.poll(async () => (await cv(page).badge('s:menu'))!.kind).toBe('ok')
})

test('an open incident\'s step does not speak of recovering', async ({ page }) => {
  await open(page)
  const [x, y] = center((await cv(page).badge('s:menu'))!)
  await page.mouse.click(x, y)
  await expectOnItsStep(page)
  await expect(page.locator('.alert-back')).toHaveCount(0)
})

for (const width of [600, 750])
  test(`${width} px: the ❗ is the ⤵'s size, lights under the pointer and goes to the incident from its corner`, async ({ page }) => {
    await open(page, { width })
    const b = (await cv(page).badge('s:menu'))!
    const { s } = await cv(page).view()
    // the ⤵'s 22-unit square, at the canvas's zoom
    expect(b.width).toBeCloseTo(22 * s, 0)
    expect(b.hover).toBe(false)
    // the corners of the area count, not only its middle
    await page.mouse.move(b.x + 1.5, b.y + 1.5, { steps: 3 })
    await expect.poll(async () => (await cv(page).badge('s:menu'))!.hover).toBe(true)
    await page.mouse.move(b.x - 6, b.y + b.height / 2, { steps: 3 })
    await expect.poll(async () => (await cv(page).badge('s:menu'))!.hover).toBe(false)
    await page.mouse.click(b.x + 1.5, b.y + b.height - 1.5)
    await expectOnItsStep(page)
  })

test('zoomed out, the ❗ shrinks with its node, as the ⤵ does (a fixed screen size would tower over the title)', async ({ page }) => {
  await open(page)
  const n0 = (await cv(page).nodeRect('s:menu'))!
  const b0 = (await cv(page).badge('s:menu'))!
  await page.mouse.move(n0.x + n0.width / 2, n0.y + n0.height / 2)
  await page.mouse.wheel(0, 300)
  const s0 = b0.width / n0.width
  await expect.poll(async () => (await cv(page).nodeRect('s:menu'))!.width).toBeLessThan(n0.width * 0.9)
  await settle(page)
  const n1 = (await cv(page).nodeRect('s:menu'))!
  const b1 = (await cv(page).badge('s:menu'))!
  expect(b1.width).toBeLessThan(b0.width)
  expect(b1.width / n1.width).toBeCloseTo(s0, 2)
})

test('the ❗ tip names the incident and where a click goes', async ({ page }) => {
  await open(page)
  const b = (await cv(page).badge('s:menu'))!
  await page.mouse.move(...center(b), { steps: 3 })
  await expect.poll(() => cv(page).tip()).toBe('Incident #6 · cannot tell the screen · click to go to its step')
})

test('the tip speaks the panel language', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('plm.locale', JSON.stringify('zh-TW')))
  await open(page)
  const b = (await cv(page).badge('s:menu'))!
  await page.mouse.move(...center(b), { steps: 3 })
  await expect.poll(() => cv(page).tip()).toBe('事故 #6 · 認不出畫面 · 點一下到那一步')
})

test('dragging a node by its ❗ moves it and goes nowhere', async ({ page }) => {
  await open(page)
  const before = (await cv(page).nodeRect('s:menu'))!
  const [x, y] = center((await cv(page).badge('s:menu'))!)
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 60, y + 40, { steps: 8 })
  await page.mouse.up()
  const after = (await cv(page).nodeRect('s:menu'))!
  expect(after.x).toBeGreaterThan(before.x + 40)
  await expect(slider(page)).toHaveAttribute('aria-valuenow', '7')
})

test('its ❗ pressed with the node where the inspector opens: the node is panned into sight as for a press on the node, and closing gives the view back', async ({ page }) => {
  await open(page)
  await page.locator('button.tb-insp').click()
  await expect(page.locator('.work')).toHaveClass(/\bclosed\b/)
  await page.waitForFunction(() => document.getAnimations().length === 0)
  await settle(page)
  const c = (await page.locator('canvas.gc-cv').boundingBox())!
  const r0 = (await cv(page).nodeRect('s:menu'))!
  const [x, y] = [c.x + 200, c.y + c.height - 30]
  await page.keyboard.down(' ')
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + c.x + c.width - 20 - (r0.x + r0.width), y, { steps: 6 })
  await page.mouse.up()
  await page.keyboard.up(' ')
  await settle(page)
  const before = (await cv(page).nodeRect('s:menu'))!
  const v = await cv(page).view()
  await page.mouse.click(...center((await cv(page).badge('s:menu'))!))
  await expectOnItsStep(page)
  await page.waitForFunction(() => document.getAnimations().length === 0)
  await settle(page)
  const now = (await page.locator('canvas.gc-cv').boundingBox())!
  const r = (await cv(page).nodeRect('s:menu'))!
  expect(now.width).toBeLessThan(c.width - 200)
  expect(r.x + r.width).toBeLessThanOrEqual(now.x + now.width)
  expect((await cv(page).view()).s).toBeCloseTo(v.s, 3)
  await page.locator('button.tb-insp').click()
  await page.waitForFunction(() => document.getAnimations().length === 0)
  await settle(page)
  expect(Math.abs((await cv(page).nodeRect('s:menu'))!.x - before.x)).toBeLessThan(1.5)
})

for (const dock of ['right', 'left', 'bottom'] as const)
  test(`docked ${dock}: the report pulled out over the incident's node pans it clear; shutting the report goes back, and closing the inspector too`, async ({ page }) => {
    await page.addInitScript((d) => {
      localStorage.setItem('plm.layout', JSON.stringify({ inspectorOpen: true, preferredDock: d, sizes: { inspectorSide: 380, inspectorBottom: 290, frame: 240, log: 156 } }))
    }, dock)
    await open(page)
    const still = async () => {
      await page.waitForFunction(() => document.getAnimations().length === 0)
      await settle(page)
    }
    const node = async () => (await cv(page).nodeRect('s:menu'))!
    const box = async (s: string) => (await page.locator(s).boundingBox())!
    // the timeline brings the author to the incident's step: nothing is selected
    await slider(page).focus()
    await page.keyboard.press('ArrowLeft')
    await expect(slider(page)).toHaveAttribute('aria-valuenow', '6')
    // the node at the edge next to the inspector, in sight
    const c = await box('canvas.gc-cv')
    const r0 = await node()
    const dx = dock === 'right' ? c.x + c.width - 20 - (r0.x + r0.width) : dock === 'left' ? c.x + 20 - r0.x : 0
    const dy = dock === 'bottom' ? c.y + c.height - 20 - (r0.y + r0.height) : 0
    await page.keyboard.down(' ')
    const [x, y] = [c.x + c.width / 2, c.y + 60]
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + dx, y + dy, { steps: 6 })
    await page.mouse.up()
    await page.keyboard.up(' ')
    await still()
    const before = await node()
    const rep = page.locator('[data-region="inspector"] .alert .inc-rep')
    await rep.click()
    await expect(page.locator('#incident-flyout')).toHaveAttribute('data-fit', 'beside')
    await still()
    const f = await box('#incident-flyout')
    const r = await node()
    expect(r.width).toBeCloseTo(before.width, 0)
    if (dock === 'right') expect(r.x + r.width).toBeLessThanOrEqual(f.x)
    else if (dock === 'left') expect(r.x).toBeGreaterThanOrEqual(f.x + f.width)
    else {
      // (the node is taller than what the canvas keeps above the report: its title and ❗ are in sight)
      expect(before.y).toBeGreaterThan(f.y)
      expect(r.y).toBeGreaterThanOrEqual(c.y)
      expect(r.y + 40).toBeLessThanOrEqual(f.y)
    }
    // shut: back
    await rep.click()
    await still()
    const same = async (what: string) => {
      const n = await node()
      expect(Math.abs(n.x - before.x), what).toBeLessThan(1.5)
      expect(Math.abs(n.y - before.y), what).toBeLessThan(1.5)
    }
    await same('report shut')
    // out again, and the inspector closed with it: back too
    await rep.click()
    await still()
    await page.locator('button.tb-insp').click()
    await still()
    await same('inspector closed')
  })
