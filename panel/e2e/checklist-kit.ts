// Shared by the checklist-*.spec.ts files: the spec's expectations checklist and the approved-board
// behaviours, walked with real pointer and keyboard input. Every test here runs two guards: no
// console error or page error (helpers.ts), and no sideways scroll at the end of the test.
import type { Page } from '@playwright/test'
import { AHEAD, ahead, coarse, CUBIC_OUT, EASE, type Sample } from './glide'
import { expect, openPanel, test as guarded } from './helpers'

export { expect }

export const test = guarded.extend<{ noSideways: void }>({
  noSideways: [
    async ({ page }, use) => {
      await use()
      const r = await page.evaluate(() => {
        const s = document.scrollingElement ?? document.documentElement
        return { sw: s.scrollWidth, cw: s.clientWidth }
      })
      expect(r.sw, 'sideways scroll').toBeLessThanOrEqual(r.cw)
    },
    { auto: true },
  ],
})

export interface Rect {
  x: number
  y: number
  width: number
  height: number
  hidden?: boolean
}
export interface GroupRect extends Rect {
  folded: boolean
  fullHeight: number
  fade: number
  shrink: number
  hidden: boolean
}
export interface View {
  s: number
  tx: number
  ty: number
}
export interface Wire {
  a: string
  b: string
  count: number
  sa: string
  sb: string
  ends: [number, number][]
  mid: [number, number]
}
export interface Hook {
  view(): View
  toGraph(x: number, y: number): [number, number]
  toClient(x: number, y: number): [number, number]
  nodeRect(key: string): Rect | null
  nodeKeys(): string[]
  level(): string
  groups(): { key: string; eid: string | null; title: string; folded: boolean }[]
  groupTitle(key: string): GroupRect | null
  enterPoint(sid: string): [number, number] | null
  preview(key: string): { m: number; evaluated: boolean; line: string } | null
  focused(): string | null
  busy(): boolean
  selected(): string[]
  canvasSelected(): string[]
  selectedGroups(): string[]
  pos(key: string): [number, number] | null
  size(key: string): [number, number] | null
  wires(): Wire[]
  wires2(): { a: string; b: string; p: [number, number]; q: [number, number] }[]
  guides(): unknown[]
  flash(): { a: string; b: string; k: number } | null
  /** the run document, and replacing it (as a live run's next poll would) */
  doc(): unknown
  setDoc(d: unknown): void
}
export type W = { __plm: { canvas: Hook } }

/** the canvas test hook (`window.__plm.canvas`, ?e2e=1), called in the page */
export const cv = (p: Page) => ({
  view: () => p.evaluate(() => (window as unknown as W).__plm.canvas.view()),
  toGraph: (x: number, y: number) => p.evaluate(([a, b]) => (window as unknown as W).__plm.canvas.toGraph(a, b), [x, y] as const),
  toClient: (x: number, y: number) => p.evaluate(([a, b]) => (window as unknown as W).__plm.canvas.toClient(a, b), [x, y] as const),
  nodeRect: (k: string) => p.evaluate((key) => (window as unknown as W).__plm.canvas.nodeRect(key), k),
  nodeKeys: () => p.evaluate(() => (window as unknown as W).__plm.canvas.nodeKeys()),
  level: () => p.evaluate(() => (window as unknown as W).__plm.canvas.level()),
  groups: () => p.evaluate(() => (window as unknown as W).__plm.canvas.groups()),
  groupTitle: (k: string) => p.evaluate((key) => (window as unknown as W).__plm.canvas.groupTitle(key), k),
  enterPoint: (sid: string) => p.evaluate((s) => (window as unknown as W).__plm.canvas.enterPoint(s), sid),
  preview: (k: string) => p.evaluate((key) => (window as unknown as W).__plm.canvas.preview(key), k),
  focused: () => p.evaluate(() => (window as unknown as W).__plm.canvas.focused()),
  selected: () => p.evaluate(() => (window as unknown as W).__plm.canvas.selected()),
  canvasSelected: () => p.evaluate(() => (window as unknown as W).__plm.canvas.canvasSelected()),
  selectedGroups: () => p.evaluate(() => (window as unknown as W).__plm.canvas.selectedGroups()),
  pos: (k: string) => p.evaluate((key) => (window as unknown as W).__plm.canvas.pos(key), k),
  size: (k: string) => p.evaluate((key) => (window as unknown as W).__plm.canvas.size(key), k),
  wires: () => p.evaluate(() => (window as unknown as W).__plm.canvas.wires()),
  wires2: () => p.evaluate(() => (window as unknown as W).__plm.canvas.wires2()),
  flash: () => p.evaluate(() => (window as unknown as W).__plm.canvas.flash()),
})

