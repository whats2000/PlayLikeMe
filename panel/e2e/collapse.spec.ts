import type { Page } from '@playwright/test'
import { expect, openPanel, test } from './helpers'

// The dot at the left of a node's title collapses the node into its title and expands it again
// (the demo's 160 ms, eased out). It is the node's own collapse: groups fold as before. The |→
// on a collapsed state still enters it, and the choice survives a reload.

interface Rect {
  x: number
  y: number
  width: number
  height: number
  hidden?: boolean
}
interface Hook {
  level(): string
  busy(): boolean
  nodeKeys(): string[]
  nodeRect(key: string): Rect | null
  dotPoint(key: string): [number, number] | null
  enterPoint(sid: string): [number, number] | null
  collapse(key: string): { ck: number; folded: boolean; collapsed: boolean } | null
  selected(): string[]
  groupTitle(key: string): (Rect & { folded: boolean }) | null
  size(key: string): [number, number] | null
  view(): { s: number }
  wires(): { a: string; b: string; ends: [number, number][] }[]
  wires2(): { a: string; b: string; p: [number, number]; q: [number, number] }[]
}
type W = { __plm: { canvas: Hook } }
const hook = <K extends keyof Hook>(p: Page, name: K, ...args: Parameters<Hook[K]>) =>
  p.evaluate(([n, a]) => ((window as unknown as W).__plm.canvas[n] as (...x: unknown[]) => unknown)(...a), [name, args] as const) as Promise<ReturnType<Hook[K]>>
const settle = (p: Page) => p.waitForFunction(() => !(window as unknown as W).__plm.canvas.busy())
const collapse = (p: Page, k: string) => hook(p, 'collapse', k)
const rect = (p: Page, k: string) => hook(p, 'nodeRect', k)

async function open(page: Page) {
  await openPanel(page, { width: 1200, theme: 'light', e2e: true })
  await expect(page.locator('.work.ready')).toBeVisible()
  await page.waitForFunction(() => !!(window as unknown as W).__plm?.canvas?.nodeRect('s:menu'))
  await settle(page)
}
/** open the any-time group (the toy keeps it folded) so its events are on screen */
async function openAnyTime(page: Page) {
  const t = (await hook(page, 'groupTitle', 'g:any'))!
  if (!t.folded) return
  await page.mouse.click(t.x + t.width / 2, t.y + t.height / 2, { button: 'right' })
  await page.locator('.gc-menu').getByRole('menuitem', { name: 'Unfold' }).click()
  await settle(page)
  expect((await rect(page, 'e:close_popup'))!.hidden).toBe(false)
}
async function clickDot(page: Page, key: string) {
  const [x, y] = (await hook(page, 'dotPoint', key))!
  const was = (await collapse(page, key))?.folded
  await page.mouse.click(x, y)
  // the release is handled a tick later: wait for it to start before waiting for it to settle
  await expect.poll(async () => (await collapse(page, key))?.folded).toBe(!was)
}

test('level 1: the title dot collapses a state into its title, a second click expands it; nothing is selected', async ({ page }) => {
  await open(page)
  const open1 = (await rect(page, 's:menu'))!
  const s = (await hook(page, 'view')).s
  expect((await collapse(page, 's:menu'))!).toEqual({ ck: 0, folded: false, collapsed: false })

  await clickDot(page, 's:menu')
  // it moves, not jumps: part way through it is neither open nor closed
  await expect.poll(async () => (await collapse(page, 's:menu'))!.ck).toBeGreaterThan(0)
  await settle(page)
  expect((await collapse(page, 's:menu'))!).toEqual({ ck: 1, folded: true, collapsed: true })
  const pill = (await rect(page, 's:menu'))!
  // the body is gone: only the title is left, and it is narrower (a pill)
  expect(pill.height).toBeLessThan(open1.height / 2)
  expect(pill.height).toBeLessThanOrEqual(50 * s)
  expect(pill.width).toBeLessThanOrEqual(open1.width)
  // the click was on the dot: it did not select the node (the inspector stays shut)
  expect(await hook(page, 'selected')).toEqual([])
  // the wires still end on it, at its title
  for (const w of await hook(page, 'wires')) {
    if (w.a !== 'menu' && w.b !== 'menu') continue
    const end = w.a === 'menu' ? w.ends[0] : w.ends[1]
    expect(end[1]).toBeGreaterThanOrEqual(pill.y - 2)
    expect(end[1]).toBeLessThanOrEqual(pill.y + pill.height + 2)
  }

  await clickDot(page, 's:menu')
  await settle(page)
  expect((await collapse(page, 's:menu'))!).toEqual({ ck: 0, folded: false, collapsed: false })
  const back = (await rect(page, 's:menu'))!
  expect(back.height).toBeCloseTo(open1.height, 0)
  expect(back.width).toBeCloseTo(open1.width, 0)
})

