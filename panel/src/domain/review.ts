// Where a draft's change is shown on the canvas while it is reviewed: the level to stand on and the
// thing to select, and which changes each thing on the canvas carries (its purple mark). The
// canvas shows the live scenario, so what the draft adds is not on it yet: a new event is drawn as
// a dashed ghost group on level 2 of the state that gets it (ghostsIn), a new node on its event.
// A template file has no node of its own: it is found through the nodes that read it (`uses`), and
// so is a file of the scenario's own code, through the nodes it makes.
import type { ChangeUse, DraftChange, UiScenario } from '../api/contract'
import type { Level } from '../stores/canvas'
import type { Ref } from '../stores/selection'

export interface Target {
  /** the level to stand on; null: the change has no node, the level stays */
  level: Level | null
  ref: Ref | null
}

const NONE: Target = { level: null, ref: null }
const L1: Level = { kind: 'states' }

/** a file, not a thing on the canvas */
const isFile = (c: DraftChange): boolean => c.scope === 'template' || c.scope === 'code'
/** a node that reads the file, as the change of that node */
const asNode = (u: ChangeUse, c: DraftChange): DraftChange => ({ ...c, scope: u.node ? 'node' : 'event', kind: 'changed', lane: u.lane, state: u.state, event: u.event, node: u.node })
/** what a change is located by: itself, or a file's readers */
const placesOf = (c: DraftChange): DraftChange[] => (isFile(c) ? (c.uses ?? []).map((u) => asNode(u, c)) : [c])

/** what the canvas draws for a change: its level and the object it changes */
export function targetOf(c: DraftChange, s: UiScenario): Target {
  if (isFile(c)) {
    const u = c.uses?.[0]
    return u ? targetOf(asNode(u, c), s) : NONE
  }
  if (c.scope === 'scenario') return NONE
  if (c.lane === 'global' || c.lane === 'unknown') {
    const lane = c.lane === 'global' ? s.global_events : s.on_unknown
    return c.event && lane.some((e) => e.id === c.event) ? { level: L1, ref: { kind: 'event', state: '', id: c.event } } : NONE
  }
  const st = c.state ? s.states.find((x) => x.id === c.state) : undefined
  if (!st) return NONE
  const inside: Level = { kind: 'state', id: st.id }
  // a new event: its ghost, in place on level 2
  if (c.scope === 'event' && c.kind === 'new' && c.event) return { level: inside, ref: { kind: 'event', state: st.id, id: c.event } }
  // a reader of the values the state reads every step: its node in the state's first group
  if (c.scope === 'node' && c.kind !== 'new' && c.node?.list === 'perceive' && st.perceive[c.node.index])
    return { level: inside, ref: { kind: 'node', state: st.id, event: '', list: 'perceive', index: c.node.index } }
  const ev = c.event ? st.events.find((e) => e.id === c.event) : undefined
  if (!ev) return { level: L1, ref: { kind: 'state', id: st.id } }
  const list = c.node?.list
  if (c.scope === 'node' && c.kind !== 'new' && (list === 'conditions' || list === 'actions') && ev[list][c.node!.index])
    return { level: inside, ref: { kind: 'node', state: st.id, event: ev.id, list, index: c.node!.index } }
  return { level: inside, ref: { kind: 'event', state: st.id, id: ev.id } }
}

/** a change with no place on the live canvas: a scenario setting, a file nothing reads, a new
 * state, a new any-time event */
const unplaced = (c: DraftChange): boolean =>
  c.scope === 'scenario' ||
  (isFile(c) && !c.uses?.length) ||
  (c.scope === 'state' && c.kind === 'new') ||
  (c.scope === 'event' && c.kind === 'new' && c.lane !== 'state')

/** changes with nothing on the canvas to carry them: the canvas' corner mark */
export function offCanvas(cs: readonly DraftChange[]): number[] {
  return cs.flatMap((c, i) => (unplaced(c) ? [i] : []))
}

