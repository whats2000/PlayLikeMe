// The event log as lines, and the lines as the rows the list shows. There are no log lines in the
// run document (the daemon sends steps): a step writes a line when it enters a state, fires or
// refuses an event, pauses, swaps version or waits for the next screen, and the run's end writes
// one more. A line holds an i18n key and its arguments, never text, so the log follows the locale.
import type { UiRun, UiRunInfo, UiStep } from '../api/contract'

export type LogLevel = 'info' | 'warn' | 'error'
export type LogKind = 'enter' | 'fire' | 'refuse' | 'pause' | 'stop' | 'swap' | 'wait'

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

/** The state a waiting step is headed for, from the event that fired before it (null: unknown). */
export type ExpectOf = (event: string) => string | null

/** Append the lines step `i` writes. Earlier lines are never touched: the state the run was in
 * before this step is the last line's (any change of state writes a line). */
export function appendStep(lines: LogLine[], step: UiStep, i: number, expectOf?: ExpectOf): void {
  const at = (level: LogLevel, kind: LogKind, key: string, args: Record<string, string | number> = {}, state = step.state) =>
    lines.push({ i, seq: step.seq, tMs: step.t_ms, level, kind, state, key, args })
  const prev = lines.length ? lines[lines.length - 1] : null
  if (!prev) {
    if (step.state != null) at('info', 'enter', 'log.enter', { s: step.state })
    else at('warn', 'enter', 'log.unknown')
  } else if (step.state !== prev.state || (prev.kind === 'wait' && step.state == null && step.status !== 'expecting')) {
    if (step.state != null) at('info', 'enter', 'log.enter', { s: step.state })
    else if (step.status === 'expecting') {
      // between screens: the run waits for the screen the last fired event expects
      const fired = [...lines].reverse().find((l) => l.kind === 'fire')
      const to = fired && expectOf ? expectOf(String(fired.args.e)) : null
      if (prev.kind !== 'wait') at('info', 'wait', to ? 'log.waitFor' : 'log.wait', to ? { s: to } : {}, null)
    } else at('warn', 'enter', 'log.unknown')
  }
  for (const e of step.fired) at('info', 'fire', 'log.fire', { e })
  for (const [e, why] of step.refused) at('warn', 'refuse', why ? 'log.refuse' : 'log.refuseBare', why ? { e, why } : { e })
  if (step.pause) at('error', 'pause', 'log.pause', { r: step.pause.reason })
  if (step.swapped) at('info', 'swap', step.version != null ? 'log.swap' : 'log.swapBare', step.version != null ? { n: step.version } : {})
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

/** Where an event's `expect` leads, read from the scenario. */
export function expectsIn(doc: UiRun): ExpectOf {
  const m = new Map<string, string>()
  for (const st of doc.scenario.states) for (const e of st.events) if (e.expect) m.set(e.id, e.expect.state)
  for (const e of [...doc.scenario.global_events, ...doc.scenario.on_unknown]) if (e.expect) m.set(e.id, e.expect.state)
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
