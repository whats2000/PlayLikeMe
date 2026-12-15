// What the timeline draws: stretches of steps with one state and one frame state, the incident
// ticks, and where each step sits along the track.
import type { FrameRange, UiIncident, UiStep } from '../api/contract'
import { frameStateAt, type FrameState } from './frameRanges'

export interface Band {
  /** first and last step index, inclusive */
  from: number
  to: number
  /** the identified state; null when no state matched */
  state: string | null
  frame: FrameState
  /** the match hook rejected these steps (the log filter dims them) */
  dim: boolean
  /** a known state; a wait (held, paused, handed over); transit (expecting the next screen); an
   * unknown screen */
  kind: StepKind
}

export type StepKind = 'state' | 'wait' | 'transit' | 'unknown'
const WAIT: readonly string[] = ['held', 'paused', 'yielded']
/** what a step is on the timeline */
export function stepKind(s: UiStep): StepKind {
  if (WAIT.includes(s.status)) return 'wait'
  if (s.state != null) return 'state'
  return s.status === 'expecting' ? 'transit' : 'unknown'
}

export interface Bands {
  bands: Band[]
  /** step indexes of the run's incidents (the first step carrying the incident's seq) */
  ticks: number[]
  /** the ticks whose incidents have all recovered */
  recovered: number[]
}

/** Steps of one state, one frame state and one match result form a band. `match`, when given,
 * says which steps the log filter keeps; the others are `dim`. */
export function bands(
  steps: readonly UiStep[],
  ranges: readonly FrameRange[],
  incidents: readonly UiIncident[],
  match?: (i: number) => boolean,
): Bands {
  const out: Band[] = []
  let cur: Band | null = null
  for (let i = 0; i < steps.length; i++) {
    const state = steps[i].state
    const frame = frameStateAt(ranges, i)
    const dim = match ? !match(i) : false
    const kind = stepKind(steps[i])
    if (cur && cur.state === state && cur.frame === frame && cur.dim === dim && cur.kind === kind) cur.to = i
    else out.push((cur = { from: i, to: i, state, frame, dim, kind }))
  }
  const first = new Map<number, number>()
  steps.forEach((s, i) => { if (!first.has(s.seq)) first.set(s.seq, i) })
  const ticks: number[] = []
  const open = new Set<number>()
  for (const inc of incidents) {
    const i = first.get(inc.seq)
    if (i === undefined) continue
    if (!ticks.includes(i)) ticks.push(i)
    if (!inc.recovered) open.add(i)
  }
  ticks.sort((a, b) => a - b)
  return { bands: out, ticks, recovered: ticks.filter((i) => !open.has(i)) }
}

/** `N + 1` fractions of the track: step `j` spans `[p[j], p[j + 1])`. Steps sit by engine time;
 * the last one gets the mean step length. When time does not move, steps are spaced evenly. */
export function positions(steps: readonly UiStep[]): Float64Array {
  const n = steps.length
  const p = new Float64Array(n + 1)
  if (n === 0) return p
  const t0 = steps[0].t_ms
  const tl = steps[n - 1].t_ms
  const span = n > 1 ? (tl - t0) * (1 + 1 / (n - 1)) : 0
  for (let j = 0; j <= n; j++) {
    if (span > 0) p[j] = j < n ? (steps[j].t_ms - t0) / span : 1
    else p[j] = j / n
  }
  return p
}

/** The step under fraction `f` of the track (clamped to the run). */
export function indexAt(p: Float64Array, f: number): number {
  let lo = 0
  let hi = p.length - 2
  if (hi < 0) return 0
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (p[mid] <= f) lo = mid
    else hi = mid - 1
  }
  return lo
}

/** A run-clock difference as the log shows it: 1.5s, 12s, 1m04, 1h02. */
export function formatDuration(ms: number): string {
  const s = Math.max(0, ms) / 1000
  if (s < 59.5) return (s < 10 ? s.toFixed(1) : String(Math.round(s))) + 's'
  const q = Math.round(s)
  const m = Math.floor(q / 60)
  if (m < 60) return `${m}m${String(q % 60).padStart(2, '0')}`
  return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`
}

/** The hue of the `k`th state of the scenario: the timeline and the canvas node titles share it. */
export const stateHue = (k: number): number => (k * 67 + 205) % 360
