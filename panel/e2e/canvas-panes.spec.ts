// What a pane does to the canvas' view (the owner's rule): nothing is zoomed and no node is laid out
// again as the inspector opens, closes, changes side or is sized. The view pans only when the
// selected node is covered, and closing the inspector gives that pan back, unless the author has
// moved the view since.
import type { Page } from '@playwright/test'
import { closeInspector, cv, expect, isOpen, open, settle, test } from './checklist-kit'

const KEYS = ['s:menu', 's:list', 's:result'] as const
type Dock = 'left' | 'right' | 'bottom'
const canvasBox = async (p: Page) => (await p.locator('.gc-cv').boundingBox())!
const rects = async (p: Page) => Promise.all(KEYS.map(async (k) => (await cv(p).nodeRect(k))!))
const still = async (p: Page) => {
  await p.waitForFunction(() => document.getAnimations().length === 0)
  await settle(p)
}
const toggle = async (p: Page, on: boolean) => {
  await p.locator('button.tb-insp').click()
  await expect.poll(() => isOpen(p)).toBe(on)
  await still(p)
}
async function start(p: Page, dock: Dock) {
  await p.addInitScript((d) => {
    if (!localStorage.getItem('plm.layout'))
      localStorage.setItem('plm.layout', JSON.stringify({ inspectorOpen: false, preferredDock: d, sizes: { inspectorSide: 380, inspectorBottom: 290, frame: 240, log: 156 } }))
  }, dock)
  await open(p, 1200)
  await expect.poll(() => isOpen(p)).toBe(false)
  await still(p)
}
/** pan with Space held, from an empty corner */
async function pan(p: Page, dx: number, dy = 0) {
  const c = await canvasBox(p)
  const [x, y] = [c.x + c.width / 2, c.y + c.height - 30]
  await p.keyboard.down(' ')
  await p.mouse.move(x, y)
  await p.mouse.down()
  await p.mouse.move(x + dx, y + dy, { steps: 6 })
  await p.mouse.up()
  await p.keyboard.up(' ')
  await settle(p)
}
/** the author's own view with `result` close to the edge the inspector covers, then selected (the
 * click opens the inspector over it) */
async function covered(p: Page, dock: Dock) {
  const c = await canvasBox(p)
  const r = (await cv(p).nodeRect('s:result'))!
  const dx = dock === 'right' ? c.x + c.width - 20 - (r.x + r.width) : dock === 'left' ? c.x + 20 - r.x : 0
  const dy = dock === 'bottom' ? c.y + c.height - 20 - (r.y + r.height) : 0
  await pan(p, dx, dy)
  const before = await rects(p)
  const t = before[2]
  await p.mouse.click(t.x + t.width / 2, t.y + 14)
  await expect.poll(() => isOpen(p)).toBe(true)
  await still(p)
  return before
}
const samePlaces = (a: { x: number; y: number; width: number }[], b: typeof a, what: string) =>
  a.forEach((r, i) => {
    expect(Math.abs(r.x - b[i].x), `${what} x ${i}`).toBeLessThan(1.5)
    expect(Math.abs(r.y - b[i].y), `${what} y ${i}`).toBeLessThan(1.5)
    expect(Math.abs(r.width - b[i].width), `${what} width ${i}`).toBeLessThan(1)
  })

for (const dock of ['right', 'left', 'bottom'] as const) {
  test(`${dock}: nothing on the canvas moves as the inspector opens, is sized and closes, in the default view`, async ({ page }) => {
    await start(page, dock)
    const before = await rects(page)
    await toggle(page, true)
    samePlaces(await rects(page), before, 'open')
    const s = (await page.locator('.work > .sash').boundingBox())!
    const [x, y] = [s.x + s.width / 2, s.y + s.height / 2]
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + (dock === 'right' ? -100 : dock === 'left' ? 100 : 0), y - (dock === 'bottom' ? 100 : 0), { steps: 5 })
    await page.mouse.up()
    await page.waitForTimeout(400)
    await still(page)
    samePlaces(await rects(page), before, 'sized')
    await toggle(page, false)
    samePlaces(await rects(page), before, 'closed')
  })

  test(`${dock}: the covered node is panned into sight, not zoomed, and closing gives the view back`, async ({ page }) => {
    await start(page, dock)
    const before = await covered(page, dock)
    const c = await canvasBox(page)
    const r = (await cv(page).nodeRect('s:result'))!
    expect(r.width).toBeCloseTo(before[2].width, 0)
    expect(r.x).toBeGreaterThanOrEqual(c.x)
    expect(r.x + r.width).toBeLessThanOrEqual(c.x + c.width)
    expect(r.y + r.height).toBeLessThanOrEqual(c.y + c.height)
    expect(Math.hypot(r.x - before[2].x, r.y - before[2].y)).toBeGreaterThan(50)
    await closeInspector(page)
    await still(page)
    samePlaces(await rects(page), before, 'given back')
  })
}

test('a view the author moved stays where it is too when nothing selected is covered', async ({ page }) => {
  await start(page, 'right')
  await pan(page, -60)
  const before = await rects(page)
  await toggle(page, true)
  samePlaces(await rects(page), before, 'open')
  await toggle(page, false)
  samePlaces(await rects(page), before, 'closed')
})

test('moved again by the author while the inspector is out: closing leaves it there', async ({ page }) => {
  await start(page, 'right')
  await covered(page, 'right')
  await pan(page, 0, -40)
  const mine = await rects(page)
  await closeInspector(page)
  await still(page)
  samePlaces(await rects(page), mine, 'left alone')
})

test('a sash dragged over the selected node: it is brought back into sight once the drag rests, the zoom kept', async ({ page }) => {
  await start(page, 'right')
  const before = await covered(page, 'right')
  const sash = (await page.locator('.work > .sash').boundingBox())!
  await page.mouse.move(sash.x + 3, sash.y + 200)
  await page.mouse.down()
  await page.mouse.move(sash.x - 150, sash.y + 200, { steps: 5 })
  await page.mouse.up()
  await expect
    .poll(async () => {
      const c = await canvasBox(page)
      const r = (await cv(page).nodeRect('s:result'))!
      return r.x + r.width <= c.x + c.width
    })
    .toBe(true)
  await still(page)
  expect((await cv(page).nodeRect('s:result'))!.width).toBeCloseTo(before[2].width, 0)
  await closeInspector(page)
  await still(page)
  samePlaces(await rects(page), before, 'given back')
})

test('a click on a node in the default view: panned into sight if covered, and back to the fit on close', async ({ page }) => {
  await start(page, 'right')
  const before = await rects(page)
  const v0 = await cv(page).view()
  // the rightmost one: the inspector opens over it
  const r = [...before].sort((a, b) => b.x - a.x)[0]
  await page.mouse.click(r.x + r.width / 2, r.y + 14)
  await expect.poll(() => isOpen(page)).toBe(true)
  await still(page)
  const v1 = await cv(page).view()
  expect(v1.s).toBeCloseTo(v0.s, 3)
  expect(v1.tx).toBeLessThan(v0.tx - 5)
  await closeInspector(page)
  await still(page)
  samePlaces(await rects(page), before, 'given back')
  // and it still counts as fitted: the window's resize fits it again
  await page.setViewportSize({ width: 700, height: 800 })
  // (the canvas learns its new size a frame or so later, so "still" may come before the refit)
  await expect.poll(async () => (await cv(page).view()).s).toBeLessThan(v0.s - 0.01)
})
