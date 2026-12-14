// The camera of a level change: one move through level 2's coordinates. Its scale changes
// geometrically (each frame zooms by the same factor) and the point it holds moves on a straight
// line, so a zoom of ×5 reads as steady. The picture of the other level rides the same move.
import { easeOut, type Box, type View } from '../domain/viewport'

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}
/** a similarity on screen: p -> k p + (x, y) (CSS `translate(x, y) scale(k)` about 0 0) */
export interface Similar {
  k: number
  x: number
  y: number
}
export interface Camera {
  /** the level-2 view at the start and at the end */
  from: View
  to: View
  /** the graph point the camera holds (the middle of what is entered), and where it is on screen at each end */
  g: readonly [number, number]
  c0: readonly [number, number]
  c1: readonly [number, number]
}

/** the whole change, as measured on the approved demo: entering zooms over the first half and
 * fades over the second; leaving zooms throughout */
export const LEVEL_MS = 300

/** the view that puts graph box `b` inside screen rect `r` */
export function mapInto(b: Box, r: Rect): View {
  const s = Math.max(0.02, Math.min(r.w / Math.max(1, b[2]), r.h / Math.max(1, b[3])))
  return { s, tx: r.x + r.w / 2 - (b[0] + b[2] / 2) * s, ty: r.y + r.h / 2 - (b[1] + b[3] / 2) * s }
}

/** the level-2 view `e` (0..1, already eased) of the way along */
export function viewAt(c: Camera, e: number): View {
  const s = Math.exp(Math.log(c.from.s) + (Math.log(c.to.s) - Math.log(c.from.s)) * e)
  const cx = c.c0[0] + (c.c1[0] - c.c0[0]) * e
  const cy = c.c0[1] + (c.c1[1] - c.c0[1]) * e
  return { s, tx: cx - c.g[0] * s, ty: cy - c.g[1] * s }
}

/** how the screen has moved since view `a`, now at view `v` (same graph): v ∘ a⁻¹ */
export function moved(a: View, v: View): Similar {
  const k = v.s / a.s
  return { k, x: v.tx - k * a.tx, y: v.ty - k * a.ty }
}

/** `m` then the inverse of `n`, applied to view `v`: where `v`'s picture stands once the screen
 * has moved by `m` relative to its final move `n` (so the result is `v` itself when m = n) */
export function relative(m: Similar, n: Similar, v: View): View {
  const k = m.k / n.k
  return { s: k * v.s, tx: k * (v.tx - n.x) + m.x, ty: k * (v.ty - n.y) + m.y }
}

const clamp01 = (t: number) => Math.min(1, Math.max(0, t))

/** One frame of entering, `t` (0..1) of the way: the camera zooms over the first half (level 1's
 * picture grows into the node), then level 2 fades in where it stands. */
export function enterFrame(c: Camera, t: number): { view: View; shot: Similar; live: number } {
  const view = viewAt(c, easeOut(clamp01(t / 0.5)))
  return { view, shot: moved(c.from, view), live: clamp01((t - 0.5) / 0.5) }
}

/** One frame of leaving, `t` (0..1) of the way: one zoom out for the whole time; level 2's
 * picture fades over the first half while it shrinks into its node, level 1 comes in over the
 * second. Level 1 is live: `l1` is its view at the end. */
export function leaveFrame(c: Camera, t: number, l1: View): { view: View; shot: Similar; shotOpacity: number; live: number } {
  const m = moved(c.from, viewAt(c, easeOut(clamp01(t))))
  const end = moved(c.from, c.to)
  return { view: relative(m, end, l1), shot: m, shotOpacity: 1 - clamp01(t / 0.5), live: clamp01((t - 0.5) / 0.5) }
}
