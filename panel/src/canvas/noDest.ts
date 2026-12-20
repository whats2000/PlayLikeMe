// Level 2 says 去向未宣告 after an event's verdict when the event can leave the screen but declares
// no destination: its actions can move the game (a click, a drag, a key, typing) and it has no
// expect, or the run saw it fire and then land in a state it does not declare. Any-time events are
// never asked: they act wherever the run is.
import type { UiScenario, UiStep } from '../api/contract'

/** the action nodes that can take the game to another screen */
const LEAVE = new Set(['click', 'drag', 'key', 'type'])

/** `landed`: over the whole run, an event to the other states the run was next seen in. */
export function noDestEvents(sc: UiScenario, steps: readonly UiStep[], landed: Record<string, string[]> = {}): Set<string> {
  const own = new Map(sc.states.flatMap((s) => s.events.map((e) => [e.id, e] as const)))
  const out = new Set<string>()
  // fired, and the next state the run reached is not the one it declares
  for (let j = 0; j + 1 < steps.length; j++) {
    const a = steps[j].state
    if (a == null) continue
    let k = j + 1
    while (k < steps.length && steps[k].state == null) k++
    const b = k < steps.length ? steps[k].state : null
    if (b == null || b === a) continue
    const fired = steps[j].fired.length ? steps[j].fired : (steps[j].rules ?? []).filter((r) => r.outcome === 'fired').map((r) => r.event_id)
    for (const id of fired) {
      const e = own.get(id)
      if (e && e.expect?.state !== b) out.add(id)
    }
  }
  for (const [id, e] of own) if (landed[id]?.some((b) => b !== e.expect?.state)) out.add(id)
  for (const [id, e] of own) if (!e.expect && e.actions.some((x) => LEAVE.has(String(x.node).split('.').pop() ?? ''))) out.add(id)
  return out
}
