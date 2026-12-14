// View maths for the canvas. A view maps graph space to screen space: screen = graph * s + t.
// (litegraph's DragAndScale keeps `offset` in graph units: t = offset * s.)

export interface View {
  s: number
  tx: number
  ty: number
}
export type Box = readonly [number, number, number, number]

export const MIN_SCALE = 0.25
export const MAX_SCALE = 2.5
/** a fit never zooms in past this */
export const FIT_MAX = 1.25
/** the grid the background dots and snapping share, in graph px */
export const GRID = 20

export const clampScale = (s: number) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, s))

export const toGraph = (v: View, x: number, y: number): [number, number] => [(x - v.tx) / v.s, (y - v.ty) / v.s]

/** The view at scale `k` (clamped) that keeps the graph point under screen point (px, py) in place. */
export function zoomAbout(v: View, k: number, px: number, py: number): View {
  const s = clampScale(k)
  const [gx, gy] = toGraph(v, px, py)
  return { s, tx: px - gx * s, ty: py - gy * s }
}

/** How much a wheel event zooms, as the demo: with its delta (a wheel notch of 100 is x1.16, a
 * trackpad's small deltas a little), as a power of e so queued steps add up. */
export function wheelZoomLog(e: { deltaY: number; deltaMode: number }): number {
  const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 100 : e.deltaY
  return -dy * 0.0015
}

/** The view that centres `box` in a `w` x `h` pane with a margin, scale capped at FIT_MAX. */
export function fitView(box: Box, w: number, h: number, margin = 44): View {
  const s = clampScale(Math.min(FIT_MAX, (w - 2 * margin) / Math.max(1, box[2]), (h - 2 * margin) / Math.max(1, box[3])))
  return { s, tx: w / 2 - (box[0] + box[2] / 2) * s, ty: h / 2 - (box[1] + box[3] / 2) * s }
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t
export const lerpView = (a: View, b: View, t: number): View => ({ s: lerp(a.s, b.s, t), tx: lerp(a.tx, b.tx, t), ty: lerp(a.ty, b.ty, t) })
export const easeOut = (t: number) => 1 - Math.pow(1 - t, 3)

/** Snap a coordinate to the grid only when it is within 8 screen px of a line, and never more than
 * a quarter cell, at any zoom. `line` is the line it caught (to light it), else null. */
export function snapNear(v: number, scale: number, grid = GRID): { v: number; line: number | null } {
  const g = Math.round(v / grid) * grid
  const limit = Math.min(8 / scale, grid / 4)
  return Math.abs(v - g) <= limit ? { v: g, line: g } : { v, line: null }
}

/** The base title: 13 px text in a 30 px bar (graph units, at 100 %). */
export const TITLE_PX = 13
export const TITLE_H = 30
/** The smallest title on screen, zoomed out. */
const READABLE_PX = 10.6

/** How much larger than its base size a title (and its bar) is drawn at scale `s`: zoomed out it
 * keeps about 10.6 screen px, zoomed in it is its own size. In quarter steps, rounded up, so the
 * layout that depends on it changes only now and then while zooming. */
export const titleScale = (s: number) => Math.max(1, Math.ceil((READABLE_PX / (TITLE_PX * s)) * 4 - 1e-9) / 4)
/** The title's size on screen at scale `s`. */
export const titlePx = (s: number) => TITLE_PX * titleScale(s) * s
/** The title bar's height (graph units) at scale `s`. */
export const titleBarH = (s: number) => Math.round(TITLE_H * titleScale(s))
