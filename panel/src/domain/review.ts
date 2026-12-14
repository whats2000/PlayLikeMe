// Where a draft's change is shown on the canvas while it is reviewed: the level to stand on and the
// thing to select, and which changes each thing on the canvas carries (its purple mark). The
// canvas shows the live scenario, so what the draft adds is not on it yet: a new event is shown on
// the state that gets it, a new node on its event.
import type { DraftChange, UiScenario } from '../api/contract'
import type { Level } from '../stores/canvas'
import type { Ref } from '../stores/selection'

export interface Target {
  /** the level to stand on; null: the change has no node, the level stays */
  level: Level | null
  ref: Ref | null
}

const NONE: Target = { level: null, ref: null }
const L1: Level = { kind: 'states' }

/** what the canvas draws for a change: its level and the object it changes */
export function targetOf(c: DraftChange, s: UiScenario): Target {
  if (c.scope === 'scenario' || c.scope === 'template') return NONE
  if (c.lane === 'global' || c.lane === 'unknown') {
    const lane = c.lane === 'global' ? s.global_events : s.on_unknown
    return c.event && lane.some((e) => e.id === c.event) ? { level: L1, ref: { kind: 'event', state: '', id: c.event } } : NONE
  }
  const st = c.state ? s.states.find((x) => x.id === c.state) : undefined
  if (!st) return NONE
  const onState: Target = { level: L1, ref: { kind: 'state', id: st.id } }
  const ev = c.event ? st.events.find((e) => e.id === c.event) : undefined
  if (!ev) return onState
  const inside: Level = { kind: 'state', id: st.id }
  const list = c.node?.list
  if (c.scope === 'node' && c.kind !== 'new' && (list === 'conditions' || list === 'actions') && ev[list][c.node!.index])
    return { level: inside, ref: { kind: 'node', state: st.id, event: ev.id, list, index: c.node!.index } }
  if (c.scope === 'event' && c.kind === 'new') return onState
  return { level: inside, ref: { kind: 'event', state: st.id, id: ev.id } }
}

/** changes with no node to carry them (scenario settings, template files): the canvas' corner mark */
export function offCanvas(cs: readonly DraftChange[]): number[] {
  return cs.flatMap((c, i) => (c.scope === 'scenario' || c.scope === 'template' ? [i] : []))
}

const anyTime = (c: DraftChange) => c.lane === 'global' || c.lane === 'unknown'

/** the changes (their indices) a thing on the canvas carries: a state all of its own, an event its
 * own and its nodes', a node its own */
export function changesOn(r: Ref, cs: readonly DraftChange[]): number[] {
  const hit = (c: DraftChange): boolean => {
    switch (r.kind) {
      case 'state':
        return c.lane === 'state' && c.state === r.id
      case 'event':
        // an any-time event is the same event wherever it is drawn
        return c.event === r.id && (anyTime(c) || c.state === r.state)
      case 'node':
        return (
          c.scope === 'node' && c.event === r.event && c.node?.list === r.list && c.node.index === r.index &&
          (anyTime(c) || c.state === r.state)
        )
      default:
        return false
    }
  }
  return cs.flatMap((c, i) => (hit(c) ? [i] : []))
}

/** a mark's word: new when every change it carries adds something */
export function markOf(on: readonly number[], cs: readonly DraftChange[]): 'changed' | 'new' | null {
  if (!on.length) return null
  return on.every((i) => cs[i]?.kind === 'new') ? 'new' : 'changed'
}
