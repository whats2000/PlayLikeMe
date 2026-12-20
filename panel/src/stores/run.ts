// The run being looked at: its document, the step the panel stands on, and whether that step
// follows the live tail.
import { defineStore } from 'pinia'
import { computed, ref, shallowRef, triggerRef, watch } from 'vue'
import { api } from '../api/client'
import type { UiAct, LiveState, RunStatus, StepStatus, UiRule, UiRun, UiStep } from '../api/contract'
import { t } from '../i18n'
import { isReasons, useConnection, type WsItem } from './connection'
import { savedView } from './reload'
import { useToasts } from './toasts'

/** the run statuses of a run its daemon still hosts */
export const HOSTED: readonly string[] = ['running', 'held', 'paused', 'yielded']

type LiveStates = Record<string, LiveState>

const SCN_KEY = 'plm.scenario'
function safeGet(k: string): string | null {
  try { return localStorage.getItem(k) } catch { return null }
}
function safeSet(k: string, v: string): void {
  try { localStorage.setItem(k, v) } catch { /* private mode: not remembered */ }
}
export const useRun = defineStore('run', () => {
  // Shallow: a run can hold tens of thousands of steps, and nothing edits them in place except
  // `stepItem`, which triggers the ref itself.
  const doc = shallowRef<UiRun | null>(null)
  /** the current step (a position in `run.steps`) */
  const index = ref(0)
  /** true: the index tracks the newest step as steps arrive */
  const follow = ref(true)
  const error = ref<string | null>(null)
  /** a ■ / ⏸ / ▶ pressed whose result the run's status has not shown yet (RunControls sets it) */
  /** the scenario asked for last (shown by name while it loads) */
  const wanted = ref<string | null>(null)
  const ctlPending = ref<'hold' | 'resume' | 'stop' | null>(null)

  // A fresh array per change, so readers recompute when `stepItem` appends in place.
  const steps = computed<UiStep[]>(() => doc.value?.run?.steps.slice() ?? [])
  const last = computed(() => Math.max(0, steps.value.length - 1))
  const conn = useConnection()
  // the health tooltip names the live version of the scenario viewed
  watch(() => doc.value?.scenario.id ?? null, (id) => conn.selectScenario(id), { immediate: true })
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
  /** the first load, failed: asked again on the next snapshot (the daemon may be back) */
  let retry: (() => Promise<void>) | null = null
  const toasts = useToasts()
  /** the toast saying a load failed, while it may be on screen */
  let failNotice = 0

  /** A load that failed is said, with a retry, until dismissed or a load succeeds (the author must
   * act on it: a short toast would leave a blank canvas that says nothing). The run shown, if any,
   * stays. */
  function failed(e: unknown, again: () => Promise<void>): void {
    const msg = e instanceof Error ? e.message : String(e)
    error.value = msg
    if (!doc.value) retry = again
    failNotice = toasts.show(t('runs.loadFailed', { e: msg }), { label: t('runs.retry'), undo: () => again(), busy: t('runs.retrying'), stay: true })
  }

  /** a load is out: a re-sync asked meanwhile waits for it (its read may predate the socket) */
  let loading = false
  /** another run (or scenario: `run` null, its newest) was asked for and is not read yet: what is
   * shown is still the one before it. Said from the press on, as a long run takes a second or more. */
  const switching = ref<{ scenario: string; run: string | null } | null>(null)
  let resyncAfter = false
  /** the versions the page's first snapshot told of while that load was out; null: something else asked too */
  let opening: LiveStates | null = null
  async function load(scenario: string, run?: string): Promise<void> {
    const seq = ++loadSeq
    wanted.value = scenario
    loading = true
    const on = doc.value
    switching.value = on && (on.scenario.id !== scenario || (on.run?.id ?? null) !== (run ?? null)) ? { scenario, run: run ?? null } : null
    try {
      const d = await api.uiRun(scenario, run)
      if (seq !== loadSeq) return
      loading = false
      switching.value = null
      doc.value = d
      rules = new Map()
      error.value = null
      retry = null
      toasts.clear(failNotice)
      follow.value = true
      index.value = Math.max(0, (d.run?.steps.length ?? 0) - 1)
    } catch (e) {
      if (seq === loadSeq) {
        loading = false
        switching.value = null
        failed(e, () => load(scenario, run))
      }
    }
    if (seq === loadSeq && resyncAfter) {
      const live = opening
      resyncAfter = false
      opening = null
      if (doc.value && !upToDate(live)) void reread(true)
    }
  }

  /** the re-read in flight, and the one more asked meanwhile (any number of asks: one read) */
  let rereading: Promise<void> | null = null
  let next: Promise<void> | null = null
  /** a re-read asked to bring the run itself up to date (see `resync`) */
  let wantRun = false
  /** counts `run` items, so a re-read knows one came while it was out */
  let runItems = 0
  /** Read the scenario and its versions again (a version went live): the run, the step and
   * following stay as they are. With `run`, the viewed run is brought up to date too (`resync`).
   * Never two reads at once: asked while one is in flight, it reads once more after it (the
   * change may have landed after that one began). An answer for another run, or after a load,
   * is dropped. */
  function reread(run = false): Promise<void> {
    wantRun ||= run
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
    const withRun = wantRun
    wantRun = false
    const at = loadSeq
    const items = runItems
    try {
      const n = await api.uiRun(d.scenario.id, d.run?.id)
      const now = doc.value
      if (at !== loadSeq || !now || now.scenario.id !== d.scenario.id) return
      const run = withRun ? caughtUp(now.run, n.run, items !== runItems) : now.run
      doc.value = { ...now, scenario: n.scenario, versions: n.versions, run }
      if (run !== now.run) keepPlace(now.run!, run!)
    } catch {
      /* offline or a refusal: what is shown stays; the next change reads again */
    }
  }

  /** The run as the daemon has it now, plus the steps the socket brought after the read began.
   * A `run` item that came meanwhile is newer than the read: its status stays. Another run is
   * not this one's update: the shown one stays. */
  function caughtUp(shown: UiRun['run'], read: UiRun['run'], moved: boolean): UiRun['run'] {
    if (!shown || !read || read.id !== shown.id) return shown
    const run = { ...read, steps: read.steps.slice(), frame_ranges: read.frame_ranges.map((r) => [...r] as typeof r) }
    const lastSeq = run.steps.at(-1)?.seq ?? -1
    shown.steps.forEach((s, i) => {
      if (s.seq <= lastSeq) return
      const n = run.steps.length
      run.steps.push(s)
      const state = shown.frame_ranges.find((r) => r[0] <= i && i <= r[1])?.[2] ?? null
      const tail = run.frame_ranges.at(-1)
      if (tail && tail[1] === n - 1 && tail[2] === state) tail[1] = n
      else run.frame_ranges.push([n, n, state])
    })
    if (moved) Object.assign(run, { status: shown.status, reason: shown.reason, reasons: shown.reasons ?? null })
    return run
  }

  /** after a re-read replaced the run: following stays on the tail, else on the same step */
  function keepPlace(was: NonNullable<UiRun['run']>, run: NonNullable<UiRun['run']>): void {
    const lastNow = Math.max(0, run.steps.length - 1)
    if (follow.value) {
      index.value = lastNow
      return
    }
    const seq = was.steps[index.value]?.seq
    const i = run.steps.findIndex((s) => s.seq === seq)
    index.value = i >= 0 ? i : Math.min(index.value, lastNow)
  }

  /** The socket came back, or dropped items (`gap`): what the viewed run did meanwhile (its
   * end, its steps) is read again. The first snapshot too: the load and the socket start
   * together, and steps taken between the load's read and the socket listening would otherwise
   * never be shown (one more read at start-up, unless it can have missed nothing: `upToDate`;
   * `first` is what that snapshot says of the versions). With no run shown because the first
   * load failed, that load is tried again. */
  function resync(first: LiveStates | null = null): void {
    if (loading) {
      opening = resyncAfter ? null : first
      resyncAfter = true
      return
    }
    if (!doc.value) {
      const again = retry
      retry = null
      if (again) void again()
      return
    }
    if (!upToDate(first)) void reread(true)
  }
  /** Nothing can have happened between the load's read and the page's first snapshot: the run had
   * stopped, so it takes no more steps, and the scenario's versions are still as read. A long run's
   * document is tens of MB, and reading it twice made every opening of the panel slower. */
  function upToDate(first: LiveStates | null): boolean {
    const d = doc.value
    const v = d && first?.[d.scenario.id]
    if (!d || !v || d.run?.status !== 'stopped') return false
    return v.live === d.versions.live && v.going_live === d.versions.going_live && v.pinned === d.versions.pinned
  }
  let snapshots = 0
  conn.on('snapshot', (item) => resync(snapshots++ ? null : ((item.live as LiveStates | undefined) ?? null)))
  conn.on('gap', () => resync())

  /** The run named by `?scenario=&run=`, else the first scenario's latest run. */
  async function start(search: string = typeof location === 'undefined' ? '' : location.search): Promise<void> {
    // a reload after a rebuild: what was on screen
    const back = savedView()
    if (back) return load(back.scenario, back.run)
    const q = new URLSearchParams(search)
    const scenario = q.get('scenario')
    if (scenario) return load(scenario, q.get('run') ?? 'latest')
    try {
      const all = await api.status()
      // the scenario picked last, while the daemon still has it; else its first
      const kept = safeGet(SCN_KEY)
      const first = all.find((x) => x.id === kept) ?? all[0]
      if (first) await load(first.id, 'latest')
    } catch (e) {
      failed(e, () => start(search))
    }
  }

  /** view another scenario (its newest run); remembered for the next visit, and in the address */
  function pickScenario(id: string): void {
    safeSet(SCN_KEY, id)
    if (typeof location !== 'undefined' && typeof history !== 'undefined') {
      const u = new URL(location.href)
      if (u.searchParams.has('scenario') || u.searchParams.has('run')) {
        u.searchParams.set('scenario', id)
        u.searchParams.delete('run')
        history.replaceState(history.state, '', u)
      }
    }
    void load(id, 'latest')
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
      acts: Array.isArray(item.acts) ? (item.acts as UiAct[]) : null,
      would: Array.isArray(item.would) ? (item.would as UiAct[]) : null,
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
    const ended = HOSTED.includes(d.run.status ?? '') && !HOSTED.includes(status ?? '')
    runItems++
    const reasons = isReasons(item.reasons) ? item.reasons : null
    doc.value = { ...d, run: { ...d.run, status, reason, reasons } }
    // the end-of-run sweep deletes frames the live steps marked kept: their ranges are read again,
    // once the run is all on disk (`writtenItem` when it is not yet)
    if (ended && item.written !== false) void reread(true)
  }
  /** A run that had ended is now all on disk, its frames swept. */
  function writtenItem(item: WsItem): void {
    if (doc.value?.run && item.run === doc.value.run.id) void reread(true)
  }

  /** frames of the viewed run already checked after failing to load (each is asked once) */
  const checked = new Set<string>()
  /** A frame of the viewed run would not load: the daemon may have thinned it (its rolling window
   * of live frames). The run is read again, so its step says cleared rather than failed. */
  function frameGone(ref: string): void {
    const id = doc.value?.run?.id
    if (!id || !ref.startsWith(`run/${id}/`) || checked.has(ref)) return
    checked.add(ref)
    void reread(true)
  }

  return { doc, switching, index, follow, error, ctlPending, wanted, pickScenario, steps, last, past, hostedRun, elsewhere, load, reread, start, select, step, home, end, goLive, rulesAt, stepItem, runItem, writtenItem, frameGone }
})
