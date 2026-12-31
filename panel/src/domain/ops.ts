// What a step did to the page: every click, drag, wheel turn and key press, with its place on the
// step's frame. A run that acts recorded each input it sent (`acts`), an Observe run each it would
// have sent (`would`). For a run logged before that, it is worked out from the rule that fired.
import type { UiAct, UiEvent, UiRule, UiRun, UiStep } from '../api/contract'
import type { Rect } from './frameView'
import { pictureStep, type ShownFrame } from './inspect'

type Say = (key: string) => string
export type OpPoint = readonly [number, number]
export interface Op {
  key: string
  event: string
  /** the action's place in its event */
  index: number
  /** its place in the step's order, from 1; 0 when the step did one thing only */
  n: number
  kind: 'click' | 'drag' | 'wheel' | 'key'
  /** null: a key has no place */
  at: OpPoint | null
  /** a drag's end */
  to: OpPoint | null
  /** wheel: positive scrolls down */
  notches: number
  /** the key pressed */
  press: string
  /** sent; only suggested (Observe); sent, its place estimated (an older run) */
  how: 'done' | 'would' | 'guess'
}

const KINDS = ['click', 'drag', 'wheel', 'key'] as const
const kindOf = (node: string) => KINDS.find((k) => node === `core.${k}`)

interface Target {
  at?: unknown
  point?: { x: number; y: number }
  offset?: { x?: number; y?: number }
}
/** where an action's target is: a fixed point, or the middle of what a condition of its rule found */
function placeOf(target: Target, rule: UiRule): OpPoint | null {
  const o = target.offset
  const moved = (x: number, y: number): OpPoint => [x + (o?.x ?? 0), y + (o?.y ?? 0)]
  if (target.point) return moved(target.point.x, target.point.y)
  const box = rule.conditions.find((c) => c.as && target.at === `result.${c.as}`)?.region
  return box ? moved(box[0] + box[2] / 2, box[1] + box[3] / 2) : null
}

function eventOf(doc: UiRun, id: string): UiEvent | undefined {
  const s = doc.scenario
  return [...s.global_events, ...s.on_unknown, ...s.states.flatMap((x) => x.events)].find((e) => e.id === id)
}

/** The run only watched. A run logged before its mode was: one that never fired nor refused anything. */
function watched(doc: UiRun): boolean {
  const r = doc.run!
  return r.mode ? r.mode === 'observe' : !r.steps.some((s) => s.fired.length || s.refused.length || s.acts?.length)
}

function fromRule(doc: UiRun, rule: UiRule, how: Op['how']): Op[] {
  return (eventOf(doc, rule.event_id)?.actions ?? []).flatMap((a, index): Op[] => {
    const kind = kindOf(a.node)
    if (!kind) return []
    const p = a.params
    const at = kind === 'key' ? null : placeOf((kind === 'drag' ? (p.from ?? {}) : p) as Target, rule)
    const to = kind === 'drag' ? placeOf((p.to ?? {}) as Target, rule) : null
    if (kind !== 'key' && (!at || (kind === 'drag' && !to))) return []
    return [{ key: `${rule.event_id}:${index}`, event: rule.event_id, index, n: 0, kind, at, to, notches: Number(p.notches ?? 0), press: String(p.key ?? ''), how }]
  })
}

/** what the step recorded: what it sent, or in an Observe run would have; null: an older run */
const recordOf = (doc: UiRun, step: UiStep) => (watched(doc) ? step.would : step.acts) ?? null

function fromRecord(acts: readonly UiAct[], how: Op['how']): Op[] {
  const seen = new Map<string, number>()
  return acts.map((a) => {
    const base = `${a.event}:${a.index}`
    const again = seen.get(base) ?? 0
    seen.set(base, again + 1)
    return {
      key: again ? `${base}.${again}` : base, event: a.event, index: a.index, n: 0, kind: a.kind,
      at: a.at ?? null, to: a.to ?? null, notches: a.notches ?? 0, press: a.key ?? '', how,
    }
  })
}

/** What `step` did, in order. `event`: only that event's. */
export function opsOf(doc: UiRun | null, step: UiStep | null | undefined, rules: readonly UiRule[] | null | undefined, event?: string): Op[] {
  if (!doc?.run || !step) return []
  const observed = watched(doc)
  const record = recordOf(doc, step)
  let out = record
    ? fromRecord(record, observed ? 'would' : 'done')
    : (rules ?? []).filter((r) => r.outcome === 'fired').flatMap((r) => fromRule(doc, r, observed ? 'would' : 'guess'))
  if (event !== undefined) out = out.filter((o) => o.event === event)
  return out.length > 1 ? out.map((o, i) => ({ ...o, n: i + 1 })) : out
}

/** The step sent (or suggests) no input. False while that is not known: no acts and no rules yet.
 * Not the same as no ops: an older run's click whose place cannot be told has none. */
export function idleOf(doc: UiRun | null, step: UiStep | null | undefined, rules: readonly UiRule[] | null | undefined): boolean {
  if (!doc?.run || !step) return false
  const record = recordOf(doc, step)
  if (record) return !record.length
  return !!rules && !rules.some((r) => r.outcome === 'fired' && eventOf(doc, r.event_id)?.actions.some((a) => kindOf(a.node)))
}

