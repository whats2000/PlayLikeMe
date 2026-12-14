import type { Page } from '@playwright/test'
import { expect, openPanel, test } from './helpers'

// The selected node carries a solid selection ring in the accent colour, at both levels, light
// and dark, also on the state the run stands in (its green ring stays, the blue one rings it).

interface Rect {
  x: number
  y: number
  width: number
  height: number
}
interface Hook {
  nodeRect(key: string): Rect | null
  busy(): boolean
  view(): { s: number; tx: number; ty: number }
  level(): string
  enterPoint(sid: string): [number, number] | null
  groups(): { key: string; folded: boolean }[]
  groupTitle(key: string): (Rect & { folded: boolean }) | null
  selected(): string[]
}
type W = { __plm: { canvas: Hook } }

const settle = (p: Page) => p.waitForFunction(() => !(window as unknown as W).__plm.canvas.busy())
const rect = (p: Page, k: string) => p.evaluate((key) => (window as unknown as W).__plm.canvas.nodeRect(key), k)
const view = (p: Page) => p.evaluate(() => (window as unknown as W).__plm.canvas.view())

async function open(page: Page, theme: 'light' | 'dark') {
  await openPanel(page, { width: 1400, theme, e2e: true })
  await expect(page.locator('.work.ready')).toBeVisible()
  await page.waitForFunction(() => !!(window as unknown as W).__plm?.canvas?.nodeRect('s:menu'))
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

/** the accent blue: clearly more blue than red */
const blue = (px: number[]) => px[2] > px[0] + 60 && px[2] > px[1] + 15

/** On each side of the node (left, right, under, above), whether any pixel in a band 2 to 12
 * screen px out of its edge is the accent blue: at the middle of the left and right sides, at a
 * third of the way along the top and bottom (a wire's end sits at the middle). */
async function ringSides(page: Page, r: Rect) {
  const out = Array.from({ length: 11 }, (_, i) => i + 2)
  const cx = r.x + r.width * 0.3
  const cy = r.y + r.height / 2
  const side = async (pts: [number, number][]) => (await pixels(page, pts)).some(blue)
  return {
    L: await side(out.map((d) => [r.x - d, cy])),
    R: await side(out.map((d) => [r.x + r.width + d, cy])),
    B: await side(out.map((d) => [cx, r.y + r.height + d])),
    T: await side(out.map((d) => [cx, r.y - d])),
  }
}
const ALL = { L: true, R: true, B: true, T: true }
const NONE = { L: false, R: false, B: false, T: false }

for (const theme of ['light', 'dark'] as const) {
  test(`${theme}: a selected state carries the blue selection ring; an unselected one does not`, async ({ page }) => {
    await open(page, theme)
    for (const key of ['s:menu', 's:list', 's:result']) {
      const r = (await rect(page, key))!
      expect(await ringSides(page, r), `${key} before any click`).toEqual(NONE)
    }
    for (const key of ['s:menu', 's:list', 's:result']) {
      const r = (await rect(page, key))!
      await page.mouse.click(r.x + 40, r.y + 12)
      await page.mouse.move(2, 2)
      await settle(page)
      expect(await page.evaluate(() => (window as unknown as W).__plm.canvas.selected())).toEqual([key.replace('s:', 'state:')])
      expect(await ringSides(page, (await rect(page, key))!), `${key} selected`).toEqual(ALL)
    }
  })

  test(`${theme}: a selected level-2 node carries the blue selection ring`, async ({ page }) => {
    await open(page, theme)
    const [x, y] = (await page.evaluate(() => (window as unknown as W).__plm.canvas.enterPoint('menu')))!
    await page.mouse.click(x, y)
    await expect.poll(() => page.evaluate(() => (window as unknown as W).__plm.canvas.level())).toBe('state:menu')
    await settle(page)
    for (const g of await page.evaluate(() => (window as unknown as W).__plm.canvas.groups())) {
      if (!g.folded) continue
      const t = (await page.evaluate((k) => (window as unknown as W).__plm.canvas.groupTitle(k), g.key))!
      await page.mouse.click(t.x + 8, t.y + t.height / 2)
      await page.mouse.move(2, 2)
      await settle(page)
    }
    // one that did not fire, and one that did (its green ring stays inside the blue one)
    for (const key of ['n:close_popup:decide:0', 'n:start:decide:0']) {
      const r0 = (await rect(page, key))!
      expect(await ringSides(page, r0), `${key} before`).toEqual(NONE)
      await page.mouse.click(r0.x + r0.width / 2, r0.y + 8)
      await page.mouse.move(2, 2)
      await settle(page)
      expect((await view(page)).s).toBeGreaterThan(0)
      expect(await ringSides(page, (await rect(page, key))!), `${key} selected`).toEqual(ALL)
    }
  })
}

// B2: the state the run stands in is lit by the demo's soft halo (6 px, translucent green) outside
// its 2 px ring, not by the thin ring alone; no other state has it.
const green = (px: number[]) => px[1] > px[0] + 25 && px[1] > px[2] + 8
async function haloSides(page: Page, r: Rect, s: number) {
  const d = 5 * s
  const cx = r.x + r.width * 0.3
  const cy = r.y + r.height * 0.6
  const [L, R, B, T] = await pixels(page, [
    [r.x - d, cy],
    [r.x + r.width + d, cy],
    [cx, r.y + r.height + d],
    [cx, r.y - d],
  ])
  return { L: green(L), R: green(R), B: green(B), T: green(T) }
}
for (const theme of ['light', 'dark'] as const)
  test(`${theme}: the current state carries the translucent green halo; the others do not`, async ({ page }) => {
    await open(page, theme)
    const s = (await view(page)).s
    expect(await haloSides(page, (await rect(page, 's:menu'))!, s), 'menu (current)').toEqual(ALL)
    for (const key of ['s:list', 's:result']) expect(await haloSides(page, (await rect(page, key))!, s), key).toEqual(NONE)
    // selected, the blue ring sits in the halo, and the halo stays
    const r = (await rect(page, 's:menu'))!
    await page.mouse.click(r.x + 40, r.y + 12)
    await page.mouse.move(2, 2)
    await settle(page)
    expect(await ringSides(page, (await rect(page, 's:menu'))!), 'menu selected').toEqual(ALL)
    await page.screenshot({ path: `test-results/parityB/b2-ship-${theme}-1400.png` })
  })

// B3: the events that keep a state (no expect, or expecting the state itself) are listed in the
// node, as the demo's footer chip: "⟲ n", or the one that fired at the step by name, in green.
for (const theme of ['light', 'dark'] as const)
  test(`${theme}: a state's footer carries the keep chip, green with the event that just fired`, async ({ page }) => {
    await open(page, theme)
    const sid = await page.evaluate(() => {
      const c = (window as unknown as { __plm: { canvas: { doc(): any; setDoc(d: unknown): void } } }).__plm.canvas
      const d = structuredClone(c.doc())
      const steps = d.run.steps
      const last = steps.length - 1
      const st = d.scenario.states.find((s: { id: string }) => s.id === steps[last].state)
      const base = st.events[0]
      st.events.push({ ...structuredClone(base), id: 'scroll', expect: null }, { ...structuredClone(base), id: 'again', expect: { ...base.expect, state: st.id } })
      steps[last].fired = ['scroll']
      c.setDoc(d)
      return st.id as string
    })
    await settle(page)
    const s = (await view(page)).s
    const r = (await rect(page, `s:${sid}`))!
    const xs = Array.from({ length: 40 }, (_, i) => r.x + r.width - (10 + i * 1.5) * s)
    const ys = [20.5, 21.5, 22.5].map((d) => r.y + r.height - d * s)
    const pts = ys.flatMap((y) => xs.map((x) => [x, y] as [number, number]))
    expect((await pixels(page, pts)).some(green), 'a green chip outline over the footer').toBe(true)
    await page.screenshot({ path: `test-results/parityB/b3-ship-${theme}-1400.png` })
  })
