// plm2-l2-drag (approved v2, 2026-12-14): level 2 lets nodes and event groups be dragged, as level
// 1 does; selection follows the press (the owner's ComfyUI ruling); positions are panel layout,
// kept per state as offsets from the automatic layout; a reorder (priority) is refused whole.
import type { Page } from '@playwright/test'
import { expect, openPanel, test } from './helpers'

interface Rect {
  x: number
  y: number
  width: number
  height: number
  hidden?: boolean
}
interface Hook {
  view(): { s: number; tx: number; ty: number }
  level(): string
  nodeRect(key: string): Rect | null
  groupTitle(key: string): (Rect & { folded: boolean; fullHeight: number }) | null
  preview(key: string): { m: number; evaluated: boolean; line: string } | null
  enterPoint(sid: string): [number, number] | null
  busy(): boolean
  selected(): string[]
  pos(key: string): [number, number] | null
  wires2(): { a: string; b: string; p: [number, number]; q: [number, number] }[]
}
type W = { __plm: { canvas: Hook } }
const cv = (p: Page) => ({
  view: () => p.evaluate(() => (window as unknown as W).__plm.canvas.view()),
  level: () => p.evaluate(() => (window as unknown as W).__plm.canvas.level()),
  nodeRect: (k: string) => p.evaluate((key) => (window as unknown as W).__plm.canvas.nodeRect(key), k),
  groupTitle: (k: string) => p.evaluate((key) => (window as unknown as W).__plm.canvas.groupTitle(key), k),
  preview: (k: string) => p.evaluate((key) => (window as unknown as W).__plm.canvas.preview(key), k),
  selected: () => p.evaluate(() => (window as unknown as W).__plm.canvas.selected()),
  pos: (k: string) => p.evaluate((key) => (window as unknown as W).__plm.canvas.pos(key), k),
  wires2: () => p.evaluate(() => (window as unknown as W).__plm.canvas.wires2()),
  enterPoint: (sid: string) => p.evaluate((s) => (window as unknown as W).__plm.canvas.enterPoint(s), sid),
})

const settle = (p: Page) => p.waitForFunction(() => !(window as unknown as W).__plm.canvas.busy())
const inspectorOpen = (p: Page) => p.locator('.work').evaluate((e) => !e.classList.contains('closed'))

async function open(page: Page, width = 1400, theme: 'light' | 'dark' = 'light') {
  await openPanel(page, { width, theme, e2e: true })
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
  return { x: r.x + 30, y: r.y + 8 }
}
async function groupBar(page: Page, key: string) {
  const r = (await cv(page).groupTitle(key))!
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
}
/** a real pointer drag, in steps, with keys held */
async function dragBy(page: Page, at: { x: number; y: number }, dx: number, dy: number, mods: ('Shift' | 'Control')[] = []) {
  for (const m of mods) await page.keyboard.down(m)
  await page.mouse.move(at.x, at.y)
  await page.mouse.down()
  await page.mouse.move(at.x + dx / 2, at.y + dy / 2, { steps: 5 })
  await page.mouse.move(at.x + dx, at.y + dy, { steps: 5 })
  await page.mouse.up()
  for (const m of mods) await page.keyboard.up(m)
  await page.waitForTimeout(80)
  await settle(page)
}

const A = 'n:pick_row_2:conditions:0'
const B = 'n:pick_row_1:decide:0'

