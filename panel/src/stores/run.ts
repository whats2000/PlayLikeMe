// The run being looked at: its document, the step the panel stands on, and whether that step
// follows the live tail.
import { defineStore } from 'pinia'
import { computed, ref, shallowRef, triggerRef } from 'vue'
import { api } from '../api/client'
import type { RunStatus, StepStatus, UiRule, UiRun, UiStep } from '../api/contract'
import { useConnection, type WsItem } from './connection'

/** the run statuses of a run its daemon still hosts */
export const HOSTED: readonly string[] = ['running', 'held', 'paused', 'yielded']

export const useRun = defineStore('run', () => {
  // Shallow: a run can hold tens of thousands of steps, and nothing edits them in place except
  // `stepItem`, which triggers the ref itself.
  const doc = shallowRef<UiRun | null>(null)
  /** the current step (a position in `run.steps`) */
  const index = ref(0)
  /** true: the index tracks the newest step as steps arrive */
  const follow = ref(true)
  const error = ref<string | null>(null)

  // A fresh array per change, so readers recompute when `stepItem` appends in place.
  const steps = computed<UiStep[]>(() => doc.value?.run?.steps.slice() ?? [])
  const last = computed(() => Math.max(0, steps.value.length - 1))
  const conn = useConnection()
  /** the run the daemon hosts for the viewed scenario, or null (none: ▶ may start one) */
  const hostedRun = computed(() => {
    const id = doc.value?.scenario.id
    const e = id ? conn.status.find((x) => x.id === id) : undefined
    return e?.run && HOSTED.includes(e.run_status ?? '') ? e.run : null
  })
  /** another run than the one viewed is hosted: the view is the past, ⏭ goes to that run */
  const elsewhere = computed(() => hostedRun.value !== null && hostedRun.value !== (doc.value?.run?.id ?? null))
  /** looking back: not following and not on the newest step, or at a run that is not the hosted one */
  const past = computed(() => elsewhere.value || (!follow.value && steps.value.length > 0 && index.value < last.value))

  // Rules of uneventful steps, fetched on demand; keyed by run and seq, one request each.
  let rules = new Map<string, Promise<UiRule[] | null>>()
  let loadSeq = 0

  async function load(scenario: string, run?: string): Promise<void> {
    const seq = ++loadSeq
    try {
      const d = await api.uiRun(scenario, run)
      if (seq !== loadSeq) return
      doc.value = d
      rules = new Map()
      error.value = null
      follow.value = true
      index.value = Math.max(0, (d.run?.steps.length ?? 0) - 1)
    } catch (e) {
      if (seq === loadSeq) error.value = e instanceof Error ? e.message : String(e)
    }
  }

  /** the re-read in flight, and the one more asked meanwhile (any number of asks: one read) */
  let rereading: Promise<void> | null = null
  let next: Promise<void> | null = null
  /** Read the scenario and its versions again (a version went live): the run, the step and
   * following stay as they are. Never two reads at once: asked while one is in flight, it reads
   * once more after it (the change may have landed after that one began). An answer for another
   * run, or after a load, is dropped. */
  function reread(): Promise<void> {
    if (!rereading) {
      rereading = readAgain().finally(() => (rereading = null))
      return rereading
    }
    next ??= rereading.then(() => {
      next = null
      return reread()
    })
    return next
  }
  async function readAgain(): Promise<void> {
    const d = doc.value
    if (!d) return
    const at = loadSeq
    try {
      const n = await api.uiRun(d.scenario.id, d.run?.id)
      const now = doc.value
      if (at !== loadSeq || !now || now.scenario.id !== d.scenario.id) return
      doc.value = { ...now, scenario: n.scenario, versions: n.versions }
    } catch {
      /* offline or a refusal: what is shown stays; the next change reads again */
    }
  }

  /** The run named by `?scenario=&run=`, else the first scenario's latest run. */
  async function start(search: string = typeof location === 'undefined' ? '' : location.search): Promise<void> {
    const q = new URLSearchParams(search)
    const scenario = q.get('scenario')
    if (scenario) return load(scenario, q.get('run') ?? 'latest')
    try {
      const first = (await api.status())[0]
      if (first) await load(first.id, 'latest')
    } catch (e) {
      error.value = e instanceof Error ? e.message : String(e)
    }
  }

  const clamp = (i: number) => Math.min(last.value, Math.max(0, Math.round(i)))

  function select(i: number): void {
    index.value = clamp(i)
    follow.value = false
  }
  function step(delta: number): void {
    select(index.value + delta)
  }
  function home(): void {
    select(0)
  }
  function end(): void {
    index.value = last.value
    follow.value = true
  }
  /** ⏭: back to the newest step, or to the hosted run when another one is viewed */
  function goLive(): void {
    const id = doc.value?.scenario.id
    if (id && elsewhere.value && hostedRun.value) void load(id, hostedRun.value)
    else end()
  }

  function rulesAt(i: number): Promise<UiRule[] | null> {
    const run = doc.value?.run
    const s = run?.steps[i]
    if (!run || !s) return Promise.resolve(null)
    if (s.rules) return Promise.resolve(s.rules)
    const key = `${run.id}:${s.seq}`
    let p = rules.get(key)
    if (!p) {
      const cache = rules
      p = api.step(run.id, s.seq).catch(() => {
        cache.delete(key) // not cached: the next ask tries again
        return null
      })
      cache.set(key, p)
    }
    return p
  }

  /** A `step` item from the socket: appended to the run it belongs to. The item carries the time
   * and frame ref of the step's run-log line (an older daemon sent neither: the step then lands
   * 1 ms after the last one). It has no rules or memory, so `rules` is null (`rulesAt` fetches
   * them) and the memory repeats the last step's. A step with a frame of its own is kept; one
   * without keeps the state of the last frame range, as the daemon extends a stored index. */
  function stepItem(item: WsItem): void {
    const run = doc.value?.run
    if (!run || item.run !== run.id || typeof item.seq !== 'number') return
    const prev = run.steps.at(-1)
    if (prev && item.seq <= prev.seq && !item.swapped) return
    const n = run.steps.length
    run.steps.push({
      seq: item.seq,
      t_ms: typeof item.t_ms === 'number' ? item.t_ms : (prev?.t_ms ?? 0) + (prev ? 1 : 0),
      state: typeof item.state === 'string' ? item.state : null,
      fired: Array.isArray(item.fired) ? (item.fired as string[]) : [],
      refused: [],
      status: (item.status as StepStatus) ?? 'running',
      pause: null,
      frame: typeof item.frame === 'string' ? item.frame : null,
      swapped: Boolean(item.swapped),
      version: null,
      rules: null,
      memory: { ...(prev?.memory ?? {}) },
      reads: null,
      identify: null,
      lookalikes: null,
    })
    const tail = run.frame_ranges.at(-1)
    const state = typeof item.frame === 'string' ? true : (tail?.[2] ?? null)
    if (tail && tail[1] === n - 1 && tail[2] === state) tail[1] = n
    else run.frame_ranges.push([n, n, state])
    triggerRef(doc)
    if (follow.value) index.value = n
  }

  /** A `run` item from the socket: the run's status and reason moved (held, stopped, ...). The run
   * object is replaced, not edited, so what reads its status sees the change; steps are shared. */
  function runItem(item: WsItem): void {
    const d = doc.value
    if (!d?.run || item.run !== d.run.id) return
    const status = item.status as RunStatus
    const reason = typeof item.reason === 'string' && item.reason ? item.reason : null
    doc.value = { ...d, run: { ...d.run, status, reason } }
  }

  return { doc, index, follow, error, steps, last, past, hostedRun, elsewhere, load, reread, start, select, step, home, end, goLive, rulesAt, stepItem, runItem }
})
