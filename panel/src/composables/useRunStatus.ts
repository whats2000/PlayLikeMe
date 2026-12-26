// The title bar's status: `statusOf` over the run store and the connection, with the clock that
// lets a wait count up to the 0.1 s between the daemon's steps.
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { statusOf, statusOfEntry, waitBegan, type Status } from '../domain/status'
import { useRun } from '../stores/run'
import { useConnection } from '../stores/connection'
import { useRunStart } from '../stores/runStart'

export const TICK_MS = 100

export function useRunStatus() {
  const run = useRun()
  const conn = useConnection()
  const start = useRunStart()
  const wall = ref(Date.now())

  const info = computed(() => run.doc?.run ?? null)
  const steps = computed(() => info.value?.steps ?? [])
  // read through `run.doc`, which the store re-triggers when a step arrives in place
  const newest = computed(() => (run.doc ? steps.value.at(-1) ?? null : null))
  const began = computed(() => (run.doc ? waitBegan(steps.value) : null))
  // One predicate for both the timer and the wall-time add: a hosted run that is running and
  // waiting. A recorded (stopped) run has only its steps' own times.
  const counting = computed(() => !!info.value?.kind && info.value.status === 'running' && began.value != null)

  // The wait's elapsed time is `base` (from the steps' own times, or frozen when the run left
  // running) plus the wall time since `at`. Only the viewed run's steps and status move it, so
  // another run's step, or time spent held, never counts.
  const clock = ref({ base: 0, at: Date.now() })
  const stepBase = () => (newest.value && began.value ? newest.value.t_ms - began.value.t_ms : 0)
  watch(
    () => `${info.value?.id}:${newest.value?.seq}:${began.value?.seq}`, // a string: an array would differ every time
    () => { clock.value = { base: stepBase(), at: Date.now() } },
    { immediate: true },
  )
  watch(counting, (on, was) => {
    if (was && !on) clock.value = { base: clock.value.base + (Date.now() - clock.value.at), at: Date.now() }
    else if (on && !was) clock.value = { ...clock.value, at: Date.now() }
  })

  let timer: ReturnType<typeof setInterval> | undefined
  const stop = () => { clearInterval(timer); timer = undefined }
  watch(counting, (on) => {
    stop()
    if (on) {
      wall.value = Date.now()
      timer = setInterval(() => { wall.value = Date.now() }, TICK_MS)
    }
  }, { immediate: true })
  onBeforeUnmount(stop)

  const status = computed<Status>(() => {
    const s = base.value
    // a pressed control, until the run's status answers (the colour of where it is going)
    const p = run.ctlPending
    if (!p || s.kind === 'loading' || s.kind === 'unreadable') return s
    return { ...s, kind: p === 'resume' ? 'running' : p === 'stop' ? 'stopped' : 'held', pending: p }
  })
  const base = computed<Status>(() => {
    const d = run.doc
    // a start this panel sent: the run is connecting to its tab and has taken no step yet
    if (start.phase === 'starting') return { kind: 'starting', reason: start.chosen?.title ?? '' }
    if (!d) return run.error ? { kind: 'unreadable', reason: run.error } : { kind: 'loading', reason: '' }
    const entry = conn.status.find((e) => e.id === d.scenario.id) ?? null
    // a past run viewed while another runs: the status is the running one's (the tag names it)
    if (run.elsewhere && entry) return statusOfEntry(entry)
    const last = began.value ?? newest.value
    const since = counting.value ? Math.max(0, wall.value - clock.value.at) : 0
    return statusOf({
      entry,
      run: info.value,
      lastStep: last,
      scenario: d.scenario,
      now: clock.value.base + since,
      stepAt: 0,
    })
  })
  return { status }
}
