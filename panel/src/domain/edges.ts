// The level-1 wires: one per unordered pair of states, counted from what fired; the trail of the
// last transitions; and how long the run stood in each state.
import type { Before, UiScenario, UiStep } from '../api/contract'

export interface PairEvent {
  id: string
  from: string
  to: string
  count: number
}

/** One wire between two states. `a` comes first in the scenario's file order. */
export interface PairEdge {
  a: string
  b: string
  /** both directions together */
  count: number
  /** one entry per declared edge, sorted by event id */
  events: PairEvent[]
}

/** The events that acted on a step: `fired`, or, on an observe run (which acts on nothing),
 * the rules whose outcome was `fired`; a live step has no rules yet, only what it would have sent. */
export function firedAt(step: UiStep): string[] {
  if (step.fired.length) return step.fired
  if (step.rules) return step.rules.filter((r) => r.outcome === 'fired').map((r) => r.event_id)
  if (step.matched?.length) return step.matched
  return step.would ? [...new Set(step.would.map((a) => a.event))] : []
}

/** The pairs of the scenario's declared edges with how often each event fired over `steps`
 * and `before` them (state to event to times).
 * An event counts only when it fired in the state its edge leaves from. */
export function pairEdges(scenario: UiScenario, steps: readonly UiStep[], before: Before['fired'] = {}): PairEdge[] {
  const order = new Map(scenario.states.map((s, i) => [s.id, i]))
  const rank = (id: string) => order.get(id) ?? Number.MAX_SAFE_INTEGER
  const pairs = new Map<string, PairEdge>()
  const byFrom = new Map<string, PairEvent[]>()
  for (const e of scenario.edges) {
    if (e.from === e.to) continue
    const [a, b] = rank(e.from) <= rank(e.to) ? [e.from, e.to] : [e.to, e.from]
    const key = `${a}\u0000${b}`
    let p = pairs.get(key)
    if (!p) pairs.set(key, (p = { a, b, count: 0, events: [] }))
    const ev: PairEvent = { id: e.event, from: e.from, to: e.to, count: before[e.from]?.[e.event] ?? 0 }
    p.events.push(ev)
    const k = `${e.from}\u0000${e.event}`
    byFrom.set(k, [...(byFrom.get(k) ?? []), ev])
  }
  for (const s of steps) {
    if (!s.state) continue
    for (const id of firedAt(s)) for (const ev of byFrom.get(`${s.state}\u0000${id}`) ?? []) ev.count++
  }
  const out = [...pairs.values()]
  for (const p of out) {
    p.events.sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0))
    p.count = p.events.reduce((n, e) => n + e.count, 0)
  }
  return out.sort((x, y) => rank(x.a) - rank(y.a) || rank(x.b) - rank(y.b))
}

const WAITED: readonly string[] = ['held', 'paused', 'yielded']
/** the run stood still on purpose: that time is no state's */
export const waits = (s: UiStep): boolean => WAITED.includes(s.status)

export interface Transition {
  from: string
  to: string
  /** the step index the run arrived on */
  at: number
}

/** The last `n` changes between two known states up to step `index`, newest first. A stretch of
 * unknown screens between two states is not a transition. */
export function trail(steps: readonly UiStep[], index: number, n = 3): Transition[] {
  const out: Transition[] = []
  let prev: string | null = null
  const seen: Transition[] = []
  for (let i = 0; i <= Math.min(index, steps.length - 1); i++) {
    const s = steps[i].state
    if (s && prev && s !== prev) seen.push({ from: prev, to: s, at: i })
    prev = s
  }
  for (let k = seen.length - 1; k >= 0 && out.length < n; k--) out.push(seen[k])
  return out
}

/** Time spent in each state up to step `index`, `before` the steps included: a step lasts until the
 * next one. Time held, paused or handed over is no state's. `total` is the whole span, unknown
 * screens and waits included. */
export function dwellUpTo(steps: readonly UiStep[], index: number, before?: Before): { by: Record<string, number>; total: number } {
  const by: Record<string, number> = { ...before?.dwell_ms }
  const gone = before ? Object.values(before.dwell_ms).reduce((a, b) => a + b, 0) + before.unknown_ms + before.waiting_ms : 0
  const last = Math.min(index, steps.length - 1)
  for (let i = 0; i < last; i++) {
    const s = steps[i].state
    const d = steps[i + 1].t_ms - steps[i].t_ms
    if (s && d > 0 && !waits(steps[i])) by[s] = (by[s] ?? 0) + d
  }
  const total = gone + (last > 0 ? Math.max(0, steps[last].t_ms - steps[0].t_ms) : 0)
  return { by, total }
}

/** States with no edge in or out: they may appear at any time (level 1's fold group of them). */
export function anyTimeStates(s: { states: { id: string }[]; edges: { from: string; to: string }[] }): string[] {
  const touched = new Set<string>()
  for (const e of s.edges) if (e.from !== e.to) touched.add(e.from).add(e.to)
  return s.edges.length ? s.states.map((x) => x.id).filter((id) => !touched.has(id)) : []
}
