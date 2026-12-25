// Transitions the run made between two states that no declared edge joins: level 1 draws each such
// pair as a dashed wire and says how often it happened over the whole run, and on which of the steps
// held. A stretch of steps with no known state between the two is skipped over, as for the declared
// wires.
import type { UiScenario, UiStep } from '../api/contract'

export interface Observed {
  /** `a` comes first in the scenario's file order */
  a: string
  b: string
  ts: Way[]
}
/** one direction: how often, and the steps held that did it */
export interface Way {
  from: string
  to: string
  n: number
  seqs: number[]
}

/** `moves`: over the whole run, a state to the next state recognised to how often. */
export function observedPairs(sc: UiScenario, steps: readonly UiStep[], moves: Record<string, Record<string, number>> = {}): Observed[] {
  const order = new Map(sc.states.map((s, i) => [s.id, i]))
  const rank = (id: string) => order.get(id) ?? Number.MAX_SAFE_INTEGER
  const key = (x: string, y: string) => (rank(x) <= rank(y) ? `${x}\u0000${y}` : `${y}\u0000${x}`)
  const declared = new Set(sc.edges.map((e) => key(e.from, e.to)))
  const out = new Map<string, Observed>()
  const way = (from: string, to: string): Way | null => {
    const k = key(from, to)
    if (from === to || !order.has(from) || !order.has(to) || declared.has(k)) return null
    const [a, b] = rank(from) <= rank(to) ? [from, to] : [to, from]
    let o = out.get(k)
    if (!o) out.set(k, (o = { a, b, ts: [] }))
    let w = o.ts.find((x) => x.from === from)
    if (!w) o.ts.push((w = { from, to, n: 0, seqs: [] }))
    return w
  }
  let last: string | null = null
  for (const s of steps) {
    const b = s.state
    if (b == null) continue
    way(last ?? b, b)?.seqs.push(s.seq)
    last = b
  }
  for (const [from, to] of Object.entries(moves)) for (const [b, n] of Object.entries(to)) { const w = way(from, b); if (w) w.n = n }
  for (const o of out.values()) for (const w of o.ts) w.n = Math.max(w.n, w.seqs.length)
  return [...out.values()]
}