export const settle = (p: Page) => p.waitForFunction(() => !(window as unknown as W).__plm.canvas.busy())
export const isOpen = (p: Page) => p.locator('.work').evaluate((e) => !e.classList.contains('closed'))
export const pct = (p: Page) => p.locator('.cc-pct')
export const slider = (p: Page) => p.locator('[data-region="timeline"] .tl-track')
export const insp = (p: Page) => p.locator('[data-region="inspector"]')
export const box = async (p: Page, sel: string) => (await p.locator(sel).first().boundingBox())!

/** Open the panel with the canvas hooks, wait until level 1 is drawn and still. */
export async function open(page: Page, width = 1200, theme: 'light' | 'dark' = 'light', extra: { run?: string } = {}) {
  await openPanel(page, { width, theme, e2e: true, scenario: extra.run ? 'toy' : undefined, run: extra.run })
  await expect(page.locator('.work.ready')).toBeVisible({ timeout: 30_000 })
  await page.waitForFunction(() => !!(window as unknown as W).__plm?.canvas?.nodeRect('s:menu'), null, { timeout: 30_000 })
  await settle(page)
}

/** a point on a node's title bar, clear of its status dot and its |→ */
export async function title(p: Page, key: string) {
  const r = (await cv(p).nodeRect(key))!
  // clear of the title dot (it collapses the node), which reaches 30 px in at a zoom over 100 %
  return { x: r.x + r.width / 2, y: r.y + 10 }
}
export async function closeInspector(page: Page) {
  if (!(await isOpen(page))) return
  await page.getByRole('button', { name: /^Close/ }).first().click()
  await expect.poll(() => isOpen(page)).toBe(false)
  await settle(page)
}

/** every node rect and group title on screen */
async function thingRects(page: Page): Promise<Rect[]> {
  const rects: Rect[] = []
  for (const k of await cv(page).nodeKeys()) {
    const r = await cv(page).nodeRect(k)
    if (r && !r.hidden) rects.push(r)
  }
  for (const gr of await cv(page).groups()) {
    const r = await cv(page).groupTitle(gr.key)
    if (r && !r.hidden) rects.push({ ...r, height: Math.max(r.height, r.fullHeight) })
  }
  return rects
}
/** A point on the canvas that is on nothing: clear of every node and group (40 px around), and the
 * canvas itself, not a control over it, is what is there. */
export async function emptyPoint(page: Page, fromFar = false): Promise<{ x: number; y: number }> {
  const b = (await page.locator('.gc-cv').boundingBox())!
  const rects = await thingRects(page)
  const pad = 40
  const ys: number[] = []
  const xs: number[] = []
  for (let y = b.y + 60; y < b.y + b.height - 40; y += 20) ys.push(y)
  for (let x = b.x + 30; x < b.x + b.width - 30; x += 20) xs.push(x)
  if (fromFar) {
    ys.reverse()
    xs.reverse()
  }
  for (const y of ys)
    for (const x of xs) {
      if (rects.some((r) => x > r.x - pad && x < r.x + r.width + pad && y > r.y - pad && y < r.y + r.height + pad)) continue
      const onCanvas = await page.evaluate(([px, py]) => document.elementFromPoint(px, py)?.classList.contains('gc-cv') ?? false, [x, y])
      if (onCanvas) return { x, y }
    }
  throw new Error('no empty canvas space')
}

