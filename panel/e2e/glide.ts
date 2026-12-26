// Whether something moved smoothly, asked in a way that holds at any frame rate. Counting the frames
// caught in between does not: a slow computer draws two of them in 180 ms, and one now and then.

/** cubic-bezier(x1, y1, x2, y2) as a function of time 0..1 */
export function bezier(x1: number, y1: number, x2: number, y2: number) {
  return (t: number) => {
    let lo = 0
    let hi = 1
    for (let i = 0; i < 40; i++) {
      const m = (lo + hi) / 2
      const x = 3 * (1 - m) ** 2 * m * x1 + 3 * (1 - m) * m * m * x2 + m ** 3
      if (x < t) lo = m
      else hi = m
    }
    const m = (lo + hi) / 2
    return 3 * (1 - m) ** 2 * m * y1 + 3 * (1 - m) * m * m * y2 + m ** 3
  }
}
/** the panel's `--ease` */
export const EASE = bezier(0.2, 0.7, 0.3, 1)
/** cubic ease-out, the canvas' own tweens (domain/viewport.ts easeOut) */
export const CUBIC_OUT = (t: number) => 1 - (1 - t) ** 3

export interface Sample {
  /** the frame's own time (what requestAnimationFrame hands its callback), which CSS moves by */
  t: number
  /** when the value was read (performance.now()), which a tween of our own moves by; else `t` */
  n?: number
  v: number
}

/** How far the frames of `fr` run ahead of a move of `ms` along `curve`: the largest gap, in parts of
 * the whole way, between where a frame is and the furthest it can be in the time since the last still
 * frame. A move stays at 0 or below however few frames are drawn; a jump, whole or part of the way,
 * is far above it wherever frames come faster than the move. Infinity when nothing moved.
 * `began`: the start time of the animation that moves it, when there is one. It holds still until the
 * browser has started it, which a slow computer may do frames later, counting from the earlier time. */
export function ahead(fr: Sample[], ms: number, curve = EASE, began: number | null = null): number {
  const from = fr[0]?.v
  const to = fr.at(-1)?.v
  if (from === undefined || to === undefined || from === to) return Infinity
  const part = (v: number) => (v - from) / (to - from)
  const first = fr.findIndex((f) => Math.abs(part(f.v)) > 0.01)
  const t0 = Math.min(fr[first - 1].t, began ?? Infinity)
  return Math.max(...fr.slice(first).map((f) => part(f.v) - curve(Math.min(1, ((f.n ?? f.t) - t0) / ms))))
}
/** what `ahead` may be: rounding, and a clock read a little early */
export const AHEAD = 0.12

/** How much longer than a 60 Hz frame the longest of `fr` was (ms): a length read off the frames is no
 * surer than that. */
export const coarse = (fr: { t: number }[]) => Math.max(0, ...fr.map((f, i) => (i ? f.t - fr[i - 1].t - 17 : 0)))
