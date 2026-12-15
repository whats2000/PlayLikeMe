import type { Page } from '@playwright/test'
import { expect, openPanel, test } from './helpers'

// The dot at the left of a node's title collapses the node into its title and expands it again
// (the demo's 160 ms, eased out). It is the node's own collapse: groups fold as before. The ⤵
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
async function clickDot(page: Page, key: string) {
  const [x, y] = (await hook(page, 'dotPoint', key))!
  await page.mouse.click(x, y)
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

test('level 1: a collapsed state stays collapsed after a reload, and its ⤵ still enters it', async ({ page }) => {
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
  // the ⤵ sits on the pill
  expect(x).toBeLessThanOrEqual(pill.x + pill.width)
  await page.mouse.click(x, y)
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
