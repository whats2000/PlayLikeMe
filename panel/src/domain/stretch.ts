// The part of a run the panel holds. A run may go on for days: only a stretch of its steps is
// here, and what came before it is counted (`run.before`), as the daemon counts it.
import type { Before, Overview, UiRunInfo, UiStep } from '../api/contract'
import { firedAt, waits } from './edges'

/** the most steps held at once, as the daemon's own limit */
export const MAX_STEPS = 10_000
/** minutes the log and the timeline may show */
export const RANGES: readonly number[] = [5, 15, 60]

export interface Span {
  from: number
  to: number
}

/** The run is longer than what is shown of it: it is read in stretches. */
export function isLong(run: Pick<UiRunInfo, 'wall_start' | 'wall_end' | 'steps_total'>, rangeMs: number): boolean {
  return (run.wall_end ?? 0) - (run.wall_start ?? 0) > rangeMs || run.steps_total > MAX_STEPS
}

/** `len` ms of the run with `at` in the middle; at an end of the run, up to that end. */
export function spanAt(at: number, run: Span, len: number): Span {
  const from = Math.max(run.from, Math.min(run.to, at + len / 2) - len)
  return { from, to: Math.min(run.to, from + len) }
}

/** the shortest time that can be picked on the overview */
export const MIN_SPAN = 1000
/** The time picked by a drag over the overview from `a` to `b`: at least a second, within the run,
 * and no more steps than can be held. It stops at that many, on the side the drag goes to. */
export function picked(a: number, b: number, run: Span, buckets: Overview['buckets'], barMs: number): Span {
  const right = b >= a
  let room = MAX_STEPS
  let end = right ? Math.min(b, run.to) : Math.max(b, run.from)
  for (const k of right ? buckets : [...buckets].reverse()) {
    const [from, to] = [Math.max(k.t, run.from), Math.min(k.t + barMs, run.to)]
    // the part of this bar the drag went over, and its steps
    const over = right ? Math.min(to, end) - Math.max(from, a) : Math.min(to, a) - Math.max(from, end)
    if (over <= 0 || to <= from) continue
    const steps = (k.steps * over) / (to - from)
    if (steps > room) {
      const ms = (over * room) / steps
      end = right ? Math.max(from, a) + ms : Math.min(to, a) - ms
      break
    }
    room -= steps
  }
  const [from, to] = right ? [a, Math.max(end, a + MIN_SPAN)] : [Math.min(end, a - MIN_SPAN), a]
  // at an end of the run it is still that long
  const off = Math.max(0, run.from - from) - Math.max(0, to - run.to)
  return { from: Math.max(run.from, from + off), to: Math.min(run.to, to + off) }
}
/** a length of time in words: 20 s, 37 min, 1.5 h */
export function lengthName(t: (key: string, of: { n: number }) => string, ms: number): string {
  if (ms < 59_500) return t('range.sec', { n: Math.max(1, Math.round(ms / 1000)) })
  const m = Math.round(ms / 60_000)
  return m < 60 ? t('range.min', { n: m }) : t('range.hour', { n: Math.round(m / 6) / 10 })
}

/** The index of step `seq`, or of the first one after it; the last one when there is none. */
export function indexOfSeq(steps: readonly UiStep[], seq: number): number {
  const i = steps.findIndex((s) => s.seq >= seq)
  return i < 0 ? steps.length - 1 : i
}
/** The index of the first step at or after the wall-clock time `at` (the one before it, when the run
 * stood still from that one on); else the last one. */
export function indexOfTime(steps: readonly UiStep[], at: number): number {
  const i = steps.findIndex((s) => s.at >= at)
  if (i < 0) return steps.length - 1
  return i > 0 && steps[i].at > at && waits(steps[i - 1]) ? i - 1 : i
}

/** Where the run stands at its newest step, whether or not that step is held. */
export interface Tail {
  /** the totals it goes with: another object, another reading of the run */
  of: UiRunInfo['moves']
  seq: number | null
  t_ms: number
  at: number
  /** the last state recognised, and what fired in it */
  state: string | null
  fired: readonly string[]
}

