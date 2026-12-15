// A wire's arrowhead, the way drawing tools do it: the head points the way the wire runs where it
// ends, and the wire stops at the head's base instead of running through it.
import { bezierAt, type Bezier } from './level1'

/** the head's tip stops this far short of the wire's end (graph px), on the end's ring */
export const ARROW_GAP = 3
/** the head's length, tip to base (graph px) */
export const ARROW_LEN = 9

export interface ArrowHead {
  tip: [number, number]
  base: [number, number]
  /** unit vector from base to tip */
  dir: [number, number]
  /** where the base sits on the curve: the wire is drawn up to here */
  t: number
}

/** the t, counted back from the end, where the curve first lies `dist` from `from` */
function tBack(B: Bezier, from: readonly number[], dist: number, t1 = 1): number {
  const away = (t: number) => {
    const p = bezierAt(B, t)
    return Math.hypot(p[0] - from[0], p[1] - from[1])
  }
  let hi = t1
  let lo = t1
  const step = 1 / 256
  while (lo > 0 && away(lo) < dist) {
    hi = lo
    lo = Math.max(0, lo - step)
  }
  if (lo <= 0) return 0
  for (let k = 0; k < 30; k++) {
    const m = (lo + hi) / 2
    if (away(m) < dist) hi = m
    else lo = m
  }
  return (lo + hi) / 2
}

/** the arrowhead at the end of `B` (its last point) */
export function arrowAt(B: Bezier, gap = ARROW_GAP, len = ARROW_LEN): ArrowHead {
  const tt = tBack(B, B[3], gap)
  const tip = bezierAt(B, tt)
  const t = tBack(B, tip, len, tt)
  const base = bezierAt(B, t)
  const L = Math.hypot(tip[0] - base[0], tip[1] - base[1]) || 1
  return { tip, base, dir: [(tip[0] - base[0]) / L, (tip[1] - base[1]) / L], t }
}

const lerp = (a: readonly number[], b: readonly number[], t: number): [number, number] => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
]

/** the part of `B` between t0 and t1, as its own curve */
export function trimBezier(B: Bezier, t0: number, t1: number): Bezier {
  if (t0 <= 0 && t1 >= 1) return B
  // cut at t1, then cut the front piece at t0 measured on it
  const head = (C: Bezier, t: number): Bezier => {
    const a = lerp(C[0], C[1], t)
    const b = lerp(C[1], C[2], t)
    const c = lerp(C[2], C[3], t)
    const d = lerp(a, b, t)
    const e = lerp(b, c, t)
    return [[C[0][0], C[0][1]], a, d, lerp(d, e, t)]
  }
  const rev = (C: Bezier): Bezier => [C[3], C[2], C[1], C[0]]
  const front = t1 >= 1 ? B : head(B, t1)
  if (t0 <= 0) return front
  const u = t0 / t1
  return rev(head(rev(front), 1 - u))
}

/** a right-angle wire's head at its last point, and the wire as drawn: it stops at the head's base,
 * or at its last corner when the last run is shorter than the head */
export function polyArrow(pts: readonly (readonly [number, number])[], gap = ARROW_GAP, len = ARROW_LEN): { head: ArrowHead; pts: [number, number][] } {
  const q = pts[pts.length - 1]
  const p = pts[pts.length - 2]
  const L = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1
  const dir: [number, number] = [(q[0] - p[0]) / L, (q[1] - p[1]) / L]
  const tip: [number, number] = [q[0] - dir[0] * gap, q[1] - dir[1] * gap]
  const base: [number, number] = [tip[0] - dir[0] * len, tip[1] - dir[1] * len]
  const body = pts.slice(0, -1).map((v) => [v[0], v[1]] as [number, number])
  if (L > gap + len) body.push(base)
  return { head: { tip, base, dir, t: 1 }, pts: body }
}