/** press at `at`, move by (dx, dy) in two legs, release; `mods` held throughout */
export async function dragBy(page: Page, at: { x: number; y: number }, dx: number, dy: number, mods: string[] = []) {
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

export async function enter(page: Page, sid: string) {
  const [x, y] = (await cv(page).enterPoint(sid))!
  await page.mouse.click(x, y)
  await expect.poll(() => cv(page).level()).toBe(`state:${sid}`)
  await settle(page)
}
export async function leave(page: Page) {
  await page.locator('.gc-cv').focus()
  await page.keyboard.press('Backspace')
  await expect.poll(() => cv(page).level()).toBe('states')
  await settle(page)
}

/** go to step `i` from the timeline's keyboard */
export async function stepTo(page: Page, i: number) {
  await slider(page).focus()
  await page.keyboard.press('Home')
  for (let k = 0; k < i; k++) await page.keyboard.press('ArrowRight')
  await expect(slider(page)).toHaveAttribute('aria-valuenow', String(i))
}

// ---------------------------------------------------------------- motion, frame by frame

/** What one frame reads: an element's box side, its opacity or transform, or the canvas view. */
export type Probe =
  | { sel: string; rect: 'x' | 'y' | 'width' | 'height' }
  | { sel: string; style: 'opacity' | 'tx' | 'ty' | 'scale' }
  | { view: 's' | 'tx' | 'ty' }
  | { group: string; part: 'fullHeight' | 'fade' | 'shrink' }
  | { node: string; part: 'height' | 'm' }
  | { flash: true }
  /** the canvas pixel at a client point: how much bluer than red it is (b - r) */
  | { px: [number, number] }
export interface Frame {
  t: number
  v: Record<string, number | null>
}

/** Read `probes` on every animation frame for `ms` (page time) while `act` runs. A frame's values are
 * read once every animation callback of that frame has run, and stamped with the clock they move by: the
 * frame's own time for CSS, the time its callbacks run for the canvas (its tweens ask performance.now()).
 * Read in a callback of our own, the canvas' values were the frame
 * before's: no matter while frames are even, but on a loaded computer a 200 ms move measured 140 to 300.
 * A ResizeObserver is what runs after them all in the same frame, so each frame resizes a hidden element. */
export async function framesOf(page: Page, probes: Record<string, Probe>, act: () => Promise<unknown>, ms = 700): Promise<Frame[]> {
  await page.evaluate(() => ((window as unknown as { __frames: unknown }).__frames = null))
  await page.evaluate(
    ([probes, ms]) => {
      const hook = (window as unknown as W).__plm?.canvas
      const read = (p: Probe): number | null => {
        if ('view' in p) return hook.view()[p.view]
        if ('flash' in p) return hook.flash()?.k ?? null
        if ('px' in p) {
          const c = document.querySelector<HTMLCanvasElement>('canvas.gc-cv')!
          const b = c.getBoundingClientRect()
          const q = c.width / b.width
          const d = c.getContext('2d')!.getImageData(Math.floor((p.px[0] - b.left) * q), Math.floor((p.px[1] - b.top) * q), 1, 1).data
          return d[2] - d[0]
        }
        if ('group' in p) {
          const g = hook.groupTitle(p.group)
          return g ? g[p.part] : null
        }
        if ('node' in p) {
          if (p.part === 'm') return hook.preview(p.node)?.m ?? null
          return hook.nodeRect(p.node)?.height ?? null
        }
        const e = document.querySelector<HTMLElement>(p.sel)
        if (!e) return null
        if ('rect' in p) return e.getBoundingClientRect()[p.rect]
        const c = getComputedStyle(e)
        if (c.display === 'none') return null
        if (p.style === 'opacity') return +c.opacity
        const m = new DOMMatrixReadOnly(c.transform === 'none' ? undefined : c.transform)
        return p.style === 'tx' ? m.e : p.style === 'ty' ? m.f : m.a
      }
      const out: Frame[] = []
      ;(window as unknown as { __framesLive: Frame[] }).__framesLive = out
      const drawn = Object.values(probes).some((p) => 'view' in p || 'flash' in p || 'group' in p || 'node' in p)
      const t0 = performance.now()
      const bell = document.createElement('div')
      bell.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;visibility:hidden;pointer-events:none;contain:strict'
      document.body.append(bell)
      let at: number | null = null
      const after = new ResizeObserver(() => {
        if (at === null) return // the first call, made by observe()
        const v: Record<string, number | null> = {}
        for (const [k, p] of Object.entries(probes)) v[k] = read(p)
        out.push({ t: at - t0, v })
        at = null
      })
      after.observe(bell)
      const tick = (now: number) => {
        if (now - t0 >= ms) {
          after.disconnect()
          bell.remove()
          ;(window as unknown as { __frames: unknown }).__frames = out
          return
        }
        at = drawn ? performance.now() : now
        bell.style.width = bell.style.width === '1px' ? '2px' : '1px'
        requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    },
    [probes, ms] as const,
  )
  // a few still frames first: what it was before the act
  await page.waitForFunction(() => (window as unknown as { __framesLive: unknown[] }).__framesLive.length >= 3)
  await act()
  await page.waitForFunction(() => !!(window as unknown as { __frames: unknown }).__frames, null, { timeout: ms + 10_000 })
  return page.evaluate(() => (window as unknown as { __frames: Frame[] }).__frames)
}

export interface Change {
  /** the change's length in ms: from the first frame that moved to the first at the end value (each is
   * up to a frame after the moment it stands for, so the two errors cancel) */
  ms: number
  /** frames strictly between the start and end values */
  between: number
  from: number
  to: number
  /** progress 0..1 against time since the last still frame, for each in-between frame */
  curve: { t: number; p: number }[]
  /** on the same clock: when the first moved frame and the first frame at the end value were taken */
  firstT: number
  endT: number
  /** the last still frame, and on to the first at the end value */
  samples: Sample[]
  /** the value only went one way */
  monotonic: boolean
}
/** The one change of `key` in `fr`: from its first value to its last. Null when it never changed. */
export function changeOf(fr: Frame[], key: string, eps = 0.01): Change | null {
  const vals = fr.map((f) => f.v[key])
  const first = vals.findIndex((v) => v !== null)
  if (first < 0) return null
  const from = vals[first]!
  let lastIdx = vals.length - 1
  while (lastIdx > 0 && vals[lastIdx] === null) lastIdx--
  const to = vals[lastIdx]!
  const i0 = vals.findIndex((v, i) => i > first && v !== null && Math.abs(v - from) > eps)
  if (i0 < 0) return null
  let i1 = lastIdx
  while (i1 > i0 && vals[i1 - 1] !== null && Math.abs(vals[i1 - 1]! - to) <= eps) i1--
  const span = Math.abs(to - from) || 1
  const t0 = fr[i0 - 1].t
  const curve = fr.slice(i0, i1).map((f) => ({ t: f.t - t0, p: (f.v[key]! - from) / (to - from || 1) }))
  let monotonic = true
  for (let i = i0; i <= i1; i++) if (vals[i] !== null && vals[i - 1] !== null && Math.sign(to - from) * (vals[i]! - vals[i - 1]!) < -eps * span) monotonic = false
  return { firstT: fr[i0].t - t0, endT: fr[i1].t - t0, ms: fr[i1].t - fr[i0].t, between: fr.slice(i0, i1).filter((f) => f.v[key] !== null && Math.abs(f.v[key]! - to) > eps).length, from, to, curve, monotonic, samples: fr.slice(i0 - 1, i1 + 1).filter((f) => f.v[key] !== null).map((f) => ({ t: f.t, v: f.v[key]! })) }
}

/** From the first frame where any of `keys` had moved to the first frame where all had stopped (ms). */
export function spanOf(fr: Frame[], keys: string[], eps = 1e-3): number {
  const moved = (i: number) => keys.some((k) => {
    const a = fr[i - 1].v[k]
    const b = fr[i].v[k]
    return (a === null) !== (b === null) || (a !== null && b !== null && Math.abs(a - b) > eps)
  })
  let i0 = -1
  let i1 = -1
  for (let i = 1; i < fr.length; i++)
    if (moved(i)) {
      if (i0 < 0) i0 = i
      i1 = i
    }
  return i0 < 0 ? 0 : fr[i1].t - fr[i0].t
}
/** The same from the last still frame before it: a change made at once takes one frame, a move its time. */
export function tookOf(fr: Frame[], keys: string[], eps = 1e-3): number {
  const moved = (i: number) => keys.some((k) => (fr[i - 1].v[k] === null) !== (fr[i].v[k] === null) || Math.abs((fr[i].v[k] ?? 0) - (fr[i - 1].v[k] ?? 0)) > eps)
  const at = fr.map((_, i) => i).filter((i) => i > 0 && moved(i))
  return at.length ? fr[at.at(-1)!].t - fr[at[0] - 1].t : 0
}

/** The motion's length found from all its frames: the start (between the last still frame and the
 * first moved one) and the length that put every in-between frame nearest `curve`, with the motion
 * all but done by the first frame at the end value. A late or dropped frame on a loaded machine
 * moves one end of a frame count; it does not move this. `err` is the largest gap left. */
export function fitCurve(c: Change, curve = EASE): { ms: number; err: number } {
  let best = { ms: c.ms, err: Infinity }
  for (let s = 0; s <= c.firstT; s += 1)
    for (let d = 40; d <= 600; d += 2) {
      if (curve(Math.min(1, (c.endT - s) / d)) < 0.97) continue
      let worst = 0
      for (const f of c.curve) worst = Math.max(worst, Math.abs(f.p - curve(Math.min(1, Math.max(0, (f.t - s) / d)))))
      if (worst < best.err - 1e-9) best = { ms: d, err: worst }
    }
  return best
}

/** It took `ms` ±40 along `curve`, one way only, and no frame is ahead of its time. Where the frames
 * were long, its length is known no better than one of them. */
export function expectMotion(c: Change | null, what: string, curve?: (t: number) => number, ms = 180) {
  expect(c, `${what}: it moved`).not.toBeNull()
  let len = c!.ms
  if (curve && c!.curve.length >= 3) {
    const fit = fitCurve(c!, curve)
    len = fit.ms
    expect(fit.err, `${what}: off the curve`).toBeLessThan(0.15)
  }
  const give = 40 + coarse(c!.samples)
  expect(len, `${what}: duration`).toBeGreaterThan(ms - give)
  expect(len, `${what}: duration`).toBeLessThan(ms + give)
  expect(ahead(c!.samples, ms, curve ?? CUBIC_OUT), `${what}: no jump`).toBeLessThan(AHEAD)
  expect(c!.monotonic, `${what}: one way only`).toBe(true)
}
