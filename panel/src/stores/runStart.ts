// Starting a run from the title bar's ▶: the debug Chrome's tabs, the one picked, the mode, and the
// one request that starts the run. Nothing starts by accident or twice: a start is sent only with
// a tab and a mode chosen and the daemon connected, never while another is in flight, and never
// again on its own. Just before sending, the tabs are listed again, so a tab closed meanwhile is
// said in the popover rather than started on. A drop while the request is out is said too: the
// request is not repeated, and the reconnect's snapshot shows whether the run began.
//
// 開始中 lasts until the daemon says the run is attached to its tab and running (its first `run`
// item, sent before any step): Esc until then stops the run, and the toast says how far it got.
// Every toast says what is known: a stop that was not confirmed is not called a stop.
//
// The run the panel started is remembered in localStorage (`plm.runStart.launch`: run, mode, tab,
// version, waiting drafts) only for the log's first line: the run document does not carry them.
//
// The tab and an observe or safe mode are remembered for next time; live never is, and is cleared
// whenever the popover closes.
//
// The debug Chrome's port can be changed here, on this machine only: where no tab is found (and
// from 改 beside the tabs) the field asks the daemon to look at another port. The daemon tries it
// first and keeps it, for the next run and the next start, only when a debug Chrome answers.
//
// Where no tab is found the one button opens the Chrome the scenario declares (its page and window
// size, from the version a run would use) on the port in the field. That launch is the daemon's
// work and is not tied to the box: Esc or a click outside closes the box and the launch goes on,
// and reopening shows it. A launch never starts a run and sends no input. It chooses the tab it
// opened. The scenario's page and size are the default: the author can have this computer open others
// (savePlan), which the daemon keeps in the workspace. When there is no page that tab is blank, and the list reads itself again
// (about every second, by the box that is open) until the page is there.
import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { api, ApiError } from '../api/client'
import type { LaunchChoice, LaunchPlan, RunMode, Target } from '../api/contract'
import * as prefs from '../domain/prefs'
import { isBlankUrl, isLastTarget, isRemembered, parsePage, parsePort, parseWindow, preselect, runLabel, saveLaunch, type LastTarget, type Remembered } from '../domain/runStart'
import { t } from '../i18n'
import { useConnection, type WsItem } from './connection'
import { HOSTED, useRun } from './run'
import { useRunSettings } from './runSettings'
import { useToasts } from './toasts'
import { useVersions } from './versions'

const MODE_KEY = 'runStart.mode'
const TARGET_KEY = 'runStart.target'
/** after "started elsewhere" is read in the popover, it closes and follows that run */
export const FOLLOW_MS = 1600
/** a key within this long of opening is the key that opened the popover */
export const OPEN_GUARD_MS = 400
/** a press this soon after 啟動 Chrome turned into 開始 was meant for 啟動 Chrome: it does not start */
export const READY_GUARD_MS = 600
/** a cancelled run's stop was answered: how long its end item is awaited before the toast says
 * what is known without it */
export const STOP_END_MS = 3000

export type Phase = 'idle' | 'starting' | 'error'
export interface StartError {
  key: string
  args: Record<string, string | number>
}
/** what is said under the port field */
export type PortMsg = StartError
/** the two things a launch opens that can be changed on this computer */
export type PlanPart = 'page' | 'window'
export type PlanMsg = StartError & { part: PlanPart }