export function tailOf(run: UiRunInfo): Tail {
  const s = run.steps.at(-1)
  let k = run.steps.length - 1
  while (k >= 0 && run.steps[k].state == null) k--
  const known = run.steps[k]
  return { of: run.moves, seq: s?.seq ?? null, t_ms: s?.t_ms ?? 0, at: s?.at ?? Date.now(), state: known?.state ?? null, fired: known ? firedAt(known) : [] }
}

/** The run took step `s`: its totals, whether or not the step is held. */
export function count(run: UiRunInfo, tail: Tail, s: UiStep): void {
  run.steps_total++
  run.start_ms ??= s.t_ms
  run.wall_start ??= s.at
  run.end_ms = s.t_ms
  run.wall_end = s.at
  run.duration_ms = run.end_ms - run.start_ms
  tail.seq = s.seq
  tail.t_ms = s.t_ms
  tail.at = s.at
  if (s.state == null) return
  if (tail.state != null && tail.state !== s.state) {
    const to = (run.moves[tail.state] ??= {})
    to[s.state] = (to[s.state] ?? 0) + 1
    for (const e of tail.fired) {
      const l = (run.landed[e] ??= [])
      if (!l.includes(s.state)) l.push(s.state)
    }
  }
  tail.state = s.state
  tail.fired = firedAt(s)
}

/** Step `s` is held, after the others. One with a frame of its own is kept; one without keeps the
 * state of the last range. */
export function push(run: UiRunInfo, s: UiStep): void {
  const n = run.steps.length
  run.steps.push(s)
  const tail = run.frame_ranges.at(-1)
  const state = s.frame ? true : (tail?.[2] ?? null)
  if (tail && tail[1] === n - 1 && tail[2] === state) tail[1] = n
  else run.frame_ranges.push([n, n, state])
  run.stretch.from ??= s.at
  run.stretch.to = s.at
}

/** How many of the oldest steps are past the range: none until a twentieth of it has gathered, so
 * they go a few at a time, not one with every step. */
export function overdue(run: UiRunInfo, rangeMs: number): number {
  const { steps } = run
  const last = steps.at(-1)
  // (the first may be the older one whose frame the next shows, and the next one that waited into the range)
  if (!last || steps.length < 4 || (steps[waits(steps[1]) ? 2 : 1].at >= last.at - rangeMs * 1.05 && steps.length <= MAX_STEPS * 1.05)) return 0
  return Math.max(indexOfTime(steps, last.at - rangeMs), steps.length - MAX_STEPS)
}

/** The run without its `k` oldest steps, which go into `before`. The step whose frame the first one
 * left shows stays in front of them, as in what the daemon sends. */
export function trimmed(run: UiRunInfo, k: number): UiRunInfo {
  const { steps } = run
  let lead = k
  while (lead >= 0 && !steps[lead].frame) lead--
  if (lead < 0) lead = k
  const b = run.before
  const before: Before = { ...b, dwell_ms: { ...b.dwell_ms }, fired: { ...b.fired } }
  for (let i = 0; i < lead; i++) {
    const s = steps[i]
    const d = Math.max(0, steps[i + 1].t_ms - s.t_ms)
    if (waits(s)) before.waiting_ms += d
    else if (s.state) before.dwell_ms[s.state] = (before.dwell_ms[s.state] ?? 0) + d
    else before.unknown_ms += d
    if (!s.state) continue
    for (const e of firedAt(s)) before.fired[s.state] = { ...before.fired[s.state], [e]: (before.fired[s.state]?.[e] ?? 0) + 1 }
  }
  const cut = lead < k ? 1 : 0
  const ranges: UiRunInfo['frame_ranges'] = []
  if (cut) ranges.push([0, 0, run.frame_ranges.find((r) => r[0] <= lead && lead <= r[1])?.[2] ?? null])
  for (const [a, z, kept] of run.frame_ranges) {
    if (z < k) continue
    const [from, to] = [Math.max(a, k) - k + cut, z - k + cut]
    const last = ranges.at(-1)
    if (last && last[2] === kept) last[1] = to
    else ranges.push([from, to, kept])
  }
  return {
    ...run,
    steps: cut ? [steps[lead], ...steps.slice(k)] : steps.slice(k),
    frame_ranges: ranges,
    before,
    stretch: { ...run.stretch, from: steps[k].at, whole: false },
  }
}

