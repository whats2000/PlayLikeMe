// Snapping only while Shift is held (owner, 2026-12-14, as ComfyUI does): a plain drag moves freely,
// with no guide; holding Shift during the drag snaps near a grid line and lights it, live, and
// pressing or releasing Shift mid-drag switches at once. Both levels, nodes and groups, one thing or
// a selection (a selection snaps as one: only the pressed thing's corner snaps, the rest follow it).
import type { Page } from '@playwright/test'
import { expect, openPanel, test } from './helpers'

interface Rect {
  x: number
  y: number
  width: number
  height: number
}
interface Hook {
  view(): { s: number; tx: number; ty: number }
  toGraph(x: number, y: number): [number, number]
  level(): string
  nodeRect(key: string): Rect | null
  groupTitle(key: string): Rect | null
  enterPoint(sid: string): [number, number] | null
  busy(): boolean
  selected(): string[]
  pos(key: string): [number, number] | null
  guides(): { x?: number; y?: number }[]
}
type W = { __plm: { canvas: Hook } }
const cv = (p: Page) => ({
  view: () => p.evaluate(() => (window as unknown as W).__plm.canvas.view()),
  toGraph: (x: number, y: number) => p.evaluate(([a, b]) => (window as unknown as W).__plm.canvas.toGraph(a, b), [x, y]),
  level: () => p.evaluate(() => (window as unknown as W).__plm.canvas.level()),
  nodeRect: (k: string) => p.evaluate((key) => (window as unknown as W).__plm.canvas.nodeRect(key), k),
  groupTitle: (k: string) => p.evaluate((key) => (window as unknown as W).__plm.canvas.groupTitle(key), k),
  enterPoint: (sid: string) => p.evaluate((s) => (window as unknown as W).__plm.canvas.enterPoint(s), sid),
  selected: () => p.evaluate(() => (window as unknown as W).__plm.canvas.selected()),
  pos: (k: string) => p.evaluate((key) => (window as unknown as W).__plm.canvas.pos(key), k),
  guides: () => p.evaluate(() => (window as unknown as W).__plm.canvas.guides()),
})
const settle = (p: Page) => p.waitForFunction(() => !(window as unknown as W).__plm.canvas.busy())

async function open(page: Page) {
  await openPanel(page, { width: 1400, theme: 'light', e2e: true })
  await expect(page.locator('.work.ready')).toBeVisible()
  await page.waitForFunction(() => !!(window as unknown as W).__plm?.canvas?.nodeRect('s:menu'))
  await settle(page)
}
async function enter(page: Page, sid: string) {
  const [x, y] = (await cv(page).enterPoint(sid))!
  await page.mouse.click(x, y)
  await expect.poll(() => cv(page).level()).toBe(`state:${sid}`)
  await settle(page)
}
/** a node's title bar, a little in from its left */
async function titleOf(page: Page, key: string) {
  const r = (await cv(page).nodeRect(key))!
  // clear of the title dot (it collapses the node), which reaches 30 px in at a zoom over 100 %
  return { x: r.x + r.width / 2, y: r.y + 8 }
}
async function groupBar(page: Page, key: string) {
  const r = (await cv(page).groupTitle(key))!
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
}
/** the graph x of a group's left edge */
async function groupLeft(page: Page, key: string) {
  const r = (await cv(page).groupTitle(key))!
  return (await cv(page).toGraph(r.x, r.y))[0]
}

/** distance (graph units) from x to the nearest 20-unit grid line */
const offGrid = (x: number) => Math.abs(x - Math.round(x / 20) * 20)

/** The screen dx that takes a left edge at graph x `x0` to 3 graph units right of a grid line two
 * cells on: near enough to snap (within 5 units at this zoom) and far enough to be seen off it. */
function nearLine(x0: number, s: number) {
  const line = Math.ceil(x0 / 20) * 20 + 40
  return { line, dx: Math.round((line + 3 - x0) * s) }
}

/** Press at `at`, move dx in steps (keys held from before the press), and stay pressed. */
async function holdDrag(page: Page, at: { x: number; y: number }, dx: number, mods: ('Shift' | 'Control')[] = []) {
  for (const m of mods) await page.keyboard.down(m)
  await page.mouse.move(at.x, at.y)
  await page.mouse.down()
  await page.mouse.move(at.x + dx / 2, at.y, { steps: 5 })
  await page.mouse.move(at.x + dx, at.y, { steps: 5 })
}
async function release(page: Page, mods: ('Shift' | 'Control')[] = []) {
  await page.mouse.up()
  for (const m of mods) await page.keyboard.up(m)
  await page.waitForTimeout(80)
  await settle(page)
}