/** The step acted (or suggests to), and where cannot be told: an older run, whose rule does not hold
 * the place. `event`, `index`: that event's, that action's only. */
export function lostOf(doc: UiRun | null, step: UiStep | null | undefined, rules: readonly UiRule[] | null | undefined, event?: string, index?: number): boolean {
  if (!doc?.run || !step || recordOf(doc, step)) return false
  const own = (o: { event: string; index: number }) => (event === undefined || o.event === event) && (index === undefined || o.index === index)
  const acted = (rules ?? []).some(
    (r) =>
      r.outcome === 'fired' &&
      (watched(doc) || step.fired.includes(r.event_id)) &&
      eventOf(doc, r.event_id)?.actions.some((a, i) => kindOf(a.node) && own({ event: r.event_id, index: i })),
  )
  return acted && !opsOf(doc, step, rules).some(own)
}

export interface Marks {
  ops: Op[]
  idle: boolean
  lost: boolean
  /** the step they are of */
  step: number
  /** the picture is an earlier step's, and these are that step's */
  pictured: boolean
}
/** What goes on the picture a state, an event or a node shows at step `k`: the marks of the step the
 * picture is from. `rules` are step `k`'s. */
export function marksOn(doc: UiRun | null, f: ShownFrame, k: number, sid: string | null, rules: readonly UiRule[] | null | undefined, event?: string, index?: number): Marks {
  const steps = doc?.run?.steps ?? []
  const j = pictureStep(steps, f, k, sid)
  if (j < 0) return { ops: [], idle: false, lost: false, step: k, pictured: false }
  const r = f.own ? rules : steps[j].rules
  const ops = opsOf(doc, steps[j], r, event).filter((o) => index === undefined || o.index === index)
  return {
    ops: index === undefined ? ops : ops.map((o) => ({ ...o, n: 0 })),
    idle: event === undefined && idleOf(doc, steps[j], r),
    lost: lostOf(doc, steps[j], r, event, index),
    step: j,
    pictured: !f.own,
  }
}

/** the longest a suggestion stays after its step: a rule may rest far longer than its advice is good */
export const STAND_MS = 10_000

/** An Observe run that is followed: the suggestion of an earlier step that still stands at step `k`,
 * which made none. A rule that fired rests (its cooldown) and is not looked at meanwhile, so its
 * suggestion would be gone after one step, too fast to read. It stands while its rule rests on the
 * same screen; a rule that is looked at again gives a new one or none. `rules` are step `k`'s. */
export function standingOps(doc: UiRun | null, k: number, rules: readonly UiRule[] | null | undefined, event?: string): Op[] {
  const steps = doc?.run?.steps ?? []
  const now = steps[k]
  if (!doc?.run || !now?.state || !rules || !watched(doc) || steps.at(-1)!.state !== now.state) return []
  for (let j = k; j >= 0 && steps[j].state === now.state && now.t_ms - steps[j].t_ms <= STAND_MS; j--) {
    if (!steps[j].would?.length) continue
    const ops = opsOf(doc, steps[j], null, event)
    if (ops.length) return j === k ? [] : ops.filter((o) => rules.some((r) => r.event_id === o.event && r.outcome === 'cooling'))
  }
  return []
}

/** `m`, with the suggestion that still stands when the picture's step made none */
export const withStanding = (m: Marks, f: ShownFrame, stand: readonly Op[]): Marks =>
  m.ops.length || !stand.length || !(f.own || m.pictured) ? m : { ...m, ops: [...stand], idle: false, lost: false }

/** The same ops, give or take the few pixels a thing found again is off by. */
export const alike = (a: readonly Op[], b: readonly Op[]): boolean => {
  const near = (p: OpPoint | null, q: OpPoint | null) => (p && q ? Math.abs(p[0] - q[0]) <= 4 && Math.abs(p[1] - q[1]) <= 4 : p === q)
  return a.length === b.length && a.every((o, i) => o.key === b[i].key && o.how === b[i].how && near(o.at, b[i].at) && near(o.to, b[i].to))
}

/** how long its motion takes, ms */
export const opMs = (o: Op) => (o.kind === 'drag' ? 800 : 520)

/** the box round every place the ops touch, in frame pixels */
export function opRects(ops: readonly Op[]): Rect[] {
  return ops.flatMap((o) => [o.at, o.to]).flatMap((p): Rect[] => (p ? [[p[0] - 5, p[1] - 5, 10, 10]] : []))
}

export function opWords(o: Op, t: Say): string {
  if (o.kind === 'key') return `${t('op.key')} ${o.press}`
  if (o.kind === 'wheel') return `${t('op.wheel')} ${o.notches > 0 ? '↓' : '↑'}${Math.abs(o.notches)}`
  return t(`op.${o.kind}`)
}
export function opTip(o: Op, t: Say): string {
  const p = (x: OpPoint) => `(${Math.round(x[0])}, ${Math.round(x[1])})`
  const where = o.at ? ` ${p(o.at)}${o.to ? ` → ${p(o.to)}` : ''}` : ''
  return `${opWords(o, t)}${where}${o.how === 'done' ? '' : `\n${t(`op.${o.how}Tip`)}`}`
}
