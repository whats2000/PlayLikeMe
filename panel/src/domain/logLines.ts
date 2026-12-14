// The event log as lines, and the lines as the rows the list shows. There are no log lines in the
// run document (the daemon sends steps): a step writes a line when it enters a state, fires or
// refuses an event, pauses, swaps version or waits for the next screen, and the run's end writes
// one more. A line holds an i18n key and its arguments, never text, so the log follows the locale.
import type { UiRun, UiRunInfo, UiStep } from '../api/contract'
import { runLabel, type Launch } from './runStart'

export type LogLevel = 'info' | 'warn' | 'error'
export type LogKind = 'start' | 'enter' | 'fire' | 'refuse' | 'pause' | 'stop' | 'swap' | 'wait'

export interface LogLine {
  /** the step's position in `run.steps` (what a click jumps to) */
  i: number
  seq: number
  tMs: number
  level: LogLevel
  kind: LogKind
  /** the state the step was in (null: an unknown screen, or waiting between screens) */
  state: string | null
  key: string
  args: Record<string, string | number>
}

export type Row =
  | { type: 'head'; section: number; line: LogLine; count: number; matched: number; dwellMs: number; warns: number; errors: number }
  /** `line` is the first of the `times` merged lines, `last` the last */
  | { type: 'line'; line: LogLine; times: number; last: LogLine }

/** What a waiting step waits for: the screen the event that fired before it expects, and for how
 * long (null: the event names none). */
export type ExpectOf = (event: string) => { state: string; timeoutMs: number } | null

/** Where the run stood after the last line that placed it: on a state (or an unknown screen, null),
 * or between screens. Kept per line array, so placing a step never searches the lines. */
interface Place {
  at: string | null | 'between'
  /** the last event fired, and when */
  fired: { e: string; tMs: number } | null
}
const places = new WeakMap<LogLine[], Place>()

function placeOf(lines: LogLine[]): Place | null {
  const p = places.get(lines)
  if (p) return p
  if (!lines.length) return null
  // lines built elsewhere: read them once, from the end
  const out: Place = { at: null, fired: null }
  let k = lines.length - 1
  for (; k >= 0 && lines[k].kind !== 'enter' && lines[k].kind !== 'wait'; k--) {
    if (!out.fired && lines[k].kind === 'fire') out.fired = { e: String(lines[k].args.e), tMs: lines[k].tMs }
  }
  out.at = k < 0 ? null : lines[k].kind === 'wait' ? 'between' : lines[k].state
  places.set(lines, out)
  return out
}

/** Append the lines step `i` writes; earlier lines are never touched. A step writes a line when it
 * reaches another state or an unknown screen, starts waiting between screens, fires or refuses an
 * event, pauses or swaps version. */
export function appendStep(lines: LogLine[], step: UiStep, i: number, expectOf?: ExpectOf): void {
  const add = (level: LogLevel, kind: LogKind, key: string, args: Record<string, string | number> = {}, state = step.state) =>
    lines.push({ i, seq: step.seq, tMs: step.t_ms, level, kind, state, key, args })
  const was = placeOf(lines)
  const place: Place = { at: was?.at ?? null, fired: was?.fired ?? null }
  const now = step.state ?? (step.status === 'expecting' ? 'between' : null)
  if (!was || now !== was.at) {
    if (step.state != null) add('info', 'enter', 'log.enter', { s: step.state })
    else if (now === 'between') {
      const to = place.fired && expectOf ? expectOf(place.fired.e) : null
      if (to && place.fired) add('info', 'wait', 'log.waitFor', { s: to.state, e: step.t_ms - place.fired.tMs, l: to.timeoutMs }, null)
      else add('info', 'wait', 'log.wait', {}, null)
    } else add('warn', 'enter', 'log.unknown')
    place.at = now
  }
  for (const e of step.fired) {
    add('info', 'fire', 'log.fire', { e })
    place.fired = { e, tMs: step.t_ms }
  }
  for (const [e, why] of step.refused) add('warn', 'refuse', why ? 'log.refuse' : 'log.refuseBare', why ? { e, why } : { e })
  if (step.pause) add('error', 'pause', 'log.pause', { r: step.pause.reason })
  if (step.swapped) add('info', 'swap', step.version != null ? 'log.swap' : 'log.swapBare', step.version != null ? { n: step.version } : {})
  places.set(lines, place)
}

