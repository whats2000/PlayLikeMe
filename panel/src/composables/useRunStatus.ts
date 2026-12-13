// The title bar's status: `statusOf` over the run store and the connection, with the clock that
// lets a wait count up to the 0.1 s between the daemon's steps.
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { statusOf, waitBegan, type Status } from '../domain/status'
import { useConnection } from '../stores/connection'
import { useRun } from '../stores/run'

export const TICK_MS = 100

export function useRunStatus() {
  const run = useRun()
  const conn = useConnection()
  const wall = ref(Date.now())
  const mountedAt = Date.now()

  const info = computed(() => run.doc?.run ?? null)
  const steps = computed(() => info.value?.steps ?? [])
  // read through `run.doc`, which the store re-triggers when a step arrives in place
  const newest = computed(() => (run.doc ? steps.value.at(-1) ?? null : null))
  const began = computed(() => (run.doc ? waitBegan(steps.value) : null))
  const counting = computed(() => info.value?.status === 'running' && began.value != null)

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
    const d = run.doc
    if (!d) return { kind: 'idle', reason: '' }
    const entry = conn.status.find((e) => e.id === d.scenario.id) ?? null
    const last = began.value ?? newest.value
    // A live run goes on counting between steps; a recorded one only has its steps' own times.
    const since = info.value?.kind === 'live' ? Math.max(0, wall.value - (conn.lastStepAt ?? mountedAt)) : 0
    return statusOf({
      entry,
      run: info.value,
      lastStep: last,
      scenario: d.scenario,
      now: (newest.value?.t_ms ?? 0) + since,
      stepAt: last?.t_ms ?? 0,
    })
  })
  return { status }
}