test('level 1: a plain drag lands off the grid with no guide; a Shift-drag snaps to the line and lights it', async ({ page }) => {
  await open(page)
  const K = 's:list'
  const s = (await cv(page).view()).s
  // plain
  const x0 = (await cv(page).pos(K))![0]
  const a = nearLine(x0, s)
  await holdDrag(page, await titleOf(page, K), a.dx)
  expect(await cv(page).guides()).toEqual([])
  const held = (await cv(page).pos(K))![0]
  expect(Math.abs(held - (x0 + a.dx / s))).toBeLessThanOrEqual(1)
  expect(offGrid(held)).toBeGreaterThan(1.5)
  await release(page)
  const x1 = (await cv(page).pos(K))![0]
  expect(offGrid(x1)).toBeGreaterThan(1.5)
  expect(await cv(page).guides()).toEqual([])

  // with Shift held from the press: snapped while held (the line lit), and kept on release
  const b = nearLine(x1, s)
  await holdDrag(page, await titleOf(page, K), b.dx, ['Shift'])
  expect((await cv(page).pos(K))![0]).toBe(b.line)
  expect(await cv(page).guides()).toContainEqual({ x: b.line })
  await release(page, ['Shift'])
  expect((await cv(page).pos(K))![0]).toBe(b.line)
  expect(await cv(page).guides()).toEqual([])
})

// owner, 2026-12-14: a corner resize snaps only while Shift is held, as litegraph does (shiftDown ||
// alwaysSnapToGrid); a plain resize is free
test('level 1: a plain corner resize is free with no guide; a Shift resize snaps the edge to the line', async ({ page }) => {
  await open(page)
  const K = 's:list'
  const s = (await cv(page).view()).s
  const right = async () => {
    const r = (await cv(page).nodeRect(K))!
    return (await cv(page).toGraph(r.x + r.width, r.y))[0]
  }
  const corner = async () => {
    const r = (await cv(page).nodeRect(K))!
    return { x: r.x + r.width - 4, y: r.y + r.height - 4 }
  }
  // plain
  const r0 = await right()
  const a = nearLine(r0, s)
  await holdDrag(page, await corner(), a.dx)
  expect(await cv(page).guides()).toEqual([])
  expect(offGrid(await right())).toBeGreaterThan(1.5)
  await release(page)
  const r1 = await right()
  expect(Math.abs(r1 - (r0 + a.dx / s))).toBeLessThanOrEqual(1.5)
  expect(offGrid(r1)).toBeGreaterThan(1.5)

  // Shift held: the right edge snaps to the line, lit while held, and is kept
  const b = nearLine(r1, s)
  await holdDrag(page, await corner(), b.dx, ['Shift'])
  expect(await right()).toBeCloseTo(b.line, 3)
  expect(await cv(page).guides()).toContainEqual({ x: b.line })
  await release(page, ['Shift'])
  expect(await right()).toBeCloseTo(b.line, 3)
  expect(await cv(page).guides()).toEqual([])
})

test('level 1: pressing and releasing Shift mid-drag switches the snap at once, without moving the pointer', async ({ page }) => {
  await open(page)
  const K = 's:result'
  const s = (await cv(page).view()).s
  const x0 = (await cv(page).pos(K))![0]
  const a = nearLine(x0, s)
  await holdDrag(page, await titleOf(page, K), a.dx)
  const free = (await cv(page).pos(K))![0]
  expect(offGrid(free)).toBeGreaterThan(1.5)
  expect(await cv(page).guides()).toEqual([])
  await page.keyboard.down('Shift')
  await expect.poll(async () => (await cv(page).pos(K))![0]).toBe(a.line)
  expect(await cv(page).guides()).toContainEqual({ x: a.line })
  await page.keyboard.up('Shift')
  await expect.poll(async () => (await cv(page).pos(K))![0]).toBeCloseTo(free, 6)
  expect(await cv(page).guides()).toEqual([])
  // released with Shift held: the snapped place is kept
  await page.keyboard.down('Shift')
  await expect.poll(async () => (await cv(page).pos(K))![0]).toBe(a.line)
  await release(page, ['Shift'])
  expect((await cv(page).pos(K))![0]).toBe(a.line)
})

