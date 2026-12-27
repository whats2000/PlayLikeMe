// The one sentence the title bar says about the run: a kind, the reason behind it and, while
// the run waits for a screen, what it waits for and how long it has.
import type { ScenarioStatus, UiEvent, UiRunInfo, UiScenario, UiStep } from '../api/contract'

export type StatusEntry = ScenarioStatus
export type StatusKind = 'loading' | 'unreadable' | 'idle' | 'starting' | 'running' | 'waiting' | 'paused' | 'held' | 'stopped' | 'failed'

export interface Status {
  kind: StatusKind
  /** raw data, not prose: the run's logged reason, a pause reason, or (running) the state id */
  reason: string
  /** the reason of a waiting run (held, paused) in every panel language, when the daemon sent it */
  reasons?: Record<string, string>
  wait?: { state: string; elapsedMs: number; limitMs: number }
  /** running: the event the newest step fired */
  event?: string
  /** running: Observe cannot see the game now (`reason` says why); it goes on by itself */
  outOfView?: boolean
  /** held: the run was handed to the author (yielded), not paused by them */
  yielded?: boolean
  /** paused: the pause's kind (unknown_state, transition_timeout, ...) */
  pauseKind?: string
  /** a stopped or failed run: its id and how many steps it took (the tooltip names them) */
  run?: { id: string; steps: number }
  /** a ■ / ⏸ / ▶ pressed and not yet answered by the run's status */
  pending?: 'hold' | 'resume' | 'stop'
}

export interface StatusInput {
  entry: StatusEntry | null
  run: UiRunInfo | null
  lastStep: UiStep | null
  scenario: UiScenario
  /** `now` and `stepAt` are on one clock (ms): the caller adds the wall time since the step
   * arrived to the step's own `t_ms` for a live run, and passes both equal for a recorded one */
  now: number
  stepAt: number
}

export function findEvent(scenario: UiScenario, id: string): UiEvent | null {
  for (const s of scenario.states) for (const e of s.events) if (e.id === id) return e
  for (const e of scenario.global_events) if (e.id === id) return e
  for (const e of scenario.on_unknown) if (e.id === id) return e
  return null
}

export function statusOf(i: StatusInput): Status {
  const { run, lastStep: step } = i
  if (!run) {
    return i.entry?.run && i.entry.run_status === 'running' ? { kind: 'starting', reason: '' } : { kind: 'idle', reason: '' }
  }
  const reason = run.reason ?? ''
  const reasons = run.reasons ? { reasons: run.reasons } : {}
  switch (run.status) {
    case 'running': {
      if (reason) return { kind: 'running', reason, outOfView: true, ...reasons }
      if (!step) return { kind: 'starting', reason: '' }
      if (step.status === 'expecting') {
        // the daemon keeps the last fired event's expect
        const ex = step.fired.map((id) => findEvent(i.scenario, id)?.expect).reverse().find((x) => x)
        if (ex) {
          const elapsed = Math.max(0, i.now - i.stepAt)
          const wait = { state: ex.state, elapsedMs: Math.min(elapsed, ex.timeout_ms), limitMs: ex.timeout_ms }
          if (elapsed > ex.timeout_ms) {
            // 'continue': the daemon's next step is running again; otherwise it pauses with an incident
            if (ex.on_timeout === 'continue') return { kind: 'running', reason: step.state ?? '' }
            return { kind: 'failed', reason: 'wait timed out', wait }
          }
          return { kind: 'waiting', reason: '', wait }
        }
      }
      return { kind: 'running', reason: step.state ?? '', ...(step.fired[0] ? { event: step.fired[0] } : {}) }
    }
    case 'held':
      return { kind: 'held', reason, ...reasons }
    case 'yielded':
      return { kind: 'held', reason, yielded: true, ...reasons }
    case 'paused':
      return { kind: 'paused', reason: step?.pause?.reason || reason, ...reasons, ...(step?.pause?.kind ? { pauseKind: step.pause.kind } : {}) }
    case 'error':
      return { kind: 'failed', reason, run: { id: run.id, steps: run.steps_total } }
    default:
      return { kind: 'stopped', reason, run: { id: run.id, steps: run.steps_total } }
  }
}

/** What the daemon's status entry says of the run it hosts: used while another run is viewed,
 * whose steps are not loaded (so a wait is not timed, it reads running). */
export function statusOfEntry(entry: StatusEntry): Status {
  const reason = entry.reason ?? ''
  const reasons = entry.reasons ? { reasons: entry.reasons } : {}
  switch (entry.run_status) {
    case 'running':
      return reason ? { kind: 'running', reason, outOfView: true, ...reasons } : { kind: 'running', reason: entry.state ?? '' }
    case 'held':
      return { kind: 'held', reason, ...reasons }
    case 'yielded':
      return { kind: 'held', reason, yielded: true, ...reasons }
    case 'paused':
      return { kind: 'paused', reason, ...reasons }
    case 'error':
      return { kind: 'failed', reason }
    default:
      return { kind: 'stopped', reason }
  }
}

/** The step that began the wait the newest step is part of: walking back over steps that are
 * still expecting, the one that fired an event. Null if the newest step is not expecting. */
export function waitBegan(steps: readonly UiStep[]): UiStep | null {
  for (let j = steps.length - 1; j >= 0 && steps[j]!.status === 'expecting'; j--) {
    if (steps[j]!.fired.length) return steps[j]!
  }
  return null
}