/** The line the run's end writes (null while it runs, or with no steps). */
export function endLine(run: UiRunInfo | null): LogLine | null {
  const st = run?.status
  const last = run?.steps.at(-1)
  if (!run || !st || !last || st === 'running') return null
  const level: LogLevel = st === 'error' ? 'error' : st === 'paused' ? 'warn' : 'info'
  const reason = run.reason ?? ''
  return {
    i: run.steps.length - 1,
    seq: last.seq,
    tMs: last.t_ms,
    level,
    kind: 'stop',
    state: last.state,
    key: reason ? 'log.end' : 'log.endBare',
    args: reason ? { s: st, r: reason } : { s: st },
  }
}

/** The run's first line, "Start #0012 · safe · tab · runs v3 (drafts not used)": for the run this
 * panel started (`launch`, which knows the tab, the version live then and the drafts waiting) or a
 * live run its daemon hosts (its mode, `tab` the daemon names, the version of its first step).
 * Null for a replay, or a run nothing is known of. */
export function startLine(doc: UiRun, launch: Launch | null, tab: string | null = null): LogLine | null {
  const run = doc.run
  if (!run) return null
  const mode = launch?.mode ?? (run.kind === 'live' ? run.mode : null)
  if (!mode) return null
  const first = run.steps[0]
  const v = launch?.v ?? first?.version ?? doc.versions.live
  const args: Record<string, string | number> = { r: runLabel(doc.scenario.id, run.id), m: mode, v }
  const t = launch?.tab || tab
  if (t) args.t = t
  if (launch?.drafts) args.dr = launch.drafts
  return {
    i: 0,
    seq: first?.seq ?? 0,
    tMs: run.start_ms ?? first?.t_ms ?? 0,
    level: 'info',
    kind: 'start',
    state: null,
    key: t ? 'log.start' : 'log.startNoTab',
    args,
  }
}

/** Where an event's `expect` leads, read from the scenario. */
export function expectsIn(doc: UiRun): ExpectOf {
  const m = new Map<string, { state: string; timeoutMs: number }>()
  const all = [...doc.scenario.states.flatMap((st) => st.events), ...doc.scenario.global_events, ...doc.scenario.on_unknown]
  for (const e of all) if (e.expect) m.set(e.id, { state: e.expect.state, timeoutMs: e.expect.timeout_ms })
  return (e) => m.get(e) ?? null
}

/** Every line of the run, its end included. */
export function buildLines(doc: UiRun): LogLine[] {
  const run = doc.run
  if (!run) return []
  const out: LogLine[] = []
  const ex = expectsIn(doc)
  run.steps.forEach((s, i) => appendStep(out, s, i, ex))
  const end = endLine(run)
  if (end) out.push(end)
  return out
}

const same = (a: LogLine, b: LogLine) => {
  if (a.level !== b.level || a.key !== b.key) return false
  const ka = Object.keys(a.args)
  return ka.length === Object.keys(b.args).length && ka.every((k) => a.args[k] === b.args[k])
}

/** The rows of the list. Each `enter` line opens a section and is its header (it is not a row of
 * its own). Only sections with a visible line show; consecutive visible lines of a section with
 * the same level and text merge into one row, `times` counting them. A header counts its
 * section's lines, how many are visible, how long the run stayed (to the next section, the last
 * one to its last line) and its warnings and errors (the header's own line included). */
export function sectionize(lines: readonly LogLine[], visible: (l: LogLine) => boolean): Row[] {
  // sections: [first line, end) over `lines`
  const starts: number[] = []
  lines.forEach((l, k) => {
    if (l.kind === 'enter' || k === 0) starts.push(k)
  })
  const out: Row[] = []
  const lastT = lines.length ? lines[lines.length - 1].tMs : 0
  for (let s = 0; s < starts.length; s++) {
    const a = starts[s]
    const b = s + 1 < starts.length ? starts[s + 1] : lines.length
    const head = lines[a]
    let matched = 0
    let warns = 0
    let errors = 0
    for (let k = a; k < b; k++) {
      if (lines[k].level === 'warn') warns++
      else if (lines[k].level === 'error') errors++
      if (visible(lines[k])) matched++
    }
    if (!matched) continue
    out.push({
      type: 'head',
      section: s,
      line: head,
      count: b - a,
      matched,
      dwellMs: (s + 1 < starts.length ? lines[b].tMs : lastT) - head.tMs,
      warns,
      errors,
    })
    let run: { type: 'line'; line: LogLine; times: number; last: LogLine } | null = null
    for (let k = head.kind === 'enter' ? a + 1 : a; k < b; k++) {
      const l = lines[k]
      if (!visible(l)) {
        run = null // only lines next to each other in the log merge
        continue
      }
      if (run && same(run.line, l)) {
        run.times++
        run.last = l
      } else out.push((run = { type: 'line', line: l, times: 1, last: l }))
    }
  }
  return out
}