// review round 1: the Shift resize took a state's minimum (150 x 100) for a lane too, so a lane's
// top corner jumped it from 32 to 100 tall on the first Shift move
test('level 1: a Shift resize of a lane by its top corner keeps the lane minimum', async ({ page }) => {
  await open(page)
  const K = 'e:close_popup'
  // open the any-time group it sits in (folded while none fired)
  const g = (await cv(page).groupTitle('g:any'))!
  await page.mouse.click(g.x + 8, g.y + g.height / 2)
  await settle(page)
  await expect.poll(async () => (await cv(page).nodeRect(K))!.hidden).toBe(false)
  const s = (await cv(page).view()).s
  const r0 = (await cv(page).nodeRect(K))!
  const h0 = r0.height / s
  const w0 = r0.width / s
  await holdDrag(page, { x: r0.x + r0.width - 2, y: r0.y + 2 }, Math.round(12 * s), ['Shift'])
  const r1 = (await cv(page).nodeRect(K))!
  expect(Math.abs(r1.height / s - h0)).toBeLessThanOrEqual(4)
  expect(r1.width / s).toBeGreaterThan(w0 + 4)
  await release(page, ['Shift'])
  expect(Math.abs((await cv(page).nodeRect(K))!.height / s - h0)).toBeLessThanOrEqual(4)
})

/** A Shift key event as a real browser sends it: `held` is whether any Shift is still down after it
 * (Playwright's own keyboard reports shiftKey false when either Shift is released). */
async function shiftKey(page: Page, type: 'keyDown' | 'keyUp', code: 'ShiftLeft' | 'ShiftRight', held: boolean) {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.dispatchKeyEvent', {
    type,
    key: 'Shift',
    code,
    windowsVirtualKeyCode: 16,
    location: code === 'ShiftLeft' ? 1 : 2,
    modifiers: held ? 8 : 0,
  })
  await cdp.detach()
}

test('level 1: with both Shift keys held, releasing one keeps the snap; releasing the other frees it', async ({ page }) => {
  await open(page)
  const K = 's:result'
  const s = (await cv(page).view()).s
  const x0 = (await cv(page).pos(K))![0]
  const a = nearLine(x0, s)
  await holdDrag(page, await titleOf(page, K), a.dx)
  const free = (await cv(page).pos(K))![0]
  await shiftKey(page, 'keyDown', 'ShiftLeft', true)
  await shiftKey(page, 'keyDown', 'ShiftRight', true)
  await expect.poll(async () => (await cv(page).pos(K))![0]).toBe(a.line)
  await shiftKey(page, 'keyUp', 'ShiftLeft', true)
  await page.waitForTimeout(80)
  expect((await cv(page).pos(K))![0]).toBe(a.line)
  expect(await cv(page).guides()).toContainEqual({ x: a.line })
  await shiftKey(page, 'keyUp', 'ShiftRight', false)
  await expect.poll(async () => (await cv(page).pos(K))![0]).toBeCloseTo(free, 6)
  await release(page)
})

// review round 1: a Shift keyup that never reached the window left its key counted as held, so
// snapping stayed on; a keyup that says no Shift is down, or the page being hidden, forgets them
test('level 1: a lost Shift keyup cannot leave snapping stuck on', async ({ page }) => {
  await open(page)
  const K = 's:result'
  const s = (await cv(page).view()).s
  const x0 = (await cv(page).pos(K))![0]
  const a = nearLine(x0, s)
  await holdDrag(page, await titleOf(page, K), a.dx)
  const free = (await cv(page).pos(K))![0]
  // ShiftRight's keyup is lost; ShiftLeft's says nothing is held any more
  await shiftKey(page, 'keyDown', 'ShiftLeft', true)
  await shiftKey(page, 'keyDown', 'ShiftRight', true)
  await expect.poll(async () => (await cv(page).pos(K))![0]).toBe(a.line)
  await shiftKey(page, 'keyUp', 'ShiftLeft', false)
  await expect.poll(async () => (await cv(page).pos(K))![0]).toBeCloseTo(free, 6)
  // the page hidden and shown again (keys released elsewhere): the next Shift release frees it
  await shiftKey(page, 'keyDown', 'ShiftLeft', true)
  await shiftKey(page, 'keyDown', 'ShiftRight', true)
  await expect.poll(async () => (await cv(page).pos(K))![0]).toBe(a.line)
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  // (this keyup claims a Shift is still down, so only the forgetting on visibilitychange frees it)
  await shiftKey(page, 'keyDown', 'ShiftLeft', true)
  await shiftKey(page, 'keyUp', 'ShiftLeft', true)
  await expect.poll(async () => (await cv(page).pos(K))![0]).toBeCloseTo(free, 6)
  await release(page)
})

