// What the inspector says about one step: which rule it opens, the evidence boxes, how a condition
// reads ("value · need ..."), and which frame it shows.
import type { FrameRange, MemoryName, StateFrames, UiCondition, UiNode, UiRule, UiStep } from '../api/contract'
import { frameRefFor, frameStateAt, type FrameState } from './frameRanges'
import { formatDuration } from './timelineBands'
import type { Verdict } from './verdict'
import type { Ref } from '../stores/selection'

/** how a box reads: held (green), did not hold or was not reached (grey), failed (red), could
 * not tell (amber) */
export type BoxTone = 'ok' | 'no' | 'bad' | 'unk'
export function toneOf(check: string): BoxTone {
  if (check === 'true' || check === 'fired') return 'ok'
  if (check === 'false' || check === 'blocked' || check === 'not_reached') return 'no'
  return check === 'error' ? 'bad' : 'unk'
}

/** A box on the frame: an image rect, its label, and how its condition came out. */
export interface FrameBox {
  rect: [number, number, number, number]
  label: string
  tone: BoxTone
  /** the condition it is the evidence of */
  index: number
}

/** The rule open by default: the author's pick when the step has it (null: they closed them all),
 * else what fired, else the blocked one that got furthest. */
export function featured(rules: readonly UiRule[] | null, pick: string | null | undefined): UiRule | null {
  if (!rules || pick === null) return null
  if (pick) {
    const r = rules.find((x) => x.event_id === pick)
    if (r) return r
  }
  const fired = rules.find((r) => r.outcome === 'fired')
  if (fired) return fired
  let best: UiRule | null = null
  for (const r of rules) if (r.outcome === 'blocked' && (!best || (r.blocker ?? 0) >= (best.blocker ?? 0))) best = r
  return best
}

/** The evidence of a rule: one box per condition that looked at a region, labelled with its score
 * and bar (`digits` decimals: a node's own view reads 3), else its check in words. */
export function boxesOf(rule: UiRule | null | undefined, say: (key: string) => string = (k) => k, digits = 2): FrameBox[] {
  if (!rule) return []
  return rule.conditions
    .filter((c) => c.region)
    .map((c) => ({
      rect: [...c.region!] as FrameBox['rect'],
      label: c.score !== null ? `${c.score.toFixed(digits)}${c.bar !== null ? ` / ${c.bar}` : ''}` : say(`check.${c.check}`),
      tone: toneOf(c.check),
      index: c.index,
    }))
}

/** Where an action lands off the middle of what it is aimed at: a point for each action aimed at
 * a result (`at: result.x`) the rule saw, moved by its offset. No offset (or none that moves it) is
 * the middle, which the box says already. */
export function pointsOf(rule: UiRule | null | undefined, actions: readonly UiNode[]): { x: number; y: number }[] {
  if (!rule) return []
  const out: { x: number; y: number }[] = []
  for (const a of actions) {
    const at = a.params.at
    const o = a.params.offset as { x?: number; y?: number } | undefined
    if (typeof at !== 'string' || !at.startsWith('result.') || !o || (!o.x && !o.y)) continue
    const c = rule.conditions.find((x) => x.as === at.slice(7) && x.region)
    if (!c?.region) continue
    out.push({ x: c.region[0] + c.region[2] / 2 + (o.x ?? 0), y: c.region[1] + c.region[3] / 2 + (o.y ?? 0) })
  }
  return out
}

/** a word: text as it is, or an i18n key */
export type Word = string | { key: string; args?: Record<string, unknown> }

const unquote = (s: string) => s.replace(/^'(.*)'$/, '$1')

/** What a condition needs and what it saw, as "value · need ...", for the nodes whose parameters
 * say it (compare, flag_is, timer, verdict_is). Null: say only met / not met. */
export function condNeed(
  c: UiCondition,
  spec: UiNode | undefined,
  rule: UiRule | null,
  memory: Record<string, number>,
  names: readonly MemoryName[],
): { v: Word; n: Word } | null {
  const p = spec?.params ?? {}
  const node = c.node.replace(/^[\w-]+\./, '')
  /** a name's value: a result of an earlier condition (`result.x`), else memory, else the name */
  const val = (x: unknown): Word => {
    if (typeof x !== 'string') return String(x)
    if (x.startsWith('result.')) {
      const src = rule?.conditions.find((y) => y.as === x.slice(7))
      return src?.value != null ? unquote(src.value) : x
    }
    const m = names.find((y) => y.name === x || y.key === x)
    if (m && memory[m.key] !== undefined) return m.kind === 'flag' ? { key: memory[m.key] ? 'cond.set' : 'cond.unset' } : String(memory[m.key])
    return x
  }
  if (node === 'compare' && p.op != null) {
    const r = val(p.right)
    return { v: val(p.left), n: `${String(p.op)} ${typeof r === 'string' ? r : String(p.right)}` }
  }
  if (node === 'flag_is' && p.name != null) return { v: val(p.name), n: { key: p.is_set === false ? 'cond.unset' : 'cond.set' } }
  if (node === 'verdict_is' && p.verdict != null) return { v: String(p.result ?? '').replace(/^result\./, ''), n: String(p.verdict) }
  if (node === 'timer' && typeof p.every_ms === 'number') return { v: { key: `check.${c.check}` }, n: { key: 'cond.every', args: { t: formatDuration(p.every_ms) } } }
  return null
}

