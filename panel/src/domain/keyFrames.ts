// What an incident's details are read from, all of it the run's own steps: the incident's step, the
// three screens that tell its story (the last one the run recognised before it, its own, the first
// one after it) and the decisions the run took on the way up to it.
import type { UiIncident, UiStep } from '../api/contract'

export type KeyRole = 'before' | 'incident' | 'after'

export interface KeyFrame {
  role: KeyRole
  /** the step's index in the run's steps */
  idx: number
  seq: number
  /** the state the run recognised there; null = it did not */
  state: string | null
}

export interface KeyFrames {
  before: KeyFrame | null
  incident: KeyFrame
  /** null: the run has no later step */
  after: KeyFrame | null
}

/** The incident that sits on step `seq` (the first one, as the step's alert names it). */
export function incidentAt(incidents: readonly UiIncident[] | undefined, seq: number | null | undefined): UiIncident | null {
  return seq == null ? null : (incidents?.find((i) => i.seq === seq) ?? null)
}

/** The index of the step an incident is on: the first with its seq (a run stopped on the pause
 * logs the same seq again as its stop marker). -1 when the run holds no such step. */
export function incidentIndex(steps: readonly UiStep[], seq: number): number {
  return steps.findIndex((s) => s.seq === seq)
}

const at = (role: KeyRole, steps: readonly UiStep[], idx: number): KeyFrame => ({ role, idx, seq: steps[idx].seq, state: steps[idx].state })

/** The key frames around the incident at step `idx`; null when there is no such step. */
export function keyFrames(steps: readonly UiStep[], idx: number): KeyFrames | null {
  if (idx < 0 || idx >= steps.length) return null
  let b = -1
  for (let j = idx - 1; j >= 0; j--)
    if (steps[j].state) {
      b = j
      break
    }
  // the run's stop marker is no screen, and a repeat of the incident's seq is not a later step
  const a = steps.findIndex((s, j) => j > idx && s.seq > steps[idx].seq && s.status !== 'stopped')
  return { before: b >= 0 ? at('before', steps, b) : null, incident: at('incident', steps, idx), after: a >= 0 ? at('after', steps, a) : null }
}

export interface Decision {
  seq: number
  state: string | null
  /** the rule that fired (or, in a run that clicks nothing, would have); null: none did */
  fired: string | null
}

/** The decisions of the last `n` steps before step `idx`, oldest first. A step's own record names the
 * rule that fired; where it does not (a run that observes fires nothing), the incident's trace does:
 * its `fire` and `would_fire` entries carry the rule in `detail.event`. */
export function decisionsBefore(steps: readonly UiStep[], idx: number, trace: readonly Record<string, unknown>[], n = 6): Decision[] {
  if (idx <= 0) return []
  const said = new Map<number, string>()
  for (const e of trace) {
    const d = e.detail as { event?: unknown } | null | undefined
    if ((e.kind === 'fire' || e.kind === 'would_fire') && typeof e.seq === 'number' && typeof d?.event === 'string' && !said.has(e.seq)) said.set(e.seq, d.event)
  }
  return steps.slice(Math.max(0, idx - n), idx).map((s) => ({ seq: s.seq, state: s.state, fired: s.fired[0] ?? said.get(s.seq) ?? null }))
}