test('level 1: a selection Shift-dragged snaps as one (the pressed node snaps, the other moves by as much)', async ({ page }) => {
  await open(page)
  const m = await titleOf(page, 's:menu')
  await page.mouse.click(m.x, m.y)
  await page.keyboard.down('Control')
  const r = await titleOf(page, 's:result')
  await page.mouse.click(r.x, r.y)
  await page.keyboard.up('Control')
  await settle(page)
  expect((await cv(page).selected()).sort()).toEqual(['state:menu', 'state:result'])
  const s = (await cv(page).view()).s
  const m0 = (await cv(page).pos('s:menu'))!
  const r0 = (await cv(page).pos('s:result'))!
  const a = nearLine(r0[0], s)
  await holdDrag(page, await titleOf(page, 's:result'), a.dx, ['Shift'])
  expect(await cv(page).guides()).toContainEqual({ x: a.line })
  await release(page, ['Shift'])
  const m1 = (await cv(page).pos('s:menu'))!
  const r1 = (await cv(page).pos('s:result'))!
  expect(r1[0]).toBe(a.line)
  expect(m1[0] - m0[0]).toBeCloseTo(r1[0] - r0[0], 6)
  expect(m1[1] - m0[1]).toBeCloseTo(r1[1] - r0[1], 6)
  expect((await cv(page).selected()).sort()).toEqual(['state:menu', 'state:result'])
})

const A = 'n:pick_row_2:conditions:0'
const B = 'n:pick_row_1:decide:0'

test('level 2: a plain node drag lands off the grid with no guide; Shift snaps it and lights the line', async ({ page }) => {
  await open(page)
  await enter(page, 'list')
  const s = (await cv(page).view()).s
  const x0 = (await cv(page).pos(A))![0]
  const a = nearLine(x0, s)
  await holdDrag(page, await titleOf(page, A), a.dx)
  expect(await cv(page).guides()).toEqual([])
  expect(offGrid((await cv(page).pos(A))![0])).toBeGreaterThan(1.5)
  await release(page)
  const x1 = (await cv(page).pos(A))![0]
  expect(Math.abs(x1 - (x0 + a.dx / s))).toBeLessThanOrEqual(1)
  expect(offGrid(x1)).toBeGreaterThan(1.5)

  const b = nearLine(x1, s)
  await holdDrag(page, await titleOf(page, A), b.dx, ['Shift'])
  expect((await cv(page).pos(A))![0]).toBe(b.line)
  expect(await cv(page).guides()).toContainEqual({ x: b.line })
  await release(page, ['Shift'])
  expect((await cv(page).pos(A))![0]).toBe(b.line)
})

test('level 2: a group title drag is free, Shift snaps its left edge; Shift pressed and released mid-drag switches at once', async ({ page }) => {
  await open(page)
  await enter(page, 'list')
  const G = 'l2:list:pick_row_2'
  const s = (await cv(page).view()).s
  const x0 = await groupLeft(page, G)
  const a = nearLine(x0, s)
  await holdDrag(page, await groupBar(page, G), a.dx)
  expect(await cv(page).guides()).toEqual([])
  const free = await groupLeft(page, G)
  expect(offGrid(free)).toBeGreaterThan(1.5)
  await page.keyboard.down('Shift')
  await expect.poll(() => groupLeft(page, G)).toBeCloseTo(a.line, 3)
  expect(await cv(page).guides()).toContainEqual({ x: a.line })
  await page.keyboard.up('Shift')
  await expect.poll(() => groupLeft(page, G)).toBeCloseTo(free, 3)
  expect(await cv(page).guides()).toEqual([])
  await page.keyboard.down('Shift')
  await expect.poll(() => groupLeft(page, G)).toBeCloseTo(a.line, 3)
  await release(page, ['Shift'])
  expect(await groupLeft(page, G)).toBeCloseTo(a.line, 3)
})

test('level 2: a selection Shift-dragged snaps as one', async ({ page }) => {
  await open(page)
  await enter(page, 'list')
  const a0 = await titleOf(page, A)
  await page.mouse.click(a0.x, a0.y)
  await page.keyboard.down('Shift')
  const b0 = await titleOf(page, B)
  await page.mouse.click(b0.x, b0.y)
  await page.keyboard.up('Shift')
  await settle(page)
  expect((await cv(page).selected()).sort()).toEqual(['node:list:pick_row_1:decide:0', 'node:list:pick_row_2:conditions:0'])
  const s = (await cv(page).view()).s
  const pa = (await cv(page).pos(A))!
  const pb = (await cv(page).pos(B))!
  const a = nearLine(pa[0], s)
  await holdDrag(page, await titleOf(page, A), a.dx, ['Shift'])
  expect(await cv(page).guides()).toContainEqual({ x: a.line })
  await release(page, ['Shift'])
  const qa = (await cv(page).pos(A))!
  const qb = (await cv(page).pos(B))!
  expect(qa[0]).toBe(a.line)
  expect(qb[0] - pb[0]).toBeCloseTo(qa[0] - pa[0], 6)
  expect(qb[1] - pb[1]).toBeCloseTo(qa[1] - pa[1], 6)
})
