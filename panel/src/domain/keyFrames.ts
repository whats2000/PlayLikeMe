// What an incident's report is read from, all of it the run's own steps: the incident's step and the
// screens that tell its story - the last one the run recognised before it, every step of the stretch
// it could not recognise (each with what it tried there), the incident's own, the first one after it.
import type { IncidentStep, UiIncident, UiStep } from '../api/contract'

export type KeyRole = 'before' | 'lost' | 'incident' | 'after'

export interface KeyFrame {
  role: KeyRole
  /** the step's index in the run's steps */
  idx: number
  seq: number
  /** the state the run recognised there; null = it did not */
  state: string | null
  /** the rule the run tried there (or, in a run that clicks nothing, would have); null = none */
  fired: string | null
  /** its picture, as the incident's story names it; undefined: read it from the run's steps */
  ref?: string | null
  /** where it clicked, frame pixels, as the story says; undefined: read it from the step */
  click?: [number, number] | null
}

export interface KeyFrames {
  before: KeyFrame | null
  /** the unrecognised steps between `before` and the incident, oldest first */
  lost: KeyFrame[]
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

/** The index of the step the run went on at after an incident (what the daemon calls recovered);
 * -1 when it has not. */
export function recoveredIndex(steps: readonly UiStep[], inc: Pick<UiIncident, 'seq' | 'recovered'>): number {
  const at = inc.recovered ? incidentIndex(steps, inc.seq) : -1
  return at < 0 ? -1 : steps.findIndex((s, k) => k > at && (s.status === 'running' || s.status === 'expecting'))
}

/** What an incident's trace says each step tried: its `fire` and `would_fire` entries carry the
 * rule in `detail.event` (a run that observes fires nothing, so its steps' own records are empty). */
export function firedIn(trace: readonly Record<string, unknown>[]): Map<number, string> {
  const said = new Map<number, string>()
  for (const e of trace) {
    const d = e.detail as { event?: unknown } | null | undefined
    if ((e.kind === 'fire' || e.kind === 'would_fire') && typeof e.seq === 'number' && typeof d?.event === 'string' && !said.has(e.seq)) said.set(e.seq, d.event)
  }
  return said
}

/** The key frames around the incident at step `idx`; null when there is no such step. `said` is
 * what the incident's trace says a step tried, where the step's own record says nothing. */
export function keyFrames(steps: readonly UiStep[], idx: number, said: ReadonlyMap<number, string> = new Map()): KeyFrames | null {
  if (idx < 0 || idx >= steps.length) return null
  const at = (role: KeyRole, j: number): KeyFrame => ({
    role,
    idx: j,
    seq: steps[j].seq,
    state: steps[j].state,
    fired: role === 'lost' ? (steps[j].fired[0] ?? said.get(steps[j].seq) ?? null) : null,
  })
  let b = -1
  for (let j = idx - 1; j >= 0; j--)
    if (steps[j].state) {
      b = j
      break
    }
  const lost: KeyFrame[] = []
  for (let j = b + 1; j < idx; j++) lost.push(at('lost', j))
  // the run's stop marker is no screen, and a repeat of the incident's seq is not a later step
  const a = steps.findIndex((s, j) => j > idx && s.seq > steps[idx].seq && s.status !== 'stopped')
  return { before: b >= 0 ? at('before', b) : null, lost, incident: at('incident', idx), after: a >= 0 ? at('after', a) : null }
}

/** The key frames as the incident's story tells them: the daemon's own list of every step from the
 * last recognised one to the incident, so the report is the same whatever part of the run the panel
 * holds. `idx` is the step's index in `steps`, -1 when not held; the step after is the run's own.
 * Null when there is no story, or it does not end on the incident at `seq`: keyFrames tells it. */
export function storyFrames(story: readonly IncidentStep[], steps: readonly UiStep[], seq: number): KeyFrames | null {
  if (story.length < 2 || story[story.length - 1].seq !== seq) return null
  const idx = incidentIndex(steps, seq)
  let shown: string | null = null
  const at = (role: KeyRole, s: IncidentStep): KeyFrame => {
    // a step that kept no frame of its own still showed the one before it
    shown = s.frame ?? shown
    return {
      role, idx: incidentIndex(steps, s.seq), seq: s.seq, state: s.state,
      fired: role === 'lost' ? s.action : null, ref: shown, click: s.click,
    }
  }
  const before = at('before', story[0])
  const lost = story.slice(1, -1).map((s) => at('lost', s))
  const incident = at('incident', story[story.length - 1])
  const a = idx < 0 ? -1 : steps.findIndex((s, j) => j > idx && s.seq > seq && s.status !== 'stopped')
  const after = a < 0 ? null : { role: 'after' as const, idx: a, seq: steps[a].seq, state: steps[a].state, fired: null }
  return { before, lost, incident, after }
}

export interface AlbumGroup {
  id: string
  /** start: the last recognised screen; lost: a run of unrecognised steps that tried the same; end:
   * the incident and the step after it */
  part: 'start' | 'lost' | 'end'
  /** what a lost run tried (null: nothing); null for start and end */
  act: string | null
  frames: KeyFrame[]
}

/** The report's strip, in story order: the start, the lost steps grouped by what they tried in a
 * row, the end. */
export function albumGroups(k: KeyFrames): AlbumGroup[] {
  const out: AlbumGroup[] = []
  if (k.before) out.push({ id: 'start', part: 'start', act: null, frames: [k.before] })
  let g: AlbumGroup | null = null
  for (const f of k.lost) {
    if (!g || g.act !== f.fired) out.push((g = { id: `lost-${f.idx}`, part: 'lost', act: f.fired, frames: [] }))
    g.frames.push(f)
  }
  out.push({ id: 'end', part: 'end', act: null, frames: k.after ? [k.incident, k.after] : [k.incident] })
  return out
}