export const useRunStart = defineStore('runStart', () => {
  const conn = useConnection()
  const run = useRun()
  const toasts = useToasts()
  const versions = useVersions()
  const settings = useRunSettings()

  const isOpen = ref(false)
  /** when the popover opened (ms): keys right after it belong to the key that opened it */
  const openedAt = ref(0)
  const targets = ref<Target[]>([])
  /** the tab list: being read, read, or no debug Chrome answered */
  const listing = ref<'idle' | 'loading' | 'ok' | 'none'>('idle')
  /** what a launch opens (null: not read, or the daemon could not say) */
  const plan = ref<LaunchPlan | null>(null)
  /** counts reads and saves of the plan: an answer overtaken by a later one is dropped */
  let planTurn = 0
  /** the read on its way (never rejects) */
  let planRead: Promise<void> = Promise.resolve()
  /** what is wrong with the page or the size typed */
  const planMsg = ref<PlanMsg | null>(null)
  /** saves go one after another: each answer is the whole plan */
  let planSaves: Promise<unknown> = Promise.resolve()
  const target = ref<string | null>(null)
  const mode = ref<RunMode | null>(null)
  const phase = ref<Phase>('idle')
  const error = ref<StartError | null>(null)

  /** the debug Chrome's port the daemon uses (null until it has said) and whether it is remembered */
  const port = ref<number | null>(null)
  const portRemembered = ref(false)
  /** a port is being looked at: the field and the start wait */
  const finding = ref(false)
  /** the field is open beside the tabs (改) */
  const portEditing = ref(false)
  const portMsg = ref<PortMsg | null>(null)
  /** the port last looked at where no tab was found: the not-found line names it */
  const looked = ref<number | null>(null)
  /** Chrome is being opened (the daemon's work: it goes on when the box closes) */
  const launching = ref(false)
  /** the tab the last launch opened; chosen, and blank until the page is there */
  const launched = ref<string | null>(null)
  /** counts launches that ended in a chosen tab, for the box to put the keyboard on it */
  const landed = ref(0)

  const scenario = computed(() => run.doc?.scenario.id ?? null)
  const chosen = computed(() => targets.value.find((x) => x.id === target.value) ?? null)
  /** it came from somewhere else and was not trusted: nothing of it can be started (the bar over its
   * graph asks, and the daemon refuses a start) */
  const untrusted = computed(() => conn.status.find((e) => e.id === scenario.value)?.trusted === false)
  /** a scenario with no states yet: it can only observe (every screen is unknown, and that is expected) */
  const empty = computed(() => !!run.doc && !run.doc.scenario.states.length)
  const barred = (m: RunMode): boolean => empty.value && m !== 'observe'
  watch(empty, () => void (mode.value && barred(mode.value) && (mode.value = 'observe')))
  /** a start request is out (its answer not back yet) */
  const inFlight = ref(false)
  const canStart = computed(
    () => !untrusted.value && !inFlight.value && !finding.value && !launching.value && phase.value !== 'starting' && conn.state === 'online' && !!scenario.value && !!chosen.value && !!mode.value,
  )
  const canLaunch = computed(() => !launching.value && !finding.value && conn.state === 'online' && !!scenario.value)
  /** the launched tab, while it shows no page yet: the list reads itself until it does */
  const waitingForPage = computed(() => {
    const tab = targets.value.find((x) => x.id === launched.value)
    return !!tab && isBlankUrl(tab.url)
  })

  const rememberedMode = (): Remembered | null => prefs.load<Remembered | null>(MODE_KEY, null, isRemembered)
  const lastTarget = (): LastTarget | null => prefs.load<LastTarget | null>(TARGET_KEY, null, isLastTarget)

  let listSeq = 0
  /** List the debug Chrome's tabs (⟳ too); the chosen tab stays chosen while it is listed. */
  async function refreshTargets(quiet = false): Promise<void> {
    const seq = ++listSeq
    if (!quiet) listing.value = 'loading'
    try {
      const tabs = await api.targets()
      if (seq !== listSeq) return
      targets.value = tabs
      listing.value = tabs.length ? 'ok' : 'none'
      if (!tabs.some((x) => x.id === target.value)) target.value = preselect(tabs, lastTarget())
      if (error.value?.key === 'start.err.tabGone' || error.value?.key === 'start.err.noChrome') clearError()
    } catch {
      if (seq !== listSeq) return
      targets.value = []
      target.value = null
      listing.value = 'none'
    }
  }

  /** what a launch would open, best effort: the box shows dashes where the daemon cannot say */
  async function askPlan(): Promise<void> {
    const id = scenario.value
    if (!id) return
    const turn = ++planTurn
    try {
      const p = await api.launchPlan(id)
      if (scenario.value === id && turn === planTurn) plan.value = p
    } catch {
      /* the launch itself still works: the daemon reads the declaration again */
    }
  }
  function readPlan(): Promise<void> {
    plan.value = null
    planMsg.value = null
    return (planRead = askPlan())
  }

  /** For a reader other than the start box (a handoff): the plan as it is now. The box that is open
   * keeps it itself. Never rejects. */
  function knowPlan(): Promise<void> {
    if (!isOpen.value) planRead = askPlan()
    return planRead
  }

  /** Have this computer open the page or size typed instead of the scenario's; empty goes back to the
   * scenario's. False when it is not one or was not kept (planMsg says why). */
  async function savePlan(part: PlanPart, text: string): Promise<boolean> {
    const id = scenario.value
    if (!id) return false
    const say = (key: string, args: Record<string, string | number> = {}): false => {
      if (scenario.value === id) planMsg.value = { part, key, args }
      return false
    }
    const wrong = `start.plan.${part === 'page' ? 'badPage' : 'badWindow'}`
    let body: LaunchChoice
    if (part === 'page') {
      const url = text.trim() ? parsePage(text) : null
      if (text.trim() && !url) return say(wrong)
      body = { url }
    } else {
      const window = text.trim() ? parseWindow(text) : null
      if (text.trim() && !window) return say(wrong)
      body = { window }
    }
    planMsg.value = null
    const saved = planSaves.then(() => api.setLaunchPlan(id, body))
    planSaves = saved.catch(() => {})
    try {
      const p = await saved
      planTurn++
      if (scenario.value === id) plan.value = p
      return true
    } catch (e) {
      if (!(e instanceof ApiError)) return say('start.port.offline')
      if (e.code === 'bad_url' || e.code === 'bad_window') return say(wrong)
      return say('start.plan.failed', { e: e.message })
    }
  }
  function clearPlanMsg(): void {
    planMsg.value = null
  }

  // the scenario is known only once its document is read: a box opened before that reads it then
  watch(scenario, () => {
    if (isOpen.value) {
      void readPlan()
      void settings.know()
    } else plan.value = null // it was the other scenario's
  })

  /** the port in use, best effort: a daemon that cannot say leaves the tabs working */
  async function readPort(): Promise<void> {
    try {
      const p = await api.chromePort()
      if (finding.value || launching.value) return
      port.value = p.port
      portRemembered.value = p.remembered
    } catch {
      /* the field then offers no port to restore; the list says what is wrong */
    }
  }

  const say = (key: string, args: Record<string, string | number> = {}): void => void (portMsg.value = { key: `start.port.${key}`, args })
  const sayLaunch = (key: string, args: Record<string, string | number> = {}): void => void (portMsg.value = { key: `start.launchErr.${key}`, args })
  function clearPortMsg(): void {
    portMsg.value = null
  }
  function editPort(): void {
    if (finding.value || launching.value) return
    portMsg.value = null
    portEditing.value = true
  }
  /** Esc: back to the port in use, field closed, nothing said */
  function restorePort(): void {
    portMsg.value = null
    portEditing.value = false
  }

  /** Look for a debug Chrome on the port in the field. Only a whole number 1024-65535 is sent, and
   * the daemon connects to this machine alone; a port with none changes nothing. True when found. */
  async function findPort(text: string): Promise<boolean> {
    if (finding.value || launching.value) return false
    const n = parsePort(text)
    if (n === null) {
      say('range')
      return false
    }
    portMsg.value = null
    finding.value = true
    const seq = ++listSeq
    try {
      const found = await api.setChromePort(n)
      const before = port.value
      port.value = found.port
      looked.value = null
      portRemembered.value = found.remembered
      targets.value = found.targets
      listing.value = found.targets.length ? 'ok' : 'none'
      if (!found.targets.some((x) => x.id === target.value)) target.value = preselect(found.targets, lastTarget())
      if (error.value?.key === 'start.err.tabGone' || error.value?.key === 'start.err.noChrome') clearError()
      portEditing.value = false
      if (before !== found.port) toasts.show(t('start.port.changed', { port: found.port }))
      return true
    } catch (e) {
      if (seq === listSeq) {
        if (e instanceof ApiError && e.status === 503) {
          // where no tab is shown the not-found line says it; beside the tabs it is an error
          if (listing.value === 'none') looked.value = n
          else say('none', { port: n })
        } else if (e instanceof ApiError) say('failed', { e: e.message })
        else say('offline')
      }
      return false
    } finally {
      finding.value = false
    }
  }

  /** Open the Chrome the scenario declares on the port in the field, and choose the tab it opened.
   * Only a whole port 1024-65535 is sent. The answer is the port Chrome ended on (a profile open on
   * another port is used where it is) and the tabs there. True when a tab was opened. */
  async function launch(text: string): Promise<boolean> {
    if (!canLaunch.value) return false
    const id = scenario.value
    const n = parsePort(text)
    if (!id) return false
    if (n === null) {
      say('range')
      return false
    }
    portMsg.value = null
    launching.value = true
    try {
      const r = await api.launch(id, n)
      ++listSeq // a listing that was out is older than this answer
      const before = port.value
      port.value = r.port
      portRemembered.value = r.remembered
      looked.value = null
      targets.value = r.targets
      listing.value = r.targets.length ? 'ok' : 'none'
      launched.value = r.targets.some((x) => x.id === r.tab) ? r.tab : null
      target.value = launched.value ?? preselect(r.targets, lastTarget())
      if (error.value?.key === 'start.err.tabGone' || error.value?.key === 'start.err.noChrome') clearError()
      portEditing.value = false
      if (before !== null && r.port !== n) toasts.show(t('start.port.changed', { port: r.port }))
      landed.value++
      return true
    } catch (e) {
      if (!(e instanceof ApiError)) say('offline')
      else if (e.code === 'bad_port') say('range')
      else if (e.code === 'port_busy') say('busy', { port: n })
      else if (e.code === 'no_chrome') sayLaunch('noChrome')
      else if (e.code === 'timeout') sayLaunch('timeout', { port: n })
      else if (e.code === 'profile_open') sayLaunch('profileOpen')
      else if (e.code === 'launching') sayLaunch('launching')
      else say('failed', { e: e.message })
      return false
    } finally {
      launching.value = false
    }
  }

  function clearError(): void {
    error.value = null
    if (phase.value === 'error') phase.value = 'idle'
  }
  function fail(key: string, args: Record<string, string | number> = {}): void {
    error.value = { key: `start.err.${key}`, args }
    phase.value = 'error'
  }

  function open(): void {
    if (untrusted.value) return
    isOpen.value = true
    openedAt.value = Date.now()
    if (phase.value !== 'starting') {
      phase.value = 'idle'
      error.value = null
    }
    // observe sends no input, so it is a safe default; live is never remembered
    const m = rememberedMode() ?? 'observe'
    mode.value = barred(m) ? 'observe' : m
    void refreshTargets()
    void readPort()
    void readPlan()
    void settings.know()
  }

  /** a cancel asked while a start was in flight: its answer is undone */
  let cancelled = false
  /** the run started and not yet attached to its tab (開始中 lasts until it is) */
  let connecting: { scenario: string; run: string } | null = null
  /** steps seen of the run being cancelled: the toast says how far it got */
  let stepsOf: { run: string; n: number } | null = null
  /** Close the popover (Esc, a click outside, a start done). Live is never kept; a start in flight
   * is cancelled: if its answer names a run, that run is stopped. */
  function close(): void {
    if (!isOpen.value) return
    isOpen.value = false
    if (inFlight.value) cancelled = true
    if (connecting) {
      const c = connecting
      connecting = null
      void cancelRun(c.scenario, c.run)
    }
    if (mode.value === 'live') mode.value = 'observe'
    phase.value = 'idle'
    error.value = null
    portMsg.value = null
    planMsg.value = null
    settings.clearError()
    portEditing.value = false
    looked.value = null
    clearTimeout(followTimer)
  }

  watch(untrusted, (on) => void (on && close()))

  function pickTarget(id: string): void {
    if (phase.value === 'starting') return
    target.value = id
    if (phase.value === 'error') clearError()
  }
  function pickMode(m: RunMode): void {
    if (phase.value === 'starting' || barred(m)) return
    mode.value = m
    if (phase.value === 'error') clearError()
  }

  /** the run this panel started last, while its answer may still be on the way */
  let mine: string | null = null

  /** a cancelled run whose stop was answered, until its end item says how many steps it took */
  let ending: { run: string; r: string; timer: ReturnType<typeof setTimeout> } | null = null
  /** the run being cancelled whose end item came (before the stop's answer, at times) */
  let endSeen: string | null = null

  /** Stop a run whose start was cancelled; the toast says whether the stop was confirmed and how
   * many steps the run had taken. Unconfirmed, the run is shown so ■ is at hand. The count is
   * read at the run's end item, not at the stop's answer: a step already under way when the stop
   * came is published after that answer, and before the end item. */
  async function cancelRun(id: string, rid: string): Promise<void> {
    stepsOf = { run: rid, n: stepsOf?.run === rid ? stepsOf.n : 0 }
    if (endSeen !== rid) endSeen = null
    const r = runLabel(id, rid)
    try {
      await api.stop(rid)
    } catch {
      toasts.show(t('start.cancelStopFailed', { r }))
      void run.load(id, rid)
      return
    }
    if (ending) sayStopped()
    ending = { run: rid, r, timer: setTimeout(sayStopped, STOP_END_MS) }
    if (endSeen === rid) sayStopped()
  }
  function sayStopped(): void {
    const e = ending
    if (!e) return
    clearTimeout(e.timer)
    ending = null
    endSeen = null
    const n = stepsOf?.run === e.run ? stepsOf.n : 0
    stepsOf = null
    toasts.show(n ? t('start.cancelledAfter', { r: e.r, n }, n) : t('start.cancelledStopped', { r: e.r }))
  }

  /** what says the started run reached its tab, or ended: a run item heard for it, or a snapshot
   * entry naming its tab (the daemon lists a run as running before it attaches) or ended */
  const heard = new Map<string, { status: string; reason: string | null }>()
  function known(rid: string): { status: string; reason: string | null } | undefined {
    const h = heard.get(rid)
    if (h) return h
    const e = conn.status.find((x) => x.run === rid)
    if (!e?.run_status || (HOSTED.includes(e.run_status) && !e.title)) return undefined
    return { status: e.run_status, reason: e.reason ?? null }
  }

  /** The started run's status from the daemon: running (or waiting) means attached, the start is
   * done; stopped or failed before that is an error in the popover. */
  function settle(rid: string, status: string | null | undefined, reason: string | null | undefined): void {
    const c = connecting
    if (!c || c.run !== rid || !status) return
    if (HOSTED.includes(status)) {
      connecting = null
      stepsOf = null
      phase.value = 'idle'
      close()
      void run.load(c.scenario, rid)
    } else {
      connecting = null
      stepsOf = null
      fail('failed', { e: reason || status })
    }
  }
  conn.on('run', (item: WsItem) => {
    if (typeof item.run !== 'string') return
    if (item.run === connecting?.run || item.run === mine) heard.set(item.run, { status: String(item.status), reason: (item.reason as string) || null })
    settle(item.run, item.status as string, item.reason as string)
    if (stepsOf?.run === item.run && !HOSTED.includes(String(item.status))) {
      endSeen = item.run
      if (ending?.run === item.run) sayStopped()
    }
  })
  conn.on('step', (item: WsItem) => {
    if (stepsOf && item.run === stepsOf.run) stepsOf.n++
  })

  /** Start a run on the chosen tab and mode: one POST, or none. */
  async function start(): Promise<void> {
    if (inFlight.value || phase.value === 'starting') return
    if (conn.state !== 'online') return fail('offline')
    const id = scenario.value
    const tab = chosen.value
    const m = mode.value
    if (!id || !tab || !m || barred(m) || untrusted.value) return
    phase.value = 'starting'
    error.value = null
    cancelled = false
    inFlight.value = true
    let sent = false
    try {
      // the tab may have closed since the list was read
      let now: Target[]
      try {
        now = await api.targets()
      } catch (e) {
        if (cancelled) return void toasts.show(t('start.cancelled'))
        if (conn.offline || !(e instanceof ApiError)) return fail('offline')
        targets.value = []
        target.value = null
        listing.value = 'none'
        return fail('noChrome')
      }
      targets.value = now
      listing.value = now.length ? 'ok' : 'none'
      if (cancelled) return void toasts.show(t('start.cancelled'))
      if (!now.some((x) => x.id === tab.id)) {
        target.value = null
        return fail('tabGone', { t: tab.title })
      }
      if (conn.state !== 'online') return fail('offline')
      sent = true
      stepsOf = null
      heard.clear()
      const { run: rid } = await api.startRun({ scenario: id, target: tab.id, mode: m })
      mine = rid
      stepsOf = { run: rid, n: 0 }
      if (cancelled) return void (await cancelRun(id, rid))
      prefs.save(TARGET_KEY, { id: tab.id, url: tab.url } satisfies LastTarget)
      if (isRemembered(m)) prefs.save(MODE_KEY, m)
      // the version live now (the socket's newest word on it), which the run starts on
      saveLaunch({
        run: rid, mode: m, tab: tab.title, v: conn.live[id]?.live ?? run.doc?.versions.live ?? null,
        drafts: versions.all.length ? versions.pending : (run.doc?.versions.pending ?? 0),
      })
      inFlight.value = false
      connecting = { scenario: id, run: rid }
      // answered once the socket is back: the run began, and 開始中 goes on until it attaches
      if (!conn.offline && (phase.value as Phase) === 'error') {
        phase.value = 'starting'
        error.value = null
      }
      // its first item may have come before this answer
      const k = known(rid)
      settle(rid, k?.status, k?.reason)
    } catch (e) {
      if (cancelled) {
        if (!sent) return void toasts.show(t('start.cancelled'))
        // sent, and no answer: it may have started; the reconnect (or the status) shows it
        unsure = true
        return void toasts.show(t('start.cancelUnknown'))
      }
      if (!(e instanceof ApiError)) {
        fail(sent ? 'dropped' : 'offline')
        // the socket came back while the request was out: what began is shown now
        if (sent && unsure && !conn.offline) queueMicrotask(afterDrop)
        return
      }
      if (e.code === 'untrusted') {
        error.value = { key: 'trust.first', args: {} }
        phase.value = 'error'
      } else if (/already running|is paused/.test(e.message)) {
        fail('elsewhere', { s: id })
        followSoon()
      } else fail('failed', { e: e.message })
    } finally {
      inFlight.value = false
      cancelled = false
    }
  }

  // -- the daemon drops while a start is out ------------------------------------------------------
  /** a start's answer was lost to a drop: the reconnect's snapshot says whether the run began */
  let unsure = false
  watch(
    () => conn.offline,
    (off) => {
      if (!off || (!inFlight.value && !connecting)) return
      unsure = true
      const c = connecting
      connecting = null
      if (isOpen.value) fail(c ? 'droppedStarted' : 'dropped', c ? { r: runLabel(c.scenario, c.run) } : {})
    },
  )
  conn.on('snapshot', () => {
    // a start still under way goes on: its answer, then its attach, settle it (closing here
    // would cancel it and stop a run the author never cancelled)
    if (inFlight.value) return
    const c = connecting
    if (c) {
      if (phase.value === 'error' && error.value?.key === 'start.err.dropped') {
        phase.value = 'starting'
        error.value = null
      }
      unsure = false
      const k = known(c.run)
      return settle(c.run, k?.status, k?.reason)
    }
    afterDrop()
  })
  /** after a drop that hid a start's outcome: the run the daemon hosts, if it began, is shown */
  function afterDrop(): void {
    if (!unsure || inFlight.value) return
    unsure = false
    const id = scenario.value
    const hosted = run.hostedRun
    if (id && hosted && hosted !== run.doc?.run?.id) {
      close()
      void run.load(id, hosted)
    }
  }

  // -- a run started elsewhere ------------------------------------------------------------------------
  let followTimer: ReturnType<typeof setTimeout> | undefined
  /** After "started elsewhere" is read: close and follow the run the daemon hosts. */
  function followSoon(): void {
    clearTimeout(followTimer)
    followTimer = setTimeout(() => {
      const id = scenario.value
      const hosted = run.hostedRun
      if (!isOpen.value || error.value?.key !== 'start.err.elsewhere' || !id) return
      close()
      void run.load(id, hosted ?? 'latest')
    }, FOLLOW_MS)
  }
  // Another window started this scenario while no run was hosted here: the popover closes and the
  // panel follows that run.
  conn.on('run', (item: WsItem) => {
    const id = scenario.value
    const rid = item.run
    if (!id || item.scenario !== id || typeof rid !== 'string' || inFlight.value || rid === mine) return
    if (!HOSTED.includes(String(item.status)) || run.doc?.runs.includes(rid) || rid === run.doc?.run?.id) return
    const wasOpen = isOpen.value
    if (wasOpen && error.value?.key === 'start.err.elsewhere') return // followSoon does it
    if (wasOpen) close()
    const m = typeof item.mode === 'string' ? t(`start.modes.${item.mode}`) : '—'
    toasts.show(t(wasOpen ? 'start.elsewhereClosed' : 'start.elsewhere', { r: runLabel(id, rid), m }))
    void run.load(id, rid)
  })

  return {
    isOpen, openedAt, targets, listing, target, mode, phase, error, inFlight, canStart, chosen, untrusted, empty, barred,
    port, portRemembered, finding, portEditing, portMsg, findPort, editPort, restorePort, clearPortMsg,
    plan, planMsg, knowPlan, savePlan, clearPlanMsg, looked, launching, launched, landed, canLaunch, waitingForPage, launch,
    rememberedMode, refreshTargets, open, close, pickTarget, pickMode, start,
  }
})