test('level 1: a collapsed state stays collapsed after a reload, and its |→ still enters it', async ({ page }) => {
  await open(page)
  await clickDot(page, 's:menu')
  await settle(page)
  await page.reload()
  await expect(page.locator('.work.ready')).toBeVisible()
  await page.waitForFunction(() => !!(window as unknown as W).__plm?.canvas?.nodeRect('s:menu'))
  await settle(page)
  expect((await collapse(page, 's:menu'))!).toMatchObject({ ck: 1, folded: true })

  const [x, y] = (await hook(page, 'enterPoint', 'menu'))!
  const pill = (await rect(page, 's:menu'))!
  // the |→ sits on the pill
  expect(x).toBeLessThanOrEqual(pill.x + pill.width)
  await page.mouse.click(x, y)
  await expect.poll(() => hook(page, 'level')).toBe('state:menu')
})

test('level 1: a collapsed state\'s |→ and dot work up to the edge a wire ends on', async ({ page }) => {
  await open(page)
  const { s } = await hook(page, 'view')
  // menu's wire to list leaves at the right end of its title: over the |→'s right half
  await clickDot(page, 's:menu')
  await settle(page)
  const pill = (await rect(page, 's:menu'))!
  const out = (await hook(page, 'wires')).find((w) => w.a === 'menu' && w.b === 'list')!
  expect(out.ends[0][0]).toBeCloseTo(pill.x + pill.width, 0)
  // and comes in at the left end of list's: over the dot's left half
  await clickDot(page, 's:list')
  await settle(page)
  const [dx, dy] = (await hook(page, 'dotPoint', 's:list'))!
  await page.mouse.click(dx - 6 * s, dy)
  await expect.poll(async () => (await collapse(page, 's:list'))!.folded).toBe(false)
  await settle(page)
  const [x, y] = (await hook(page, 'enterPoint', 'menu'))!
  await page.mouse.click(x + 10 * s, y)
  await expect.poll(() => hook(page, 'level')).toBe('state:menu')
})

test('level 2: the title dot collapses a node into its title and its wires follow; it is kept', async ({ page }) => {
  await open(page)
  const [ex, ey] = (await hook(page, 'enterPoint', 'menu'))!
  await page.mouse.click(ex, ey)
  await expect.poll(() => hook(page, 'level')).toBe('state:menu')
  await settle(page)
  // a node on screen that a wire comes into (the folded group's are hidden)
  let key = ''
  for (const w of await hook(page, 'wires2')) if (!(await rect(page, w.b))!.hidden) key ||= w.b
  expect(key).not.toBe('')
  const before = (await rect(page, key))!
  const sel = await hook(page, 'selected')

  await clickDot(page, key)
  await settle(page)
  expect((await collapse(page, key))!).toEqual({ ck: 1, folded: true, collapsed: true })
  const pill = (await rect(page, key))!
  expect(pill.height).toBeLessThan(before.height / 2)
  // the click was on the dot: it did not select the node
  expect(await hook(page, 'selected')).toEqual(sel)
  const w = (await hook(page, 'wires2')).find((x) => x.b === key)!
  expect(w.q[1]).toBeGreaterThanOrEqual(pill.y - 2)
  expect(w.q[1]).toBeLessThanOrEqual(pill.y + pill.height + 2)

  // kept: leave and come back in
  await page.locator('.gc-cv').focus()
  await page.keyboard.press('Backspace')
  await expect.poll(() => hook(page, 'level')).toBe('states')
  await settle(page)
  const [x2, y2] = (await hook(page, 'enterPoint', 'menu'))!
  await page.mouse.click(x2, y2)
  await expect.poll(() => hook(page, 'level')).toBe('state:menu')
  await settle(page)
  expect((await collapse(page, key))!).toMatchObject({ ck: 1, folded: true })

  await clickDot(page, key)
  await settle(page)
  expect((await collapse(page, key))!).toMatchObject({ ck: 0, folded: false })
})