/** the corner mark carries only settings of the whole script (scenario settings, template files) */
export function cornerIsSettings(on: readonly number[], cs: readonly DraftChange[]): boolean {
  return on.every((i) => cs[i]?.scope === 'scenario' || cs[i]?.scope === 'template')
}

const anyTime = (c: DraftChange) => c.lane === 'global' || c.lane === 'unknown'

/** the changes (their indices) a thing on the canvas carries: a state all of its own, an event its
 * own and its nodes', a node its own. `inner` (level 2, where the nodes are drawn): an event only
 * its own, so a node's change is marked and drawn once, on the node. */
export function changesOn(r: Ref, cs: readonly DraftChange[], inner = false): number[] {
  const hit = (c: DraftChange): boolean => {
    switch (r.kind) {
      case 'state':
        return c.lane === 'state' && c.state === r.id
      case 'event':
        // an any-time event is the same event wherever it is drawn
        return c.event === r.id && (anyTime(c) || c.state === r.state) && !(inner && c.scope === 'node')
      case 'node':
        return (
          c.scope === 'node' && (c.event ?? '') === r.event && c.node?.list === r.list && c.node.index === r.index &&
          (anyTime(c) || c.state === r.state)
        )
      default:
        return false
    }
  }
  return cs.flatMap((c, i) => (!unplaced(c) && placesOf(c).some(hit) ? [i] : []))
}

export type MarkWord = 'changed' | 'new' | 'removed'
/** a mark's word: new when every change it carries adds something, removed when every one removes */
export function markOf(on: readonly number[], cs: readonly DraftChange[]): MarkWord | null {
  if (!on.length) return null
  if (on.every((i) => cs[i]?.kind === 'new')) return 'new'
  return on.every((i) => cs[i]?.kind === 'removed') ? 'removed' : 'changed'
}

/** the new events (their change indices) a state's level 2 draws as ghost groups, in reading order */
export function ghostsIn(state: string, cs: readonly DraftChange[]): number[] {
  return cs.flatMap((c, i) => (c.scope === 'event' && c.kind === 'new' && c.lane === 'state' && c.state === state && c.event ? [i] : []))
}

/** Where the review goes from change `at` (-1: none shown yet) among `count`, one step in `dir`.
 * `past` names what the step ran into: the end or the start (it came round to the other end), or
 * `only` (a single change, already shown). Null when there is nothing to step through. */
export function stepFrom(at: number, count: number, dir: 1 | -1): { to: number; past: 'end' | 'start' | 'only' | null } | null {
  if (count === 0) return null
  if (at < 0) return { to: dir === 1 ? 0 : count - 1, past: null }
  if (count === 1) return { to: at, past: 'only' }
  const ahead = at + dir
  if (ahead >= count) return { to: 0, past: 'end' }
  if (ahead < 0) return { to: count - 1, past: 'start' }
  return { to: ahead, past: null }
}

const said = (v: unknown, none: string): string => (v === null || v === undefined ? none : typeof v === 'string' ? v : JSON.stringify(v))

/** Every changed field of `cs` as its label, what it was and what it becomes (`none` stands for
 * nothing). A change with no fields (a new event, a removed one) gives none. */
export function beforeAfter(cs: readonly DraftChange[], none: string): { label: string; before: string; after: string }[] {
  return cs.flatMap((c) => c.fields.map((f) => ({ label: f.label, before: said(f.before, none), after: said(f.after, none) })))
}

/** A mark's tip, a line per change: each field as `label: before → after`, else the change's sentence. */
export function tipLines(cs: readonly DraftChange[], none: string): string[] {
  return cs.flatMap((c) => {
    const fs = beforeAfter([c], none)
    return fs.length ? fs.map((f) => `· ${f.label}: ${f.before} → ${f.after}`) : [`· ${c.summary.text}`]
  })
}
