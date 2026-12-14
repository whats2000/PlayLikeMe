// Starting a run from the title bar's ▶: the debug Chrome's tabs, the one picked, the mode, and the
// one request that starts the run. Nothing starts by accident or twice: a start is sent only with
// a tab and a mode chosen and the daemon connected, never while another is in flight, and never
// again on its own. Just before sending, the tabs are listed again, so a tab closed meanwhile is
// said in the popover rather than started on. A drop while the request is out is said too: the
// request is not repeated, and the reconnect's snapshot shows whether the run began.
//
// The tab and an observe or safe mode are remembered for next time; live never is, and is cleared
// whenever the popover closes.
import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { api, ApiError } from '../api/client'
import type { RunMode, Target } from '../api/contract'
import * as prefs from '../domain/prefs'
import { isLastTarget, isRemembered, preselect, runLabel, saveLaunch, type LastTarget, type Remembered } from '../domain/runStart'
import { t } from '../i18n'
import { useConnection, type WsItem } from './connection'
import { HOSTED, useRun } from './run'
import { useToasts } from './toasts'

const MODE_KEY = 'runStart.mode'
const TARGET_KEY = 'runStart.target'
/** after "started elsewhere" is read in the popover, it closes and follows that run */
export const FOLLOW_MS = 1600
/** a key within this long of opening is the key that opened the popover */
export const OPEN_GUARD_MS = 400

export type Phase = 'idle' | 'starting' | 'error'
export interface StartError {
  key: string
  args: Record<string, string | number>
}

export const useRunStart = defineStore('runStart', () => {
  const conn = useConnection()
  const run = useRun()
  const toasts = useToasts()

  const isOpen = ref(false)
  /** when the popover opened (ms): keys right after it belong to the key that opened it */
  const openedAt = ref(0)
  const targets = ref<Target[]>([])
  /** the tab list: being read, read, or no debug Chrome answered */
  const listing = ref<'idle' | 'loading' | 'ok' | 'none'>('idle')
  /** the daemon's sentence when no debug Chrome answered */
  const listingWhy = ref('')
  const target = ref<string | null>(null)
  const mode = ref<RunMode | null>(null)
  const phase = ref<Phase>('idle')
  const error = ref<StartError | null>(null)

  const scenario = computed(() => run.doc?.scenario.id ?? null)
  const chosen = computed(() => targets.value.find((x) => x.id === target.value) ?? null)
  /** a start request is out (its answer not back yet) */
  const inFlight = ref(false)
  const canStart = computed(
    () => !inFlight.value && phase.value !== 'starting' && !conn.offline && !!scenario.value && !!chosen.value && !!mode.value,
  )

  const rememberedMode = (): Remembered | null => prefs.load<Remembered | null>(MODE_KEY, null, isRemembered)
  const lastTarget = (): LastTarget | null => prefs.load<LastTarget | null>(TARGET_KEY, null, isLastTarget)

  let listSeq = 0
  /** List the debug Chrome's tabs (⟳ too); the chosen tab stays chosen while it is listed. */
  async function refreshTargets(): Promise<void> {
    const seq = ++listSeq
    listing.value = 'loading'
    try {
      const tabs = await api.targets()
      if (seq !== listSeq) return
      targets.value = tabs
      listing.value = tabs.length ? 'ok' : 'none'
      listingWhy.value = ''
      if (!tabs.some((x) => x.id === target.value)) target.value = preselect(tabs, lastTarget())
      if (error.value?.key === 'start.err.tabGone' || error.value?.key === 'start.err.noChrome') clearError()
    } catch (e) {
      if (seq !== listSeq) return
      targets.value = []
      target.value = null
      listing.value = 'none'
      listingWhy.value = e instanceof Error ? e.message : String(e)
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
    isOpen.value = true
    openedAt.value = Date.now()
    if (phase.value !== 'starting') {
      phase.value = 'idle'
      error.value = null
    }
    mode.value = rememberedMode()
    void refreshTargets()
  }

  /** a cancel asked while a start was in flight: its answer is undone */
  let cancelled = false
  /** Close the popover (Esc, a click outside, a start done). Live is never kept; a start in flight
   * is cancelled: if its answer names a run, that run is stopped. */
  function close(): void {
    if (!isOpen.value) return
    isOpen.value = false
    if (inFlight.value) cancelled = true
    if (mode.value === 'live') mode.value = null
    phase.value = 'idle'
    error.value = null
    clearTimeout(followTimer)
  }

  function pickTarget(id: string): void {
    if (phase.value === 'starting') return
    target.value = id
    if (phase.value === 'error') clearError()
  }
  function pickMode(m: RunMode): void {
    if (phase.value === 'starting') return
    mode.value = m
    if (phase.value === 'error') clearError()
  }

  /** the run this panel started last, while its answer may still be on the way */
  let mine: string | null = null

  /** Start a run on the chosen tab and mode: one POST, or none. */
  async function start(): Promise<void> {
    if (inFlight.value || phase.value === 'starting') return
    if (conn.offline) return fail('offline')
    const id = scenario.value
    const tab = chosen.value
    const m = mode.value
    if (!id || !tab || !m) return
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
        listingWhy.value = e.message
        return fail('noChrome')
      }
      targets.value = now
      listing.value = now.length ? 'ok' : 'none'
      if (cancelled) return void toasts.show(t('start.cancelled'))
      if (!now.some((x) => x.id === tab.id)) {
        target.value = null
        return fail('tabGone', { t: tab.title })
      }
      if (conn.offline) return fail('offline')
      sent = true
      const { run: rid } = await api.startRun({ scenario: id, target: tab.id, mode: m })
      mine = rid
      if (cancelled) {
        try {
          await api.stop(rid)
        } catch {
          /* the run's own status says it still runs; ■ stops it */
        }
        toasts.show(t('start.cancelledStopped', { r: runLabel(id, rid) }))
        return
      }
      prefs.save(TARGET_KEY, { id: tab.id, url: tab.url } satisfies LastTarget)
      if (isRemembered(m)) prefs.save(MODE_KEY, m)
      // the version live now (the socket's newest word on it), which the run starts on
      saveLaunch({ run: rid, mode: m, tab: tab.title, v: conn.live[id]?.live ?? run.doc?.versions.live ?? null })
      phase.value = 'idle'
      inFlight.value = false
      close()
      await run.load(id, rid)
    } catch (e) {
      if (cancelled) return void toasts.show(t('start.cancelled'))
      if (!(e instanceof ApiError)) return fail(sent ? 'dropped' : 'offline')
      if (/already running|is paused/.test(e.message)) {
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
      if (!off || !inFlight.value) return
      unsure = true
      if (isOpen.value) fail('dropped')
    },
  )
  conn.on('snapshot', () => {
    if (!unsure) return
    unsure = false
    const id = scenario.value
    const hosted = run.hostedRun
    if (id && hosted && hosted !== run.doc?.run?.id) {
      close()
      void run.load(id, hosted)
    }
  })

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
    isOpen, openedAt, targets, listing, listingWhy, target, mode, phase, error, inFlight, canStart, chosen,
    rememberedMode, refreshTargets, open, close, pickTarget, pickMode, start,
  }
})