// The demo's node menu: on level 1 a state lists Collapse (Expand when collapsed) after Enter, an
// any-time event lists it first; level 2's node menu keeps its preview item.
test('level 1: the right-click menu collapses and expands a state and an any-time event', async ({ page }) => {
  await open(page)
  await openAnyTime(page)
  const menu = page.locator('.gc-menu')
  for (const key of ['s:menu', 'e:close_popup']) {
    const r = (await rect(page, key))!
    await page.mouse.click(r.x + r.width / 2, r.y + r.height / 2, { button: 'right' })
    await expect(menu).toBeVisible()
    const labels = (await menu.getByRole('menuitem').allTextContents()).map((x) => x.trim())
    expect(labels.findIndex((x) => x.startsWith('Collapse'))).toBe(key === 's:menu' ? 1 : 0)
    await menu.getByRole('menuitem', { name: 'Collapse' }).click()
    await settle(page)
    expect((await collapse(page, key))!).toEqual({ ck: 1, folded: true, collapsed: true })
    const p = (await rect(page, key))!
    await page.mouse.click(p.x + p.width / 2, p.y + p.height / 2, { button: 'right' })
    await menu.getByRole('menuitem', { name: 'Expand' }).click()
    await settle(page)
    expect((await collapse(page, key))!).toEqual({ ck: 0, folded: false, collapsed: false })
    expect((await rect(page, key))!.height).toBeCloseTo(r.height, 0)
  }
})

test('level 1: the title dot collapses an any-time event too, and its group closes up under it', async ({ page }) => {
  await open(page)
  await openAnyTime(page)
  const r = (await rect(page, 'e:close_popup'))!
  await clickDot(page, 'e:close_popup')
  await settle(page)
  expect((await collapse(page, 'e:close_popup'))!).toEqual({ ck: 1, folded: true, collapsed: true })
  expect((await rect(page, 'e:close_popup'))!.height).toBeLessThan(r.height * 0.75)
})

// A reset of the layout keeps a collapse; its undo puts the author's open size back at once.
test('level 1: undoing a reset of the layout gives a collapsed state its own open size back, without a reload', async ({ page }) => {
  await open(page)
  const r0 = (await rect(page, 's:menu'))!
  // the author makes it bigger by its corner
  await page.mouse.move(r0.x + r0.width - 3, r0.y + r0.height - 3)
  await page.mouse.down()
  await page.mouse.move(r0.x + r0.width + 57, r0.y + r0.height + 37, { steps: 8 })
  await page.mouse.up()
  await settle(page)
  const big = (await hook(page, 'size', 's:menu'))!
  expect(big[0]).toBeGreaterThan(r0.width / (await hook(page, 'view')).s + 30)
  await clickDot(page, 's:menu')
  await settle(page)
  await page.getByRole('button', { name: 'More' }).click()
  await page.getByRole('menuitem', { name: 'Reset layout' }).click()
  await settle(page)
  await page.locator('.p-toast-message').getByRole('button', { name: 'Undo' }).click()
  await settle(page)
  expect((await collapse(page, 's:menu'))!.folded).toBe(true)
  await clickDot(page, 's:menu')
  await settle(page)
  const back = (await hook(page, 'size', 's:menu'))!
  expect(back[0]).toBeCloseTo(big[0], 0)
  expect(back[1]).toBeCloseTo(big[1], 0)
})
