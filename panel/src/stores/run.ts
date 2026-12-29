// The run being looked at: its document, the step the panel stands on, and whether that step
// follows the live tail.
import { defineStore } from 'pinia'
import { computed, ref, shallowRef, triggerRef, watch } from 'vue'
import { api } from '../api/client'
import type { UiAct, UiIncident, LiveState, Overview, RunStatus, StepsAnswer, StepStatus, UiRule, UiRun, UiRunInfo, UiStep } from '../api/contract'
import { waits } from '../domain/edges'
import { bucketMs, count, FINE_RUN, fineBars, indexOfSeq, indexOfTime, isLong, MAX_STEPS, overdue, push, RANGES, spanAt, tailOf, tally, trimmed, type Span, type Tail } from '../domain/stretch'
import { t } from '../i18n'
import { isReasons, useConnection, type WsItem } from './connection'
import { savedView } from './reload'
import { useToasts } from './toasts'

/** the run statuses of a run its daemon still hosts */
export const HOSTED: readonly string[] = ['running', 'held', 'paused', 'yielded']

type LiveStates = Record<string, LiveState>

const SCN_KEY = 'plm.scenario'
const RANGE_KEY = 'plm.range'
/** later than any step */
const FAR = 999_999_999_999_999
/** the newest part of a run is read at least this long: a run of minutes comes whole */
const LEAST_MS = 15 * 60_000
/** the timeline folds to a thread before another stretch opens on it (ms; Timeline.vue's `.fold`) */
const FOLD_MS = 120
const calm = () => typeof matchMedia === 'function' && !!matchMedia('(prefers-reduced-motion: reduce)')?.matches
/** while a long run goes on, its overview is read again this often */
const OVERVIEW_MS = 10_000
/** the warnings and errors of a run listed at most: the newest */
const MAX_ODD = 5000
const ODD_PAGE = 1000
/** step records kept (the least recently used goes first) */
const MAX_RULES = 300
function safeGet(k: string): string | null {
  try { return localStorage.getItem(k) } catch { return null }
}
function safeSet(k: string, v: string): void {
  try { localStorage.setItem(k, v) } catch { /* private mode: not remembered */ }
}
export const useRun = defineStore('run', () => {
  // Shallow: a run can hold thousands of steps, and nothing edits them in place except
  // `stepItems`, which triggers the ref itself.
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

  // A fresh array per change, so readers recompute when `stepItems` appends in place.
  const steps = computed<UiStep[]>(() => doc.value?.run?.steps.slice() ?? [])
  /** the size of the frames shown: the run's own (a launch may open another than the scenario's) */
  const viewport = computed(() => doc.value?.run?.viewport ?? doc.value?.scenario.viewport)
  const last = computed(() => Math.max(0, steps.value.length - 1))
  /** The time stood on while the run stood still (held, paused, handed over), else null: `index` is
   * then the step it waited from, but nothing of that step was going on any more. */
  const stood = shallowRef<{ seq: number; at: number } | null>(null)
  const still = computed(() => {
    const s = steps.value[index.value]
    return s && !follow.value && stood.value?.seq === s.seq && waits(s) && stood.value.at - s.at > 1000 ? stood.value.at : null
  })
  const standAt = (at?: number) => {
    const s = doc.value?.run?.steps[index.value]
    stood.value = s && at !== undefined ? { seq: s.seq, at } : null
  }

  // -- the stretch held: a long run is read in stretches, and only one is here --------------------
  const kept = Number(safeGet(RANGE_KEY))
  /** minutes the log and the timeline show; kept for the next visit */
  const range = ref(RANGES.includes(kept) ? kept : 15)
  /** the length drawn by hand on the overview (ms), for this run only; null: `range` */
  const custom = ref<number | null>(null)
  const presetMs = computed(() => range.value * 60_000)
  const rangeMs = computed(() => custom.value ?? presetMs.value)
  /** the run is much longer than that: it has an overview, and ends off the stretch */
  const long = computed(() => !!doc.value?.run && isLong(doc.value.run, presetMs.value))
  const part = (run: UiRunInfo) => custom.value !== null || isLong(run, presetMs.value)
  /** only a part of the run is shown: it is a long one, or a part was drawn on the overview */
  const full = computed(() => !!doc.value?.run && part(doc.value.run))
  /** the stretch held is an older one: new steps are counted, and do not move it */
  const back = ref(false)
  /** where a jump goes, from the press until it is read */
  const aim = shallowRef<Span | null>(null)
  /** the time of day it goes to, when that is known */
  const aimAt = ref<number | null>(null)
  const bounds = computed<Span>(() => ({ from: doc.value?.run?.wall_start ?? 0, to: doc.value?.run?.wall_end ?? 0 }))
  /** where the older stretch on screen was asked for */
  const place = shallowRef<Span | null>(null)
  const shown = computed<Span>(() => (back.value && place.value ? place.value : spanAt(bounds.value.to, bounds.value, rangeMs.value)))
  /** The time the steps held are drawn over: as `shown`, but for steps a little older that have not
   * gone yet, and for a range with more steps than can be held. */
  const window = computed<Span>(() => {
    const s = steps.value
    const first = s[s[1] && waits(s[1]) ? 2 : 1]?.at ?? shown.value.from
    const { from, to } = shown.value
    return { from: s.length >= MAX_STEPS || (!back.value && first < from) ? Math.min(first, to) : from, to }
  })
  /** The time shown, always the range long: where the run stood still for a while, its steps begin
   * later or end earlier than that. */
  const span = computed<Span>(() => {
    if (!full.value) return bounds.value
    return aim.value ?? shown.value
  })
  /** on the run's first step (of the whole run, not of the stretch held) */
  const first = computed(() => index.value === 0 && (!full.value || span.value.from <= bounds.value.from))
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
  const past = computed(() => elsewhere.value || back.value || (!follow.value && steps.value.length > 0 && index.value < last.value))

  /** following the run that is going, at its newest step: with nothing selected the picture is what it
   * sees now, no step's (InspectorRun) */
  const live = computed(() => {
    const r = doc.value?.run
    const now = follow.value && !past.value && steps.value.length > 0 && index.value >= last.value
    return r && now && r.status === 'running' && hostedRun.value === r.id ? r.id : null
  })

  // Rules of uneventful steps, fetched on demand; keyed by run and seq, one request each.
  let rules = new Map<string, Promise<UiRule[] | null>>()
  /** where the run stands at its newest step, held or not */
  let tail: Tail | null = null
  function tailNow(run: UiRunInfo): Tail {
    return tail?.of === run.moves ? tail : (tail = tailOf(run))
  }
  let loadSeq = 0
  /** The daemon has no scenario at all, as far as this page knows: said by the start, or by a list
   * the last one left. The first one to appear then is viewed. */
  const empty = ref(false)
  const none = computed(() => empty.value && !doc.value)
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
    empty.value = false
    loading = true
    const on = doc.value
    const other = on?.run?.id !== run
    switching.value = on && (on.scenario.id !== scenario || (on.run?.id ?? null) !== (run ?? null)) ? { scenario, run: run ?? null } : null
    try {
      const d = await api.uiRun(scenario, run, Math.max(LEAST_MS, other ? presetMs.value : rangeMs.value))
      if (seq !== loadSeq) return
      if (other) custom.value = null
      loading = false
      switching.value = null
      next = null
      aim.value = null
      back.value = false
      odd.value = []
      if (d.run?.id !== on?.run?.id) overview.value = null
      countFine(d.run)
      if (d.run) d.run = fitted(d.run)
      doc.value = d
      tail = d.run && tailOf(d.run)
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

  /** The newest part of it, as long as shown: the daemon sends all of a run that is hardly longer. */
  function fitted(run: UiRunInfo): UiRunInfo {
    const k = part(run) ? overdue(run, rangeMs.value) : 0
    return k > 0 ? trimmed(run, k) : run
  }

  /** the re-read in flight, and the one more asked meanwhile (any number of asks: one read) */
  let rereading: Promise<void> | null = null
  let again: Promise<void> | null = null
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
    again ??= rereading.then(() => {
      again = null
      return reread()
    })
    return again
  }
  /** Another version is live, and that is what the author wants to see: its newest run, or its graph
   * when it has not run. The run on screen, if over, is picked again from the list. One still going
   * stays, and takes the new version at its next safe point. */
  function versionMoved(): Promise<void> {
    const d = doc.value
    const over = !d?.run || d.run.status === 'stopped' || d.run.status === 'error'
    return d && over ? load(d.scenario.id) : reread()
  }
  async function readAgain(): Promise<void> {
    const d = doc.value
    if (!d) return
    const withRun = wantRun
    wantRun = false
    const at = loadSeq
    const items = runItems
    try {
      const n = await api.uiRun(d.scenario.id, d.run?.id, Math.max(LEAST_MS, rangeMs.value))
      // looking back: the stretch held is read again, not swapped for the newest
      const held = withRun && d.run && n.run?.id === d.run.id ? await stretchAgain(n.run) : null
      const now = doc.value
      if (at !== loadSeq || !now || now.scenario.id !== d.scenario.id) return
      let run = now.run
      if (withRun && held && n.run && now.run) {
        // (it moved on to another stretch meanwhile: that one was read after)
        const on = now.run.stretch.from === d.run!.stretch.from ? held : now.run
        const part = { steps: on.steps, frame_ranges: on.frame_ranges, stretch: on.stretch ?? now.run.stretch, before: on.before ?? now.run.before }
        run = said({ ...n.run, ...part }, now.run, items !== runItems)
        tail = tailOf(n.run)
        if (!back.value) place.value = span.value
        back.value = (run.stretch.to ?? 0) < (run.wall_end ?? 0)
      } else if (withRun) run = caughtUp(now.run, n.run, items !== runItems)
      if (run && run !== now.run && !held) {
        countFine(run)
        if (follow.value && !back.value) run = fitted(run)
      }
      doc.value = { ...now, scenario: n.scenario, versions: n.versions, run }
      if (run !== now.run) {
        keepPlace(now.run!, run!)
        void readOverview()
      }
    } catch {
      /* offline or a refusal: what is shown stays; the next change reads again */
    }
  }

  /** What the stretch held says now, when the newest one (`read`'s) does not have the step looked at. */
  async function stretchAgain(read: UiRunInfo): Promise<StepsAnswer | null> {
    const run = doc.value?.run
    const s = run?.steps[index.value]
    if (!run || !s || run.stretch.from === null || run.stretch.to === null) return null
    if (!back.value && (follow.value || read.steps.some((x) => x.seq === s.seq))) return null
    const a = await api.uiSteps(read.scenario, read.id, { from: run.stretch.from, to: run.stretch.to })
    return a.stretch && a.steps.length ? a : null
  }

  /** A `run` item that came while the run was read (`moved`) is newer than the read: its status stays. */
  function said(run: UiRunInfo, shown: UiRunInfo, moved: boolean): UiRunInfo {
    if (moved) Object.assign(run, { status: shown.status, reason: shown.reason, reasons: shown.reasons ?? null })
    return run
  }

  /** The run as the daemon has it now, plus the steps the socket brought after the read began.
   * A `run` item that came meanwhile is newer than the read: its status stays. Another run is
   * not this one's update: the shown one stays. */
  function caughtUp(shown: UiRun['run'], read: UiRun['run'], moved: boolean): UiRun['run'] {
    if (!shown || !read || read.id !== shown.id) return shown
    const run = { ...read, steps: read.steps.slice(), frame_ranges: read.frame_ranges.map((r) => [...r] as typeof r) }
    const lastSeq = run.steps.at(-1)?.seq ?? -1
    tail = tailOf(run)
    for (const s of shown.steps) {
      if (s.seq <= lastSeq) continue
      count(run, tail, s)
      push(run, s)
    }
    back.value = false
    return said(run, shown, moved)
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
  /** A new list of scenarios. With none on screen, the first one to appear is viewed. One no longer
   * in it while viewed (or loading): its folder was moved out, or another panel deleted it; the
   * first one left is viewed, or none, as on a first start. True when what is viewed changed. */
  function listed(item: WsItem): boolean {
    const all = item.status as { id: string }[] | undefined
    if (!Array.isArray(all)) return false
    const first = all.find((e) => e.id === safeGet(SCN_KEY)) ?? all[0]
    if (empty.value) {
      if (first) pickScenario(first.id)
      return !!first
    }
    const on = wanted.value ?? doc.value?.scenario.id
    if (!on || all.some((e) => e.id === on)) return false
    if (first) {
      pickScenario(first.id)
      return true
    }
    ++loadSeq
    loading = false
    resyncAfter = false
    retry = null
    switching.value = null
    wanted.value = null
    error.value = null
    toasts.clear(failNotice)
    doc.value = null
    index.value = 0
    follow.value = true
    empty.value = true
    return true
  }
  let snapshots = 0
  conn.on('snapshot', (item) => {
    const first = snapshots++ === 0
    if (!listed(item)) resync(first ? ((item.live as LiveStates | undefined) ?? null) : null)
  })
  conn.on('scenarios', (item) => void listed(item))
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
      else empty.value = !wanted.value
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

  // -- jumps: another stretch, read when it is asked for ------------------------------------------
  interface Ask {
    /** where the stretch is, as far as is known before it is read */
    span: Span
    /** the step to stand on (and, `round`, to read the stretch around), and how many from it */
    seq?: number
    round?: boolean
    by?: number
    /** the time to stand on */
    at?: number
    /** the newest stretch, followed */
    live?: boolean
    /** only a little further: shown as soon as it is read */
    near?: boolean
  }
  let next: Ask | null = null
  /** a step of the stretch on screen was picked meanwhile: the one being read is not wanted */
  let dropped = false
  let jumping: Promise<void> | null = null
  /** steps that came while a stretch was read */
  let arrived: UiStep[] = []
  /** Go to another stretch. One is read at a time: asked again meanwhile (a drag), only the last
   * ask is read after it. The stretch on screen stays until the other is here. */
  function jump(ask: Ask): Promise<void> {
    next = ask
    dropped = false
    aim.value = ask.span
    aimAt.value = ask.live ? ask.span.to : (ask.at ?? null)
    follow.value = !!ask.live
    return (jumping ??= readStretches().finally(() => {
      jumping = null
      aim.value = null
    }))
  }
  async function readStretches(): Promise<void> {
    while (next) {
      const ask = next
      next = null
      const d = doc.value
      if (!d?.run) return
      const at = loadSeq
      arrived = []
      try {
        const of = ask.round && ask.seq !== undefined ? { seq: ask.seq, range_ms: rangeMs.value } : { from: ask.span.from, to: ask.live ? FAR : ask.span.to }
        const folded = ask.near || calm() ? null : new Promise((r) => setTimeout(r, FOLD_MS))
        const a = await api.uiSteps(d.scenario.id, d.run.id, of)
        await folded
        if (at !== loadSeq) return
        toasts.clear(failNotice)
        if (!dropped && a.stretch && a.steps.length) show(a, ask)
      } catch (e) {
        if (at !== loadSeq) return
        if (!next && !dropped) failed(e, () => jump(ask))
      }
    }
  }
  function show(a: StepsAnswer, ask: Ask): void {
    const d = doc.value!
    const run: UiRunInfo = { ...d.run!, steps: a.steps, frame_ranges: a.frame_ranges, stretch: a.stretch!, before: a.before!,
      limit_cut: a.limit_cut ?? d.run!.limit_cut }
    const t = tailNow(d.run!)
    // it ran to the newest step: those that came since it was read go after it
    if (a.stretch!.to! >= a.wall_end) for (const s of arrived) if (s.seq > run.steps.at(-1)!.seq) push(run, s)
    back.value = run.steps.at(-1)!.seq < (t.seq ?? 0)
    const n = run.steps.length - 1
    const i = ask.live ? n : ask.seq !== undefined ? indexOfSeq(run.steps, ask.seq) + (ask.by ?? 0) : indexOfTime(run.steps, ask.at ?? 0)
    index.value = Math.min(n, Math.max(0, i))
    error.value = null
    doc.value = { ...d, run }
    if (ask.at !== undefined || ask.round || ask.by) standAt(ask.at)
    place.value = ask.round ? round(run.steps[index.value].at) : ask.span
  }
  /** the same part of the run, but for what cannot be seen */
  const alike = (a: Span, b: Span) => Math.max(Math.abs(a.from - b.from), Math.abs(a.to - b.to)) < Math.min(1000, (a.to - a.from) / 50)
  const round = (at: number) => (full.value ? spanAt(at, bounds.value, rangeMs.value) : bounds.value)
  /** to a time, with the stretch round it */
  function goTime(at: number): Promise<void> {
    const to = round(at)
    const now = span.value
    if (!full.value || (!aim.value && alike(to, now))) {
      select(indexOfTime(steps.value, at), at)
      return Promise.resolve()
    }
    return jump({ span: to, at })
  }
  /** To the time between two places, as long as that is (`at`: the time to stand on). Up to the
   * run's end it is live. */
  function goSpan(to: Span, at: number): Promise<void> {
    const len = to.to - to.from
    const near = (s: Span) => alike(to, s)
    if (!long.value && near(bounds.value)) return goWhole(at)
    const same = !aim.value && near(span.value)
    custom.value = long.value && Math.abs(len - presetMs.value) < 1000 ? null : len
    if (to.to >= bounds.value.to - Math.min(1000, len / 50)) {
      if (same && !back.value) return Promise.resolve(end())
      return jump({ span: to, live: true })
    }
    if (same) return Promise.resolve(select(indexOfTime(steps.value, at), at))
    return jump({ span: to, at })
  }
  /** All of a run that is not long, again: every step is read, so it stands where it stood. */
  function goWhole(at: number): Promise<void> {
    if (custom.value === null) return goTime(at)
    const live = follow.value
    custom.value = null
    return jump(live ? { span: bounds.value, live } : { span: bounds.value, at })
  }
  /** round a time, as long as picked in the log; a run that is not long, all of it */
  const goUsual = (at: number) => (long.value ? goSpan(spanAt(at, bounds.value, presetMs.value), at) : goWhole(at))
  /** The step is in the time shown. One from before it may be held too: the one the run stood still
   * from, up to there, or whose frame the first one shows. */
  const inBox = (i: number) => !full.value || steps.value[i]!.at >= window.value.from
  /** to a step, also one that is not held (`at`: its time, when known). */
  function goSeq(seq: number, at?: number): Promise<void> {
    const i = steps.value.findIndex((s) => s.seq === seq)
    if (i >= 0 && inBox(i)) select(i)
    if ((i >= 0 && inBox(i)) || !full.value) return Promise.resolve()
    const when = at ?? steps.value[i]?.at
    return jump({ span: when === undefined ? span.value : round(when), seq, round: true })
  }
  /** The stretch half a length earlier or later; the step on screen stays if it is still there.
   * False: there is no more that way. */
  function shift(dir: 1 | -1, by?: number): Promise<void> | false {
    if (!full.value) return false
    const b = bounds.value
    const s = span.value
    const half = rangeMs.value / 2
    const move = dir < 0 ? Math.max(b.from - s.from, -half) : Math.min(b.to - s.to, half)
    if (dir < 0 ? move >= 0 : move <= 0) return false
    const at = steps.value[index.value]
    return jump({ span: { from: s.from + move, to: s.to + move }, seq: at?.seq ?? 0, by, near: true })
  }
  function setRange(min: number): void {
    if (min === range.value && custom.value === null) return
    const was = full.value
    custom.value = null
    range.value = min
    safeSet(RANGE_KEY, String(min))
    if (!doc.value?.run || (!was && !full.value)) return
    if (follow.value) void jump({ span: round(bounds.value.to), live: true })
    else void jump({ span: round(steps.value[index.value]?.at ?? span.value.to), seq: steps.value[index.value]?.seq ?? 0 })
  }

  // -- the whole run at a glance ------------------------------------------------------------------
  const overview = shallowRef<Overview | null>(null)
  /** the daemon counts by the minute at the shortest: asked for less, it still sends those */
  const barWanted = computed(() => Math.max(60_000, bucketMs(bounds.value.to - bounds.value.from)))
  /** how long one of its bars is (of the one shown, until another is read) */
  const bar = ref(barWanted.value)
  /** the run's first minutes by the second, from its steps; null: not all of them were here */
  let seconds: Map<number, Overview['buckets'][number]> | null = null
  function countFine(run: UiRunInfo | null): void {
    const short = run && run.stretch.whole && (run.wall_end ?? 0) - (run.wall_start ?? 0) <= FINE_RUN
    seconds = short ? new Map() : null
    if (seconds) for (const s of run!.steps) tally(seconds, s)
  }
  /** the overview's bars: a run of minutes has them by the second, at once with each step */
  const bars = computed<{ ms: number; buckets: Overview['buckets'] }>(() => {
    const ms = bounds.value.to - bounds.value.from
    return doc.value && seconds && ms <= FINE_RUN ? fineBars(seconds, ms) : { ms: bar.value, buckets: overview.value?.buckets ?? [] }
  })
  let overviewAt = 0
  let overviewOut = false
  async function readOverview(): Promise<void> {
    const d = doc.value
    if (!d?.run?.steps_total || overviewOut) return
    overviewOut = true
    overviewAt = Date.now()
    const ms = barWanted.value
    try {
      // this computer's midnight, so a bar of a day is a day here
      const midnight = new Date(bounds.value.from).setHours(0, 0, 0, 0)
      const o = await api.uiOverview(d.scenario.id, d.run.id, ms, midnight)
      if (doc.value?.run?.id !== d.run.id) return
      const was = overview.value?.events.length
      overview.value = o
      bar.value = ms
      if (was !== o.events.length) void readOdd()
    } catch {
      /* the one shown stays; the next step asks again */
    } finally {
      overviewOut = false
    }
    if (doc.value?.run?.id !== d.run.id || ms !== barWanted.value) void readOverview()
  }
  watch(() => (doc.value?.run?.steps_total ? `${doc.value.run.id} ${barWanted.value}` : null), (of) => of && void readOverview(), { immediate: true })

  /** the steps of the whole run with a warning or an error, oldest first: read while the log's
   * filter wants them */
  const odd = shallowRef<UiStep[]>([])
  let wantOdd = false
  let oddSeq = 0
  function seekOdd(on: boolean): void {
    if (on === wantOdd) return
    wantOdd = on
    if (on) void readOdd()
  }
  async function readOdd(): Promise<void> {
    const d = doc.value
    const seq = ++oddSeq
    if (!wantOdd || !d?.run || !full.value) return
    const out: UiStep[][] = []
    try {
      for (let before: number | null = null, n = 0; n < MAX_ODD; n += ODD_PAGE) {
        const a = await api.uiOdd(d.scenario.id, d.run.id, ODD_PAGE, before)
        if (seq !== oddSeq || doc.value?.run?.id !== d.run.id) return
        out.unshift(a.steps)
        if ((before = a.next) === null) break
      }
      odd.value = out.flat()
    } catch {
      /* what is held is searched; the next change of the overview asks again */
    }
  }
  watch(() => (full.value ? doc.value?.run?.id : null), () => void readOdd())

  const clamp = (i: number) => Math.min(last.value, Math.max(0, Math.round(i)))

  /** `at`: the time of day pressed, for one the run stood still at */
  function select(i: number, at?: number): void {
    if (aim.value) {
      next = null
      dropped = true
      aim.value = null
    }
    index.value = clamp(i)
    follow.value = false
    standAt(at)
  }
  function step(delta: number): void {
    // (back from where it stood still is the step it stopped at)
    const to = index.value + delta + (still.value !== null && delta < 0 ? 1 : 0)
    // off the stretch held: the one beside it, the step counted from where it stands
    if ((to < 0 || (to > last.value && back.value)) && full.value) {
      if (aim.value) return
      if (shift(to < 0 ? -1 : 1, delta)) return
    }
    const held = steps.value[to]
    if (held && !inBox(to)) return void (aim.value || goSeq(held.seq))
    select(to)
  }
  function home(): void {
    if (full.value && (aim.value || span.value.from > bounds.value.from)) void jump({ span: round(bounds.value.from), at: bounds.value.from })
    else select(0)
  }
  function end(): void {
    if (back.value || aim.value) return void jump({ span: round(bounds.value.to), live: true })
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
    if (p) {
      rules.delete(key)
      rules.set(key, p)
    } else {
      if (rules.size >= MAX_RULES) rules.delete(rules.keys().next().value!)
      const cache = rules
      p = api.step(run.id, s.seq).catch(() => {
        cache.delete(key) // not cached: the next ask tries again
        return null
      })
      cache.set(key, p)
    }
    return p
  }

  /** A `step` item as a step. The item carries the time and frame ref of the step's run-log line
   * (an older daemon sent neither: the step then lands 1 ms after the last one). It has no rules or
   * memory, so `rules` is null (`rulesAt` fetches them) and the memory repeats the last step's. */
  function stepOf(item: WsItem, run: UiRunInfo, t: Tail): UiStep {
    const t_ms = typeof item.t_ms === 'number' ? item.t_ms : t.t_ms + (t.seq === null ? 0 : 1)
    return {
      seq: item.seq as number,
      t_ms,
      at: t.seq === null ? Date.now() : t.at + (t_ms - t.t_ms),
      state: typeof item.state === 'string' ? item.state : null,
      fired: Array.isArray(item.fired) ? (item.fired as string[]) : [],
      refused: Array.isArray(item.refused) ? (item.refused as [string, string][]) : [],
      status: (item.status as StepStatus) ?? 'running',
      pause: (item.pause as UiStep['pause']) ?? null,
      frame: typeof item.frame === 'string' ? item.frame : null,
      acts: Array.isArray(item.acts) ? (item.acts as UiAct[]) : null,
      would: Array.isArray(item.would) ? (item.would as UiAct[]) : null,
      swapped: Boolean(item.swapped),
      version: null,
      rules: null,
      memory: { ...(run.steps.at(-1)?.memory ?? {}) },
      reads: null,
      identify: null,
      lookalikes: null,
    }
  }
  /** The run's incidents come with a read of it, not with its steps. The daemon has written one by
   * the time its pausing step comes, and its recovery by the first step the run goes on with: each
   * of those steps reads the run again. Each open incident asks once whether it recovered. */
  const RAN: readonly StepStatus[] = ['running', 'expecting']
  const recoveryAsked = new Set<string>()
  const unasked = (inc: UiIncident) => !inc.recovered && !recoveryAsked.has(inc.id)
  /** Steps from the socket, shown together. Followed, the newest go on the end of the stretch and
   * the oldest leave it; looking back at a long run, the stretch stays as it is. */
  function stepItems(items: readonly WsItem[]): void {
    const d = doc.value
    const run = d?.run
    if (!d || !run) return
    let took = false
    let incidentsMoved = false
    const was = span.value
    for (const item of items) {
      if (item.run !== run.id || typeof item.seq !== 'number') continue
      const t = tailNow(run)
      if (t.seq !== null && item.seq <= t.seq && !item.swapped) continue
      const s = stepOf(item, run, t)
      count(run, t, s)
      if (seconds) tally(seconds, s)
      // its mark, once the daemon has written it
      if (s.pause || s.refused.length) setTimeout(() => void readOverview(), 1000)
      if (s.pause || (RAN.includes(s.status) && run.incidents.some(unasked))) incidentsMoved = true
      took = true
      if (jumping) arrived.push(s)
      if (!back.value && !follow.value && part(run)) {
        back.value = true
        place.value = was
      }
      if (!back.value) push(run, s)
    }
    if (!took) return
    if (run.wall_end! - run.wall_start! > FINE_RUN) seconds = null
    const k = follow.value && !back.value && part(run) ? overdue(run, rangeMs.value) : 0
    if (k > 0) doc.value = { ...d, run: trimmed(run, k) }
    else triggerRef(doc)
    if (follow.value && !back.value) index.value = doc.value!.run!.steps.length - 1
    if (Date.now() - overviewAt > OVERVIEW_MS) void readOverview()
    if (incidentsMoved) {
      for (const inc of run.incidents) if (!inc.recovered) recoveryAsked.add(inc.id)
      void reread(true)
    }
  }
  const stepItem = (item: WsItem) => stepItems([item])

  /** Steps drawn once a frame, however many came: a catch-up never holds the panel. A page nobody
   * sees draws none, and reads where the run is when it is seen again. */
  let queued: WsItem[] = []
  let drawing = 0
  let missed = false
  function flushSteps(): void {
    cancelAnimationFrame(drawing)
    drawing = 0
    const items = queued
    queued = []
    if (items.length) stepItems(items)
  }
  function queueStep(item: WsItem): void {
    if (document.hidden) {
      flushSteps()
      missed ||= item.run === doc.value?.run?.id
      return
    }
    queued.push(item)
    drawing ||= requestAnimationFrame(flushSteps)
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.hidden || !missed) return
      missed = false
      void reread(true)
    })
  }

  /** A `run` item from the socket: the run's status and reason moved (held, stopped, ...). The run
   * object is replaced, not edited, so what reads its status sees the change; steps are shared. */
  function runItem(item: WsItem): void {
    flushSteps()
    const d = doc.value
    if (!d?.run || item.run !== d.run.id) return
    const status = item.status as RunStatus
    const reason = typeof item.reason === 'string' && item.reason ? item.reason : null
    const ended = HOSTED.includes(d.run.status ?? '') && !HOSTED.includes(status ?? '')
    runItems++
    const reasons = isReasons(item.reasons) ? item.reasons : null
    doc.value = { ...d, run: { ...d.run, status, reason, reasons } }
    void readOverview()
    // the end-of-run sweep deletes frames the live steps marked kept: their ranges are read again,
    // once the run is all on disk (`writtenItem` when it is not yet)
    if (ended && item.written !== false) void reread(true)
  }
  /** The run was held or stopped: what it saw last, kept with its newest step of that number. */
  function heldItem(item: WsItem): void {
    flushSteps()
    const d = doc.value
    if (!d?.run || item.run !== d.run.id || typeof item.frame !== 'string') return
    let i = d.run.steps.length - 1
    while (i >= 0 && d.run.steps[i].seq !== item.seq) i--
    if (i < 0) return
    const steps = d.run.steps.slice()
    steps[i] = { ...steps[i], held: item.frame }
    doc.value = { ...d, run: { ...d.run, steps } }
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

  return {
    none, doc, viewport, switching, index, follow, error, ctlPending, wanted, pickScenario, steps, last, past, live, hostedRun, elsewhere, load, reread, versionMoved, start, select, step, home, end, goLive, rulesAt, stepItem, stepItems, queueStep, runItem, heldItem, writtenItem, frameGone,
    range, rangeMs, full, back, bounds, span, window, aim, aimAt, still, first, overview, bar, bars, odd, seekOdd, goTime, goSpan, goUsual, goSeq, shift, setRange,
    /** a stretch is being read */
    reading: computed(() => aim.value !== null),
  }
})
