// The scenario's versions and the drafts waiting for the author: what the title bar's chip counts
// and its list shows. Going live and sending a draft back do not ask first; each says what it did
// in a toast whose action undoes it (the undo of a go-live is a rollback version plus restoring
// the draft: versions are never removed). The one question: a stale draft (made from an older
// version than live) going live also undoes what the newer versions changed, work the author
// cannot see from the toast, so it asks first (`ask`).
//
// An action shows on its button from the press (`pend`: spinner and "…ing") until its result is
// on screen: the list and the chip keep what they showed when it was pressed, and the new state
// arrives in the same paint that ends the loading. While waiting only the draft list and the
// versions are read again. If they do not show the result within PEND_SLOW_MS the loading ends
// with a toast that says so.
//
// Nothing is sent offline, and nothing is ever sent twice: an action in flight when the socket
// drops is not repeated, and the reconnect's snapshot re-reads what happened. An undo that cannot
// be sent says so: the author never believes a go-live was withdrawn when it was not. Each change
// of the live version re-reads the scenario, so level 2, the status bar and the next review work
// on what is live now.
import { defineStore } from 'pinia'
import { computed, reactive, ref, shallowRef, watch } from 'vue'
import { api } from '../api/client'
import type { DraftChanges, DraftSummary, LiveState, VersionEntry } from '../api/contract'
import { currentLocale, i18n, t } from '../i18n'
import { useConnection, type WsItem } from './connection'
import { useRun } from './run'
import { useToasts } from './toasts'

/** how long an action may wait for its result to show before it says so (the approved demo's) */
export const PEND_SLOW_MS = 30000
/** how often the draft list and the versions are read while an action waits for its result */
export const PEND_POLL_MS = 800

export type PendAct = 'golive' | 'drop' | 'back' | 'undo'

interface Shown {
  liveN: number | null
  goingN: number | null
  pinnedN: number | null
  history: VersionEntry[]
  all: DraftSummary[]
}

/** an action in flight: what it is, on which draft or version, and what was on screen at the press */
export interface Pending {
  a: PendAct
  n: number
  shown: Shown
}

/** the stale go-live question: draft `n`, made from `base`, undoes `count` later changes */
export interface StaleAsk {
  n: number
  base: number
  count: number
  /** where it was asked: the version list or the review bar */
  where: 'list' | 'bar'
}

