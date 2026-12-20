// A made-up run of 10 hours, a step a second: far longer than the 15 minutes shown. The daemon's
// answers are cut from it as `ui_run` and `ui_steps` cut them (tests/test_ui_stretch.py has those).
import toy from '../api/__fixtures__/toy-run.json' with { type: 'json' }
import type { Overview, StepsAnswer, UiRun, UiStep } from '../api/contract'

const SEC = 1000
/** the run's first step, wall clock */
export const T0 = new Date(2026, 5, 1, 8).getTime()
export const N = 36_000
/** the step with a warning, and the one with an incident the run went on from */
export const WARN = 1000
export const ERR = 20_000

export function step(seq: number): UiStep {
  return {
    seq, t_ms: seq * SEC, at: T0 + seq * SEC, state: seq % 20 < 10 ? 'menu' : 'list', fired: seq % 20 === 9 ? ['start'] : [],
    refused: seq === WARN ? [['go', 'not settled']] : [], status: 'running', pause: seq === ERR ? { kind: 'unknown_state', reason: 'stuck' } : null,
    frame: seq % 10 === 0 ? `run/toy-0001/f${seq}` : null, swapped: false, version: 1, rules: null, memory: {}, reads: null, identify: null, lookalikes: null,
  }
}
/** the stretch between two times, of a run of `total` steps */
export function part(from: number, to: number, total = N): StepsAnswer {
  const a = Math.min(total - 1, Math.max(0, Math.ceil((from - T0) / SEC)))
  const z = Math.min(total - 1, Math.floor((to - T0) / SEC))
  const lead = a - (a % 10)
  const steps = [...(lead < a ? [step(lead)] : []), ...Array.from({ length: z - a + 1 }, (_, i) => step(a + i))]
  const ms = Math.floor(lead / 20) * 10 * SEC
  return {
    stretch: { from: T0 + a * SEC, to: T0 + z * SEC, whole: a === 0 && z === total - 1 },
    before: {
      dwell_ms: lead ? { menu: ms + (lead % 20) * SEC, list: ms } : {}, unknown_ms: 0, waiting_ms: 0,
      fired: lead ? { menu: { start: Math.round(lead / 20) } } : {},
    },
    steps, frame_ranges: [[0, steps.length - 1, true]], more: false, steps_total: total, wall_end: T0 + (total - 1) * SEC,
  }
}
export function around(seq: number, rangeMs: number, total = N): StepsAnswer {
  return part(T0 + seq * SEC - rangeMs / 2, T0 + seq * SEC + rangeMs / 2, total)
}
/** the run's document: its newest `rangeMs`, or all of it when it is hardly longer */
export function longRun(rangeMs: number, total = N): UiRun {
  const d = structuredClone(toy) as unknown as UiRun
  const end = T0 + (total - 1) * SEC
  const { more: _more, ...p } = part(end - T0 <= rangeMs * 1.5 ? T0 : end - rangeMs, end, total)
  Object.assign(d.run!, p, {
    status: 'running', wall_start: T0, wall_end: end, start_ms: 0, end_ms: (total - 1) * SEC, duration_ms: (total - 1) * SEC,
    moves: { menu: { list: total / 20 }, list: { menu: total / 20 - 1 } }, landed: { start: ['list'] }, incidents: [],
  })
  return d
}
export function glance(bucketMs: number, total = N): Overview {
  const buckets: Overview['buckets'] = []
  for (let t = Math.floor(T0 / bucketMs) * bucketMs; t < T0 + total * SEC; t += bucketMs)
    buckets.push({ t, steps: 600, acts: 20 + (buckets.length % 7) * 8, refused: 0, warns: 0, errors: 0, shed: 0 })
  return {
    buckets,
    events: [
      { seq: WARN, at: T0 + WARN * SEC, level: 'warn', kind: 'refuse', back: null },
      { seq: ERR, at: T0 + ERR * SEC, level: 'error', kind: 'pause', back: ERR + 5 },
    ].filter((e) => e.seq < total) as Overview['events'],
  }
}