/** How much of the run one bar of the overview stands for: the shortest of these there are no more
 * than `MAX_BARS` of. Only the run's length counts, so the bars stay as they are whatever is shown. */
const MAX_BARS = 80
const BARS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 3 * 3600, 6 * 3600, 12 * 3600].map((s) => s * 1000)
const DAY = 86_400_000
export function bucketMs(runMs: number): number {
  return BARS.find((ms) => runMs <= ms * MAX_BARS) ?? Math.ceil(runMs / MAX_BARS / DAY) * DAY
}

type Bucket = Overview['buckets'][number]
/** A run up to this long has bars shorter than a minute, which is the daemon's shortest: they are
 * counted here, per second. */
export const FINE_RUN = 30_000 * MAX_BARS
/** Step `s` into its second, counted as the daemon counts one. */
export function tally(into: Map<number, Bucket>, s: UiStep): void {
  const t = Math.floor(s.at / 1000) * 1000
  const b = into.get(t) ?? { t, steps: 0, acts: 0, refused: 0, warns: 0, errors: 0, shed: 0 }
  b.steps++
  b.acts += s.acts?.length ?? 0
  b.refused += s.refused.length
  b.warns += s.refused.length
  if (s.pause) b.errors++
  into.set(t, b)
}
/** The bars of a run `runMs` long out of those. */
export function fineBars(seconds: ReadonlyMap<number, Bucket>, runMs: number): { ms: number; buckets: Bucket[] } {
  const ms = bucketMs(runMs)
  const out = new Map<number, Bucket>()
  for (const b of seconds.values()) {
    const t = Math.floor(b.t / ms) * ms
    const into = out.get(t)
    if (!into) out.set(t, { ...b, t })
    else for (const k of ['steps', 'acts', 'refused', 'warns', 'errors', 'shed'] as const) into[k] += b[k]
  }
  return { ms, buckets: [...out.values()].sort((a, b) => a.t - b.t) }
}
/** A bar as drawn: the time it stands for, how tall (0 to 1), and whether a gap follows it. */
export interface Bar {
  from: number
  to: number
  h: number
  gap: boolean
}
export function drawnBars({ ms, buckets }: { ms: number; buckets: readonly Bucket[] }): Bar[] {
  const top = Math.max(1, ...buckets.map((b) => b.acts))
  return buckets.map((b) => ({ from: b.t, to: b.t + ms, h: b.acts ? Math.max(0.12, b.acts / top) : 0, gap: true }))
}
/** Bars that come to stand for more time run together, rather than be swapped: both sets are cut at
 * every edge of either, so each piece is in one bar of each. Drawn `as` the old ones, then as the
 * new, a piece goes from the height of the one to that of the other, and gaps only the old had close. */
export function cutBars(old: readonly Bar[], now: readonly Bar[], as: 'old' | 'now'): Bar[] {
  const all = [...old, ...now].flatMap((b) => [b.from, b.to])
  const edges = [...new Set(all)].sort((a, b) => a - b)
  const bars = as === 'old' ? old : now
  const ends = new Set(bars.flatMap((b) => [b.from, b.to]))
  const out: Bar[] = []
  let k = 0
  for (let i = 1; i < edges.length; i++) {
    const [from, to] = [edges[i - 1]!, edges[i]!]
    while (k < bars.length && bars[k]!.to <= from) k++
    out.push({ from, to, h: bars[k] && bars[k]!.from <= from ? bars[k]!.h : 0, gap: ends.has(to) })
  }
  return out
}
export type OverviewEvent = Overview['events'][number]