export const useVersions = defineStore('versions', () => {
  const conn = useConnection()
  const run = useRun()
  const toasts = useToasts()

  const scenario = computed(() => run.doc?.scenario.id ?? null)
  // The daemon's numbers. A rollback appends a version that repeats an earlier one (`same_as`):
  // the author sees the earlier one live, as the approved design has it, and never the rollback.
  const liveN = ref<number | null>(null)
  const goingN = ref<number | null>(null)
  const pinnedN = ref<number | null>(null)
  const historyNow = ref<VersionEntry[]>([])
  /** every draft of the scenario, whatever its state */
  const allNow = ref<DraftSummary[]>([])
  /** the action in flight, or null */
  const pend = shallowRef<Pending | null>(null)
  /** what the list shows: what was on screen at the press while an action waits, else now */
  const view = computed<Shown>(() =>
    pend.value?.shown ?? { liveN: liveN.value, goingN: goingN.value, pinnedN: pinnedN.value, history: historyNow.value, all: allNow.value },
  )
  const history = computed(() => view.value.history)
  const all = computed(() => view.value.all)

  /** rollbacks this panel made, before the history read again names them */
  const repeats = new Map<number, number>()
  /** the version `n` shows as: the one a rollback repeats, else itself */
  function shown(n: number | null, h: VersionEntry[] = history.value): number | null {
    if (n === null) return null
    return h.find((x) => x.n === n)?.same_as ?? repeats.get(n) ?? n
  }
  const live = computed(() => shown(view.value.liveN))
  const goingLive = computed(() => shown(view.value.goingN))
  const pinned = computed(() => shown(view.value.pinnedN))
  /** the versions the list shows, newest first: every one but the rollbacks */
  const listed = computed(() => history.value.filter((x) => x.same_as == null && !repeats.has(x.n)).sort((a, b) => b.n - a.n))
  /** the drafts the list shows, newest first: waiting for a decision, or going live at a safe point */
  const drafts = computed(() => all.value.filter((d) => d.state === 'pending' || d.state === 'going_live').sort((a, b) => b.n - a.n))
  /** how many wait for a decision */
  const pending = computed(() => all.value.filter((d) => d.state === 'pending').length)
  /** an action is in flight: the controls wait for its answer */
  const busy = ref(false)
  /** the action in flight moves the live version and reads the scenario itself when it ends */
  let selfReads = false
  const canAct = computed(() => !conn.offline && !busy.value && !!scenario.value)
  /** the number the next version gets */
  const nextVersion = computed(() => Math.max(view.value.liveN ?? 0, view.value.goingN ?? 0, ...history.value.map((v) => v.n)) + 1)

  function apply(s: Pick<LiveState, 'live' | 'going_live' | 'pinned'>): void {
    liveN.value = s.live
    goingN.value = s.going_live
    pinnedN.value = s.pinned
  }

  // the run document carries the versions as they were when it was read
  watch(
    () => run.doc?.versions,
    (v) => {
      if (!v) return
      apply(v)
      historyNow.value = v.history
    },
    { immediate: true },
  )

  // ---- what each draft changes, worded in the panel's language ----
  /** each draft's changes as last read (key: the draft number) */
  const detail = reactive<Record<number, DraftChanges | undefined>>({})
  const reading = new Map<number, Promise<DraftChanges | null>>()
  /** Read what draft `n` changes (once, unless `force`); null when it cannot be read. */
  function loadDetail(n: number, force = false): Promise<DraftChanges | null> {
    const id = scenario.value
    if (!id) return Promise.resolve(null)
    if (!force && detail[n]) return Promise.resolve(detail[n]!)
    const known = reading.get(n)
    if (!force && known) return known
    const lang = currentLocale()
    const p = api.draftChanges(id, n, lang).then(
      (d) => {
        if (id === scenario.value && lang === currentLocale()) detail[n] = d
        return d
      },
      () => null,
    )
    reading.set(n, p)
    void p.finally(() => {
      if (reading.get(n) === p) reading.delete(n)
    })
    return p
  }
  function forget(): void {
    for (const k of Object.keys(detail)) delete detail[Number(k)]
    reading.clear()
  }
  // a switch of language or scenario words the changes again
  watch([() => i18n.global.locale.value, scenario], forget)

  let readSeq = 0
  /** Read the drafts and the versions again; an answer older than the last asked is dropped. */
  async function refresh(): Promise<void> {
    const id = scenario.value
    if (!id) return
    const seq = ++readSeq
    try {
      const [ds, vs] = await Promise.all([api.drafts(id), api.versions(id)])
      if (seq !== readSeq || id !== scenario.value) return
      allNow.value = ds
      historyNow.value = vs
      const known = conn.live[id]
      if (known) apply(known)
    } catch {
      /* offline or a refusal: the last known list stays; the next snapshot reads it again */
    }
  }
  watch(scenario, () => void refresh())

  // (the store lives as long as the panel: the subscriptions are never dropped)
  /** the live version moved: read the lists and the scenario again */
  function moved(): void {
    void refresh()
    void run.reread()
  }
  conn.on('live', (item: WsItem) => {
    if (item.scenario !== scenario.value) return
    const before = [liveN.value, goingN.value]
    apply(item as unknown as LiveState)
    // with a go-live of this panel in flight the item is its answer told to everyone: the action
    // reads the scenario itself when it ends. During any other action (a reject, a restore, a pin)
    // the move came from elsewhere, and the scenario is read as at rest.
    if (liveN.value !== before[0] || goingN.value !== before[1]) {
      if (busy.value && selfReads) void refresh()
      else moved()
    }
  })
  // a draft changed (a new one, one verified, one decided elsewhere): its changes are read again
  conn.on('pending', () => {
    forget()
    void refresh()
  })
  // a reconnect re-reads what happened meanwhile (an action in flight is never sent again)
  conn.on('snapshot', moved)

  /** why an action cannot be sent now, or null */
  function blocked(): 'offline' | 'busy' | null {
    if (conn.offline) return 'offline'
    if (busy.value) return 'busy'
    return null
  }

  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
  const isPending = (n: number) => allNow.value.some((d) => d.n === n && d.state === 'pending')

  /** Run one action: never offline, never while another is in flight, never again on its own.
   * `a`/`n` name it on its button from the press. After the answer it stays loading until `want`
   * holds on freshly read lists (then the list shows the result in the same paint), or until
   * PEND_SLOW_MS, when it says so. `unknown` is what to say when the socket drops before the
   * answer: the action may have been done. */
  async function act<T>(
    send: (id: string) => Promise<T>,
    opts: { a?: PendAct; n?: number; want?: () => boolean; unknown?: string; reads?: boolean } = {},
  ): Promise<T | null> {
    const id = scenario.value
    if (!id || !canAct.value) return null
    busy.value = true
    selfReads = opts.reads ?? false
    if (opts.a !== undefined)
      pend.value = {
        a: opts.a, n: opts.n ?? 0,
        shown: { liveN: liveN.value, goingN: goingN.value, pinnedN: pinnedN.value, history: historyNow.value, all: allNow.value },
      }
    try {
      const r = await send(id)
      // a result that never showed is not claimed: no toast says it was done
      if (opts.want && !(await settle(opts.want))) return null
      return r
    } catch (e) {
      // it may have been done all the same: what is live is read again (now, or on the reconnect)
      if (!conn.offline) void run.reread()
      if (conn.offline) toasts.show(t(opts.unknown ?? 'ver.unknown'))
      else toasts.show(t('ver.failed', { e: e instanceof Error ? e.message : String(e) }))
      return null
    } finally {
      busy.value = false
      selfReads = false
      pend.value = null
      void refresh()
    }
  }
  /** wait until `want` holds on freshly read lists (offline the reconnect's snapshot reads them);
   * false when it never did */
  async function settle(want: () => boolean): Promise<boolean> {
    const t0 = Date.now()
    for (;;) {
      await refresh()
      if (want() || conn.offline) return true
      if (Date.now() - t0 >= PEND_SLOW_MS) {
        toasts.show(t('ver.slow'))
        return false
      }
      await sleep(PEND_POLL_MS)
    }
  }

  /** `ref` goes live; a pin moves with it (the daemon does that; an older one did not). */
  async function liveWith(id: string, ref: string): Promise<LiveState> {
    const held = pinnedN.value !== null
    let s = await api.goLive(id, { ref })
    const to = s.going_live ?? s.live
    if (held && s.pinned !== to) s = await api.pin(id, to)
    apply(s)
    return s
  }

  // ---- the stale go-live question ----
  const ask = shallowRef<StaleAsk | null>(null)
  let answerAsk: ((ok: boolean) => void) | null = null
  /** Answer the open question (Esc, 取消: no). */
  function answer(ok: boolean): void {
    const r = answerAsk
    answerAsk = null
    ask.value = null
    r?.(ok)
  }
  function askStale(d: DraftChanges, where: StaleAsk['where']): Promise<boolean> {
    answer(false)
    return new Promise((res) => {
      answerAsk = res
      ask.value = { n: d.draft, base: d.base_version, count: d.changes.filter((c) => c.scope !== 'template').length, where }
    })
  }

  /** Draft `n` goes live at once; the toast withdraws it (back to the version live before, and the
   * draft back to waiting). A stale draft asks first; the question is not work, so nothing loads
   * while it is open. True when it went live. */
  let checking = false
  async function goLive(n: number, where: StaleAsk['where'] = 'list'): Promise<boolean> {
    if (!canAct.value || checking) return false
    checking = true
    let d: DraftChanges | null
    try {
      d = await loadDetail(n)
    } finally {
      checking = false
    }
    if (d?.stale && !(await askStale(d, where))) return false
    const before = live.value
    const prev = [liveN.value, goingN.value]
    const s = await act((id) => liveWith(id, `draft/${n}`), {
      a: 'golive', n, unknown: 'ver.unknownLive', reads: true,
      want: () => (liveN.value !== prev[0] || goingN.value !== prev[1]) && !isPending(n),
    })
    if (!s) return false
    void run.reread()
    const id = scenario.value!
    toasts.show(t('ver.goingLive', { v: s.going_live ?? s.live }), {
      label: t('ver.withdraw'),
      undo: before === null ? undefined : () => withdraw(id, before, n),
      busy: t('ver.withdrawing'),
    })
    return true
  }
  async function withdraw(id: string, back: number, draft: number | null): Promise<void> {
    const why = blocked()
    if (why) {
      toasts.show(t(`ver.notWithdrawn.${why}`, { v: goingLive.value ?? live.value }))
      return
    }
    const cur = liveN.value
    const s = await act(async () => {
      const s = await liveWith(id, `v${back}`)
      repeats.set(s.going_live ?? s.live, back)
      if (draft !== null) await api.restore(id, draft)
      return s
    }, { a: 'undo', n: draft ?? back, unknown: 'ver.unknownWithdraw', reads: true, want: () => liveN.value !== cur && (draft === null || isPending(draft)) })
    if (!s) return
    void run.reread()
    toasts.show(t('ver.withdrawn', { v: back }))
  }
  /** Version `v` goes live again (the daemon appends a version repeating it; `v` is shown live);
   * the toast withdraws it. */
  async function rollBack(v: number): Promise<void> {
    const before = live.value
    const prev = liveN.value
    const s = await act(async (id) => {
      const s = await liveWith(id, `v${v}`)
      repeats.set(s.going_live ?? s.live, v)
      return s
    }, { a: 'back', n: v, unknown: 'ver.unknownLive', reads: true, want: () => liveN.value !== prev })
    if (!s) return
    void run.reread()
    const id = scenario.value!
    toasts.show(t('ver.goingLive', { v }), {
      label: t('ver.withdraw'),
      undo: before === null ? undefined : () => withdraw(id, before, null),
      busy: t('ver.withdrawing'),
    })
  }

  /** Draft `n` is sent back with no question; the toast restores it. True when it was. */
  async function reject(n: number): Promise<boolean> {
    const ok = await act((id) => api.reject(id, n, ''), { a: 'drop', n, want: () => !isPending(n) })
    if (!ok) return false
    toasts.show(t('ver.rejected'), { label: t('ver.restoreAct'), undo: () => restore(n, true), busy: t('ver.restoring') })
    return true
  }
  async function restore(n: number, say = false): Promise<void> {
    const why = say ? blocked() : null
    if (why) {
      toasts.show(t(`ver.notRestored.${why}`))
      return
    }
    const ok = await act((id) => api.restore(id, n), { a: 'undo', n, want: () => isPending(n) })
    if (ok && say) toasts.show(t('ver.restored'))
  }

  async function pin(v: number): Promise<void> {
    const s = await act((id) => api.pin(id, v))
    if (s) apply(s)
  }
  async function unpin(): Promise<void> {
    const s = await act((id) => api.unpin(id))
    if (s) apply(s)
  }

  // ---- verifying a draft: replay the kept frames against it (it never touches the game) ----
  /** the drafts being verified */
  const verifying = ref(new Set<number>())
  async function verify(n: number): Promise<void> {
    const id = scenario.value
    if (!id || verifying.value.has(n)) return
    verifying.value = new Set([...verifying.value, n])
    try {
      await api.verify(id, n)
    } catch (e) {
      toasts.show(t('ver.verifyFailed', { e: e instanceof Error ? e.message : String(e) }))
    }
    const left = new Set(verifying.value)
    left.delete(n)
    await loadDetail(n, true)
    verifying.value = left
  }

  return {
    scenario, live, goingLive, pinned, history, historyNow, listed, all, drafts, pending, busy, canAct, nextVersion, pend,
    detail, loadDetail, ask, answer, verifying, verify,
    refresh, goLive, rollBack, reject, restore, pin, unpin,
  }
})
