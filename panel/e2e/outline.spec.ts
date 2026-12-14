import type { Page } from '@playwright/test'
import { expect, openPanel, test } from './helpers'

// A node stands off the canvas the way the board renders the approved design: a soft shadow under
// its whole shape, title band included, and a crisp thin line at its edge when zoomed out.

interface Rect {
  x: number
  y: number
  width: number
  height: number
}
interface Hook {
  nodeRect(key: string): Rect | null
  busy(): boolean
}
type W = { __plm: { canvas: Hook } }

const LIGHT_BG = [0xfa, 0xfa, 0xfb]
const DARK_BG = [0x16, 0x18, 0x1d]
const STATES = ['s:menu', 's:list', 's:result']

const settle = (p: Page) => p.waitForFunction(() => !(window as unknown as W).__plm.canvas.busy())
const rect = (p: Page, k: string) => p.evaluate((key) => (window as unknown as W).__plm.canvas.nodeRect(key)!, k)

async function open(page: Page, width: number, theme: 'light' | 'dark') {
  await openPanel(page, { width, theme, e2e: true })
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

const lum = (px: number[]) => (px[0] + px[1] + px[2]) / 3
const green = (px: number[]) => px[1] > px[0] + 40

/** How dark a node's edge is on each side, as levels under the canvas: at each of 5 points along
 * the side, the darkest of the pixel the edge crosses and the next two out; the median of those.
 * null for a node whose green ring is there instead (the state the run stands in). */
async function edge(p: Page, r: Rect, bg: number[]) {
  const base = lum(bg)
  const side = async (pts: [number, number][], d: [number, number]) => {
    const rows = await Promise.all([0, 1, 2].map((k) => pixels(p, pts.map(([x, y]) => [x + d[0] * k, y + d[1] * k] as [number, number]))))
    if (rows.flat().some(green)) return null
    const peaks = pts.map((_, i) => Math.max(...rows.map((row) => base - lum(row[i])))).sort((a, b) => a - b)
    return Math.round(peaks[2])
  }
  const along = (a: number, b: number) => [0.3, 0.4, 0.5, 0.6, 0.7].map((f) => a + (b - a) * f)
  const x1 = r.x + r.width - 0.001
  const y1 = r.y + r.height - 0.001
  return {
    L: await side(along(r.y + r.height * 0.4, y1).map((y) => [r.x - 0.001, y]), [-1, 0]),
    R: await side(along(r.y + r.height * 0.4, y1).map((y) => [x1, y]), [1, 0]),
    B: await side(along(r.x, x1).map((x) => [x, y1]), [0, 1]),
    // beside the title band: the edge rings the whole node
    T: await side([5, 6, 7, 8, 9].map((dy) => [r.x - 0.001, r.y + dy]), [-1, 0]),
  }
}

// What the board renders around a state node on the light canvas (levels under the canvas, the
// darkest pixel at the edge): under it 23-38, beside it 10-29, at the fit and zoomed views.
// Zoomed out the shadow alone is a 7-10 level smudge; the board shows a crisp line.
const UNDER: [number, number] = [18, 50]
const SIDE: [number, number] = [10, 45]

async function expectBoardEdge(page: Page, where: string) {
  const box = (await page.locator('canvas.gc-cv').boundingBox())!
  for (const key of STATES) {
    const r = await rect(page, key)
    // only a node wholly on the canvas (zoomed in, one is cut by its side)
    if (r.x < box.x + 4 || r.y < box.y + 4 || r.x + r.width > box.x + box.width - 4 || r.y + r.height > box.y + box.height - 4) continue
    const e = await edge(page, r, LIGHT_BG)
    const say = `${where} ${key} ${JSON.stringify(e)}`
    if (e.B != null) {
      expect(e.B, say).toBeGreaterThanOrEqual(UNDER[0])
      expect(e.B, say).toBeLessThanOrEqual(UNDER[1])
    }
    for (const s of [e.L, e.R, e.T]) {
      if (s == null) continue
      expect(s, say).toBeGreaterThanOrEqual(SIDE[0])
      expect(s, say).toBeLessThanOrEqual(SIDE[1])
    }
  }
}

for (const width of [1400, 400]) {
  test(`light, ${width} px: every state's edge reads as the board's thin line, under it, beside it and beside its title`, async ({ page }) => {
    await open(page, width, 'light')
    await expectBoardEdge(page, `${width} fit`)
    // zoomed in: the soft shadow carries the edge, as on the board
    const r = await rect(page, 's:list')
    await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2)
    for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -200)
    await settle(page)
    expect((await rect(page, 's:list')).width).toBeGreaterThan(r.width * 1.3)
    await expectBoardEdge(page, `${width} zoomed`)
  })
}

test('light: zoomed in, the shadow under the node widens with the zoom (it is in graph units)', async ({ page }) => {
  await open(page, 1400, 'light')
  const r0 = await rect(page, 's:list')
  await page.mouse.move(r0.x + r0.width / 2, r0.y + r0.height / 2)
  for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -200)
  await settle(page)
  const r = await rect(page, 's:list')
  const [p3] = await pixels(page, [[r.x + r.width / 2, r.y + r.height + 2.5]])
  // 3 px under the node still shaded
  expect(lum(LIGHT_BG) - lum(p3), JSON.stringify(p3)).toBeGreaterThanOrEqual(1)
})

test('dark: the edge stays near invisible, as on the board, and the node still differs from the canvas', async ({ page }) => {
  await open(page, 1400, 'dark')
  for (const key of STATES) {
    const r = await rect(page, key)
    const e = await edge(page, r, DARK_BG)
    for (const s of [e.L, e.R, e.B, e.T]) if (s != null) expect(s, `${key} ${JSON.stringify(e)}`).toBeLessThanOrEqual(8)
    const y = r.y + r.height / 2
    const [inside, out] = await pixels(page, [
      [r.x + 1.5, y],
      [r.x - 3.5, y],
    ])
    if (green(out)) continue
    expect(Math.abs(lum(inside) - lum(out)), `${key} inside ${JSON.stringify(inside)} outside ${JSON.stringify(out)}`).toBeGreaterThanOrEqual(5)
  }
})
