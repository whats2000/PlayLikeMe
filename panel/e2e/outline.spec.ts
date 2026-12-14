import type { Page } from '@playwright/test'
import { expect, openPanel, test } from './helpers'

// A node stands off the canvas the way the approved design draws it: a soft shadow under its
// whole shape, title band included, so a white node on the light canvas has an edge.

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

const darkerBy = (px: number[], bg: number[]) => bg[0] + bg[1] + bg[2] - (px[0] + px[1] + px[2])

/** How much darker than the light canvas a node's edge is at each point: the darker of the pixel
 * the edge crosses and the next one out. With no shadow both are a blend of the white node and
 * the canvas, never darker than the canvas, at any zoom. */
async function edgeShade(p: Page, pts: [number, number][], out: [number, number]): Promise<number[]> {
  const a = await pixels(p, pts)
  const b = await pixels(p, pts.map(([x, y]) => [x + out[0], y + out[1]] as [number, number]))
  return a.map((px, i) => Math.max(darkerBy(px, LIGHT_BG), darkerBy(b[i], LIGHT_BG)))
}

for (const width of [1400, 400]) {
  test(`light, ${width} px: every state's edge is darker than the canvas, under it and beside its title band`, async ({ page }) => {
    await open(page, width, 'light')
    for (const key of STATES) {
      const r = await rect(page, key)
      const under: [number, number][] = []
      for (let f = 0.3; f <= 0.71; f += 0.05) under.push([r.x + r.width * f, r.y + r.height - 0.01])
      const u = await edgeShade(page, under, [0, 1])
      // most of the strip is shaded (a grid dot or a wire may cross it)
      expect(u.filter((d) => d >= 9).length, `${key} under ${JSON.stringify(u)}`).toBeGreaterThanOrEqual(Math.ceil(under.length * 0.7))
      // the title band too: the shadow is under the whole shape
      const left: [number, number][] = [5, 6, 7].map((dy) => [r.x + 0.01, r.y + dy])
      const l = await edgeShade(page, left, [-1, 0])
      expect(l.filter((d) => d >= 6).length, `${key} beside the title ${JSON.stringify(l)}`).toBeGreaterThanOrEqual(2)
    }
  })
}

test('light: zoomed in, the edge is still there and wider (it is in graph units)', async ({ page }) => {
  await open(page, 1400, 'light')
  const r0 = await rect(page, 's:list')
  const at = { x: r0.x + r0.width / 2, y: r0.y + r0.height / 2 }
  await page.mouse.move(at.x, at.y)
  for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -200)
  await settle(page)
  const r = await rect(page, 's:list')
  expect(r.width).toBeGreaterThan(r0.width * 1.5)
  const col = (dy: number): [number, number] => [r.x + r.width / 2, r.y + r.height + dy]
  const [p1, p3] = await pixels(page, [col(0.5), col(2.5)])
  expect(darkerBy(p1, LIGHT_BG), JSON.stringify(p1)).toBeGreaterThanOrEqual(9)
  // 3 px under the node still shaded: the blur grew with the zoom
  expect(darkerBy(p3, LIGHT_BG), JSON.stringify(p3)).toBeGreaterThanOrEqual(3)
})

test('dark: the node edge differs from the canvas beside it, and no light ring is drawn', async ({ page }) => {
  await open(page, 1400, 'dark')
  for (const key of STATES) {
    const r = await rect(page, key)
    const y = r.y + r.height / 2
    const [inside, out] = await pixels(page, [
      [r.x + 1.5, y],
      [r.x - 0.5, y],
    ])
    // the state the run stands in shows its green ring there instead
    if (out[1] > out[0] + 60) continue
    expect(darkerBy(out, DARK_BG), `${key} outside ${JSON.stringify(out)}`).toBeGreaterThanOrEqual(0)
    expect(Math.abs(darkerBy(inside, out)), `${key} inside ${JSON.stringify(inside)} outside ${JSON.stringify(out)}`).toBeGreaterThanOrEqual(15)
  }
})