/** The words of a rule's verdict in the inspector's list: short ("blocked at N"); no verdict yet
 * (its record has not come) is pending, never "not reached". */
export function ruleWords(v: Verdict | null): [string, Record<string, unknown>] {
  if (!v) return ['l2.pending', {}]
  if (v.kind === 'blocked') return v.at !== undefined ? ['verdict.blockedAt', { i: v.at + 1 }] : ['verdict.blockedAny', {}]
  return [`verdict.${v.kind}`, {}]
}

/** The latest step at or before `i` that was in state `sid`, or -1. */
export function lastIn(steps: readonly UiStep[], sid: string, i: number): number {
  for (let j = Math.min(i, steps.length - 1); j >= 0; j--) if (steps[j].state === sid) return j
  return -1
}

export interface ShownFrame {
  /** what to load; null: nothing (a placeholder) */
  ref: string | null
  /** the frame state of the step (`kept` also for a recorded frame of a state not reached) */
  state: FrameState
  /** the frame is the step's own: its boxes belong on it */
  own: boolean
  /** the seq of the step the frame is from (this run), else null */
  seq: number | null
  /** the recorded frame (an earlier run) standing in, else null */
  recorded: StateFrames[string] | null
}

/** The frame the inspector shows for step `k`. A kept step shows its own frame, else the nearest
 * earlier one; a cleared step shows its state's recorded frame (never the deleted file); a step
 * that never had one shows none. With no step (`k` < 0), the recorded frame of `sid`. */
export function frameOf(
  steps: readonly UiStep[],
  ranges: readonly FrameRange[],
  k: number,
  recorded: StateFrames,
  sid?: string | null,
): ShownFrame {
  const none: ShownFrame = { ref: null, state: 'none', own: false, seq: null, recorded: null }
  if (k < 0 || k >= steps.length) {
    const rec = sid ? recorded[sid] : undefined
    return rec ? { ref: rec.frame, state: 'kept', own: false, seq: null, recorded: rec } : none
  }
  const state = frameStateAt(ranges, k)
  if (state === 'none') return none
  if (state === 'cleared') {
    const s = steps[k].state
    const rec = s ? recorded[s] : undefined
    return { ref: rec?.frame ?? null, state, own: false, seq: null, recorded: rec ?? null }
  }
  const ref = frameRefFor(steps, ranges, k)
  let from = k
  while (from > 0 && !steps[from].frame) from--
  return { ref, state, own: !!steps[k].frame && ref === steps[k].frame, seq: ref ? steps[from].seq : null, recorded: null }
}

/** The time spent in state `sid` up to step `i` (each step lasts until the next one starts; step
 * `i` itself has not ended). */
export function dwellUpTo(steps: readonly UiStep[], sid: string, i: number): number {
  let ms = 0
  for (let j = 0; j < Math.min(i, steps.length - 1); j++) if (steps[j].state === sid) ms += steps[j + 1].t_ms - steps[j].t_ms
  return ms
}

/** The name the inspector heads a selection with: an incident by what it is (which one is the line
 * beside it), a node by its event, a node of the values read every step by that group's name. */
export function selName(p: Ref, t: (key: string) => string): string {
  if (p.kind === 'incident') return t('insp.incident')
  if (p.kind === 'state' || p.kind === 'event') return p.id
  if (p.kind === 'change') return String(p.n)
  if (p.kind === 'group') return t(p.id === '@perceive' ? 'canvas.perceive' : p.id === '@maybe' ? 'canvas.groupMaybe' : 'canvas.groupAny')
  return p.event || t('canvas.perceive')
}

/** The note on the inspector's frame, every view the same: a recorded frame is from the last run
 * (which run, which step: the demo's src_rec); an earlier step's frame names its step. */
export function frameNote(f: ShownFrame, t: (key: string, args?: Record<string, unknown>) => string): { text: string; tip: string } | null {
  if (f.recorded && f.state === 'kept') return { text: t('fv.srcRec', { r: f.recorded.run, n: f.recorded.seq }), tip: t('fv.srcRecTip') }
  if (f.state === 'kept' && !f.own && f.seq !== null) return { text: t('fv.from', { n: f.seq }), tip: t('fv.fromTip') }
  return null
}

/** the events that fired at a step: its own list, else its record's */
const firedAt = (s: UiStep): string[] => (s.fired.length ? s.fired : (s.rules ?? []).filter((r) => r.outcome === 'fired').map((r) => r.event_id))

/** What step `i` waits for while the run says it expects the next screen: the last event that fired
 * with an expectation since the wait began, its screen, its limit and the time so far. Null when
 * the step is not waiting, or nothing it waits on names a screen. */
export function waitingAt(
  steps: readonly UiStep[],
  i: number,
  expectOf: (event: string) => { state: string; timeoutMs: number } | null,
): { event: string; target: string; limit: number; elapsed: number } | null {
  if (i < 0 || i >= steps.length || steps[i].status !== 'expecting') return null
  for (let j = i; j >= 0; j--) {
    for (const e of firedAt(steps[j])) {
      const x = expectOf(e)
      if (x) return { event: e, target: x.state, limit: x.timeoutMs, elapsed: steps[i].t_ms - steps[j].t_ms }
    }
    if (j < i && steps[j].status !== 'expecting') break
  }
  return null
}
