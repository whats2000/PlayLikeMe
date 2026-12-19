// What a step did to the page: every click, drag, wheel turn and key press, with its place on the
// step's frame. A run that sent input recorded each one (`acts`). An Observe run sent nothing: what
// it would have done is worked out from the rule that fired, as it is for a run logged before acts
// were recorded.
import type { UiEvent, UiRule, UiRun, UiStep } from '../api/contract'
import type { Rect } from './frameView'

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

/** What `step` did, in order. `event`: only that event's. */
export function opsOf(doc: UiRun | null, step: UiStep | null | undefined, rules: readonly UiRule[] | null | undefined, event?: string): Op[] {
  if (!doc?.run || !step) return []
  const observed = watched(doc)
  let out: Op[]
  if (!observed && step.acts) {
    const seen = new Map<string, number>()
    out = step.acts.map((a) => {
      const base = `${a.event}:${a.index}`
      const again = seen.get(base) ?? 0
      seen.set(base, again + 1)
      return {
        key: again ? `${base}.${again}` : base, event: a.event, index: a.index, n: 0, kind: a.kind,
        at: a.at ?? null, to: a.to ?? null, notches: a.notches ?? 0, press: a.key ?? '', how: 'done' as const,
      }
    })
  } else {
    out = (rules ?? []).filter((r) => r.outcome === 'fired').flatMap((r) => fromRule(doc, r, observed ? 'would' : 'guess'))
  }
  if (event !== undefined) out = out.filter((o) => o.event === event)
  return out.length > 1 ? out.map((o, i) => ({ ...o, n: i + 1 })) : out
}

/** The step sent (or suggests) no input. False while that is not known: no acts and no rules yet.
 * Not the same as no ops: an older run's click whose place cannot be told has none. */
export function idleOf(doc: UiRun | null, step: UiStep | null | undefined, rules: readonly UiRule[] | null | undefined): boolean {
  if (!doc?.run || !step) return false
  if (step.acts && !watched(doc)) return !step.acts.length
  return !!rules && !rules.some((r) => r.outcome === 'fired' && eventOf(doc, r.event_id)?.actions.some((a) => kindOf(a.node)))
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
