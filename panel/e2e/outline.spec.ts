import type { Page } from '@playwright/test'
import { expect, openPanel, test } from './helpers'

// A node stands off the canvas the way the board renders the approved design: a soft shadow under
// its whole shape, title band included, and a crisp thin line at its edge when zoomed out. Checked
// for every kind of node: the states, an any-time member and a level-2 node, light and dark.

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
}
type W = { __plm: { canvas: Hook } }

const LIGHT_BG = [0xfa, 0xfa, 0xfb]
const DARK_BG = [0x16, 0x18, 0x1d]
const STATES = ['s:menu', 's:list', 's:result']

const settle = (p: Page) => p.waitForFunction(() => !(window as unknown as W).__plm.canvas.busy())
const rect = (p: Page, k: string) => p.evaluate((key) => (window as unknown as W).__plm.canvas.nodeRect(key), k)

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

/** How dark a node's edge is on each side, as levels under what is behind it: at each of 5 points
 * along the side, the darkest of the pixel the edge crosses and the next two out; the median of
 * those. `lift`: how much lighter than behind the two pixels out are (a light ring), the median.
 * Behind is `bg`, or with `local` the pixel that many screen px out (a group's tint).
 * A side is null where a green ring is instead (the state the run stands in). */
async function edge(p: Page, r: Rect, bg: number[] | { local: number }, s = 1) {
  const side = async (pts: [number, number][], d: [number, number]) => {
    const rows = await Promise.all([0, 1, 2].map((k) => pixels(p, pts.map(([x, y]) => [x + d[0] * k, y + d[1] * k] as [number, number]))))
    if (rows.flat().some(green)) return null
    const base = Array.isArray(bg)
      ? pts.map(() => lum(bg))
      : (await pixels(p, pts.map(([x, y]) => [x + d[0] * bg.local, y + d[1] * bg.local] as [number, number]))).map(lum)
    const med = (v: number[]) => Math.round(v.sort((a, b) => a - b)[2])
    return {
      dark: med(pts.map((_, i) => Math.max(...rows.map((row) => base[i] - lum(row[i]))))),
      lift: med(pts.map((_, i) => Math.max(...rows.slice(1).map((row) => lum(row[i]) - base[i])))),
    }
  }
  const along = (a: number, b: number) => [0.3, 0.4, 0.5, 0.6, 0.7].map((f) => a + (b - a) * f)
  const x1 = r.x + r.width - 0.001
  const y1 = r.y + r.height - 0.001
  return {
    L: await side(along(r.y + r.height * 0.4, y1).map((y) => [r.x - 0.001, y]), [-1, 0]),
    R: await side(along(r.y + r.height * 0.4, y1).map((y) => [x1, y]), [1, 0]),
    B: await side(along(r.x, x1).map((x) => [x, y1]), [0, 1]),
    // beside the title band, below its rounded corner (8 graph units): the edge rings the whole node
    T: await side([10, 11, 12, 13, 14].map((dy) => [r.x - 0.001, r.y + dy * s]), [-1, 0]),
  }
}
type Edge = Awaited<ReturnType<typeof edge>>
interface Bands {
  under: [number, number]
  side: [number, number]
}

/** a node wholly on the canvas (zoomed in, one is cut by its side) */
async function onCanvas(page: Page, r: Rect) {
  const box = (await page.locator('canvas.gc-cv').boundingBox())!
  return r.x >= box.x + 12 && r.y >= box.y + 12 && r.x + r.width <= box.x + box.width - 12 && r.y + r.height <= box.y + box.height - 12
}

/** the edges of `keys` against the bands; at least one node is checked */
async function expectEdges(page: Page, keys: string[], bg: number[] | 'local' | 'lane', bands: Bands, where: string) {
  let checked = 0
  for (const key of keys) {
    const r = await rect(page, key)
    if (!r || !(await onCanvas(page, r))) continue
    const s = (await view(page)).s
    // behind a node in a group: its tint, past the shadow (about 3 px a zoom unit); an any-time
    // member sits 10 graph units inside its group's border, so it is read short of that
    const local = bg === 'lane' ? Math.min(10 * s - 2, 4 + 3 * s) : 4 + 3 * s
    const e = await edge(page, r, Array.isArray(bg) ? bg : { local: Math.round(local) }, s)
    const say = `${where} ${key} ${JSON.stringify(e)}`
    expectBands(e, bands, say)
    if (e.L || e.R || e.B) checked++
  }
  expect(checked, `${where}: no node was wholly on the canvas to check`).toBeGreaterThan(0)
}

function expectBands(e: Edge, bands: Bands, say: string) {
  if (e.B) {
    expect(e.B.dark, say).toBeGreaterThanOrEqual(bands.under[0])
    expect(e.B.dark, say).toBeLessThanOrEqual(bands.under[1])
  }
  for (const s of [e.L, e.R, e.T]) {
    if (!s) continue
    expect(s.dark, say).toBeGreaterThanOrEqual(bands.side[0])
    expect(s.dark, say).toBeLessThanOrEqual(bands.side[1])
  }
  // never a light ring
  for (const s of [e.L, e.R, e.B, e.T]) if (s) expect(s.lift, say).toBeLessThanOrEqual(3)
}

