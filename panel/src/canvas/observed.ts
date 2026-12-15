// Transitions the run made between two states that no declared edge joins: level 1 draws each such
// pair as a dashed wire and says how often it happened, and on which steps. A stretch of steps with
// no known state between the two is skipped over, as for the declared wires.
import type { UiScenario, UiStep } from '../api/contract'

export interface Observed {
  /** `a` comes first in the scenario's file order */
  a: string
  b: string
  ts: { from: string; to: string; seq: number }[]
}

export function observedPairs(sc: UiScenario, steps: readonly UiStep[]): Observed[] {
  const order = new Map(sc.states.map((s, i) => [s.id, i]))
  const rank = (id: string) => order.get(id) ?? Number.MAX_SAFE_INTEGER
  const key = (x: string, y: string) => (rank(x) <= rank(y) ? `${x}\u0000${y}` : `${y}\u0000${x}`)
  const declared = new Set(sc.edges.map((e) => key(e.from, e.to)))
  const out = new Map<string, Observed>()
  let last: string | null = null
  for (const s of steps) {
    const b = s.state
    if (b == null) continue
    if (last != null && b !== last && order.has(last) && order.has(b)) {
      const k = key(last, b)
      if (!declared.has(k)) {
        const [x, y] = rank(last) <= rank(b) ? [last, b] : [b, last]
        let o = out.get(k)
        if (!o) out.set(k, (o = { a: x, b: y, ts: [] }))
        o.ts.push({ from: last, to: b, seq: s.seq })
      }
    }
    last = b
  }
  return [...out.values()]
}