test('level 2 selection follows the press: only it, Shift adds, kept after the drag, never expands or opens a closed inspector', async ({ page }) => {
  await open(page)
  await enter(page, 'list')
  if (await inspectorOpen(page)) {
    await page.getByRole('button', { name: /^Close/ }).click()
    await expect.poll(() => inspectorOpen(page)).toBe(false)
  }
  const m0 = (await cv(page).preview(A))!.m
  // pressing the unselected A and dragging selects only it; nothing opens, nothing expands
  await dragBy(page, await titleOf(page, A), 40, 30)
  expect(await cv(page).selected()).toEqual(['node:list:pick_row_2:conditions:0'])
  expect(await inspectorOpen(page)).toBe(false)
  expect((await cv(page).preview(A))!.m).toBe(m0)
  expect(await cv(page).level()).toBe('state:list')
  // Shift+press-drag on B adds it
  await dragBy(page, await titleOf(page, B), 20, 0, ['Shift'])
  expect((await cv(page).selected()).sort()).toEqual(['node:list:pick_row_1:decide:0', 'node:list:pick_row_2:conditions:0'])
  // dragging the selected A keeps both selected
  await dragBy(page, await titleOf(page, A), 10, 10)
  expect((await cv(page).selected()).sort()).toEqual(['node:list:pick_row_1:decide:0', 'node:list:pick_row_2:conditions:0'])
  expect(await inspectorOpen(page)).toBe(false)
  // a plain click on one of the selection selects only it and opens the inspector
  const a = await titleOf(page, A)
  await page.mouse.click(a.x, a.y)
  await settle(page)
  expect(await cv(page).selected()).toEqual(['node:list:pick_row_2:conditions:0'])
  await expect.poll(() => inspectorOpen(page)).toBe(true)
  // Shift+click adds a node, a second Shift+click removes it again
  const b = await titleOf(page, B)
  await page.keyboard.down('Shift')
  await page.mouse.click(b.x, b.y)
  expect((await cv(page).selected()).sort()).toEqual(['node:list:pick_row_1:decide:0', 'node:list:pick_row_2:conditions:0'])
  await page.mouse.click(b.x, b.y)
  await page.keyboard.up('Shift')
  expect(await cv(page).selected()).toEqual(['node:list:pick_row_2:conditions:0'])
  // with the inspector open, dragging an unselected group title selects only it; the inspector shows it
  await dragBy(page, await groupBar(page, 'l2:list:pick_row_2'), 30, 0)
  expect(await cv(page).selected()).toEqual(['event:list:pick_row_2'])
  expect(await inspectorOpen(page)).toBe(true)
  await expect(page.locator('.ih-t')).toContainText('pick_row_2')
  expect(await cv(page).level()).toBe('state:list')
})

test('a level-2 node drags 1:1, its wires follow, its frame grows and pushes the groups below; the place survives leave, enter and reload', async ({ page }) => {
  await open(page)
  await enter(page, 'list')
  const K = 'n:pick_row_1:actions:0'
  const s = (await cv(page).view()).s
  const p0 = (await cv(page).pos(K))!
  const g1 = (await cv(page).groupTitle('l2:list:pick_row_1'))!
  const g2 = (await cv(page).groupTitle('l2:list:pick_row_2'))!
  const w0 = (await cv(page).wires2()).find((w) => w.b === K)!
  await dragBy(page, await titleOf(page, K), 37, 210)
  const p1 = (await cv(page).pos(K))!
  // 1:1 with the pointer, up to the snap near a grid line (at most a quarter cell)
  expect(Math.abs(p1[0] - p0[0] - 37 / s)).toBeLessThanOrEqual(5.01)
  expect(Math.abs(p1[1] - p0[1] - 210 / s)).toBeLessThanOrEqual(5.01)
  // the wire into it ends where it went
  const w1 = (await cv(page).wires2()).find((w) => w.b === K)!
  expect(w1.q[0] - w0.q[0]).toBeCloseTo((p1[0] - p0[0]) * s, 0)
  expect(w1.q[1] - w0.q[1]).toBeCloseTo((p1[1] - p0[1]) * s, 0)
  // its frame keeps its top and grows down; the next group is pushed down
  const g1b = (await cv(page).groupTitle('l2:list:pick_row_1'))!
  expect(g1b.y).toBeCloseTo(g1.y, 1)
  expect(g1b.fullHeight).toBeGreaterThan(g1.fullHeight)
  expect((await cv(page).groupTitle('l2:list:pick_row_2'))!.y).toBeGreaterThan(g2.y)
  // back up and in again: still there
  await page.keyboard.press('Backspace')
  await expect.poll(() => cv(page).level()).toBe('states')
  await settle(page)
  await enter(page, 'list')
  expect(await cv(page).pos(K)).toEqual(p1)
  // a reload: still there
  await page.reload()
  await expect(page.locator('.work.ready')).toBeVisible()
  await page.waitForFunction(() => !!(window as unknown as W).__plm?.canvas?.nodeRect('s:menu'))
  await settle(page)
  await enter(page, 'list')
  expect(await cv(page).pos(K)).toEqual(p1)
})

test('level 2: a drag on the empty space inside a group pans and moves nothing', async ({ page }) => {
  await open(page)
  await enter(page, 'list')
  const g = (await cv(page).groupTitle('l2:list:pick_row_1'))!
  const K = 'n:pick_row_1:actions:0'
  const p0 = await cv(page).pos(K)
  const v0 = await cv(page).view()
  // the frame's bottom-right corner, inside it, below and right of its nodes
  await dragBy(page, { x: g.x + g.width - 8, y: g.y + g.fullHeight - 6 }, 50, 20)
  const v1 = await cv(page).view()
  expect(Math.round(v1.tx - v0.tx)).toBe(50)
  expect(Math.round(v1.ty - v0.ty)).toBe(20)
  expect(await cv(page).pos(K)).toEqual(p0)
})