// What the board renders around a state node on the light canvas (levels under the canvas, the
// darkest pixel at the edge): under it 23-38, beside it 10-29, at the fit and zoomed views.
// Zoomed out the shadow alone is a 7-10 level smudge; the board shows a crisp line.
const STATE_BANDS: Bands = { under: [18, 50], side: [10, 45] }
// An any-time member, on its group's tint. The board keeps it folded away, so the reference is its
// CSS (0 1px 2px rgba(0,0,0,.1)) rendered by Chrome at the same zooms: under 19-22, beside 6-12;
// the ship draws it with the state's crisp line, a few levels darker.
const LANE_BANDS: Bands = { under: [12, 40], side: [5, 22] }
// A level-2 node, on its event group's tint: the board shows about 20 under it and 10 beside it.
const L2_BANDS: Bands = { under: [12, 28], side: [3, 16] }
// Dark: near invisible on the board, and never a light ring.
const DARK_BANDS: Bands = { under: [-3, 8], side: [-3, 8] }

const view = (p: Page) => p.evaluate(() => (window as unknown as W).__plm.canvas.view())
/** zoom in with the wheel over the node (at fx of its width), which stays put under the pointer;
 * each click x1.12 (the wheel zooms by its delta: exp(0.0015 per deltaY)) */
async function zoomAt(page: Page, key: string, clicks: number, fx = 0.5) {
  const r = (await rect(page, key))!
  await page.mouse.move(r.x + r.width * fx, r.y + r.height / 2)
  for (let i = 0; i < clicks; i++) await page.mouse.wheel(0, -Math.log(1.12) / 0.0015)
  await settle(page)
}

for (const width of [1400, 400]) {
  test(`light, ${width} px: every state's edge reads as the board's thin line, under it, beside it and beside its title`, async ({ page }) => {
    await open(page, width, 'light')
    await expectEdges(page, STATES, LIGHT_BG, STATE_BANDS, `${width} fit`)
    // zoomed in: the soft shadow carries the edge, as on the board
    const s0 = (await view(page)).s
    await zoomAt(page, 's:list', 4)
    expect((await view(page)).s).toBeGreaterThan(s0 * 1.3)
    await expectEdges(page, STATES, LIGHT_BG, STATE_BANDS, `${width} zoomed`)
  })
}

/** level 1 with the any-time group open */
async function openAnyTime(page: Page) {
  const t = (await page.evaluate(() => (window as unknown as W).__plm.canvas.groupTitle('g:any')))!
  if (t.folded) {
    await page.mouse.click(t.x + 8, t.y + t.height / 2)
    await page.mouse.move(2, 2)
    await settle(page)
  }
}
const LANES = ['e:close_popup']

/** level 2 of menu with every event group open */
async function openLevel2(page: Page) {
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
}
// the global event's nodes (it did not fire, so they have no ring)
const L2 = ['n:close_popup:frame:0', 'n:close_popup:conditions:0', 'n:close_popup:decide:0', 'n:close_popup:actions:0']

test('light: an any-time member\'s edge on its group tint, at the 1400 px fit, zoomed, and zoomed in from 400 px', async ({ page }) => {
  await open(page, 1400, 'light')
  await openAnyTime(page)
  await expectEdges(page, LANES, 'lane', LANE_BANDS, '1400 fit')
  await zoomAt(page, LANES[0], 2)
  await expectEdges(page, LANES, 'lane', LANE_BANDS, '1400 zoomed')
  // at the 400 px fit (zoom 0.28) the member is 3 px from its group's border, too close to read
  // the tint behind it: zoom in first
  await open(page, 400, 'light')
  await openAnyTime(page)
  await zoomAt(page, LANES[0], 10, 0.05)
  expect((await view(page)).s).toBeGreaterThanOrEqual(0.6)
  await expectEdges(page, LANES, 'lane', LANE_BANDS, '400 zoomed')
})

for (const width of [1400, 400]) {

  test(`light, ${width} px: a level-2 node's edge on its event group's tint reads as the board's`, async ({ page }) => {
    await open(page, width, 'light')
    await openLevel2(page)
    await expectEdges(page, L2, 'local', L2_BANDS, `${width} level 2`)
    await zoomAt(page, 'n:close_popup:decide:0', 3)
    await expectEdges(page, L2, 'local', L2_BANDS, `${width} level 2 zoomed`)
  })
}

test('light: zoomed in, the shadow under the node widens with the zoom (it is in graph units)', async ({ page }) => {
  await open(page, 1400, 'light')
  await zoomAt(page, 's:list', 4)
  const r = (await rect(page, 's:list'))!
  const [p3] = await pixels(page, [[r.x + r.width / 2, r.y + r.height + 2.5]])
  // 3 px under the node still shaded
  expect(lum(LIGHT_BG) - lum(p3), JSON.stringify(p3)).toBeGreaterThanOrEqual(1)
})

test('dark: every kind of node keeps a near invisible edge, never a light ring, as on the board', async ({ page }) => {
  await open(page, 1400, 'dark')
  await expectEdges(page, STATES, DARK_BG, DARK_BANDS, 'dark states')
  for (const key of STATES) {
    // the node itself still differs from the canvas
    const r = (await rect(page, key))!
    const y = r.y + r.height / 2
    const [inside, out] = await pixels(page, [
      [r.x + 1.5, y],
      [r.x - 3.5, y],
    ])
    if (green(out)) continue
    expect(Math.abs(lum(inside) - lum(out)), `${key} inside ${JSON.stringify(inside)} outside ${JSON.stringify(out)}`).toBeGreaterThanOrEqual(5)
  }
  await openAnyTime(page)
  await expectEdges(page, LANES, 'lane', DARK_BANDS, 'dark any-time')
  await openLevel2(page)
  await expectEdges(page, L2, 'local', DARK_BANDS, 'dark level 2')
})
