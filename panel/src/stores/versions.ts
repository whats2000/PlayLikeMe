// The scenario's versions and the drafts waiting for the author: what the title bar's chip counts
// and its list shows. Going live and sending a draft back never ask first; each says what it did
// in a toast whose action undoes it (the undo of a go-live is a rollback version plus restoring
// the draft: versions are never removed). Nothing is sent offline, and nothing is ever sent twice:
// an action in flight when the socket drops is not repeated, and the reconnect's snapshot re-reads
// what happened. An undo that cannot be sent says so: the author never believes a go-live was
// withdrawn when it was not. Each change of the live version re-reads the scenario, so level 2,
// the status bar and the next review work on what is live now.
import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { api } from '../api/client'
import type { DraftSummary, LiveState, VersionEntry } from '../api/contract'
import { t } from '../i18n'
import { useConnection, type WsItem } from './connection'
import { useRun } from './run'
import { useToasts } from './toasts'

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
  const history = ref<VersionEntry[]>([])
  /** rollbacks this panel made, before the history read again names them */
  const repeats = new Map<number, number>()
  /** the version `n` shows as: the one a rollback repeats, else itself */
  function shown(n: number | null): number | null {
    if (n === null) return null
    return history.value.find((x) => x.n === n)?.same_as ?? repeats.get(n) ?? n
  }
  const live = computed(() => shown(liveN.value))
  const goingLive = computed(() => shown(goingN.value))
  const pinned = computed(() => shown(pinnedN.value))
  /** the versions the list shows, newest first: every one but the rollbacks */
  const listed = computed(() => history.value.filter((x) => x.same_as == null && !repeats.has(x.n)).sort((a, b) => b.n - a.n))
  /** every draft of the scenario, whatever its state */
  const all = ref<DraftSummary[]>([])
  /** the drafts waiting for a decision, newest first */
  const drafts = computed(() => all.value.filter((d) => d.state === 'pending').sort((a, b) => b.n - a.n))
  const pending = computed(() => drafts.value.length)
  /** an action is in flight: the controls wait for its answer */
  const busy = ref(false)
  /** the action in flight moves the live version and reads the scenario itself when it ends */
  let selfReads = false
  const canAct = computed(() => !conn.offline && !busy.value && !!scenario.value)
  /** the number the next version gets */
  const nextVersion = computed(() => Math.max(liveN.value ?? 0, goingN.value ?? 0, ...history.value.map((v) => v.n)) + 1)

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
      history.value = v.history
    },
    { immediate: true },
  )

  let readSeq = 0
  /** Read the drafts and the versions again; an answer older than the last asked is dropped. */
  async function refresh(): Promise<void> {
    const id = scenario.value
    if (!id) return
    const seq = ++readSeq
    try {
      const [ds, vs] = await Promise.all([api.drafts(id), api.versions(id)])
      if (seq !== readSeq || id !== scenario.value) return
      all.value = ds
      history.value = vs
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
  conn.on('pending', () => void refresh())
  // a reconnect re-reads what happened meanwhile (an action in flight is never sent again)
  conn.on('snapshot', moved)

  /** why an action cannot be sent now, or null */
  function blocked(): 'offline' | 'busy' | null {
    if (conn.offline) return 'offline'
    if (busy.value) return 'busy'
    return null
  }

  /** Run one action: never offline, never while another is in flight, never again on its own.
   * `unknown` is what to say when the socket drops before the answer: the action may have been done. */
  async function act<T>(send: (id: string) => Promise<T>, unknown = 'ver.unknown', reads = false): Promise<T | null> {
    const id = scenario.value
    if (!id || !canAct.value) return null
    busy.value = true
    selfReads = reads
    try {
      return await send(id)
    } catch (e) {
      // it may have been done all the same: what is live is read again (now, or on the reconnect)
      if (!conn.offline) void run.reread()
      if (conn.offline) toasts.show(t(unknown))
      else toasts.show(t('ver.failed', { e: e instanceof Error ? e.message : String(e) }))
      return null
    } finally {
      busy.value = false
      selfReads = false
      void refresh()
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

  /** Draft `n` goes live at once; the toast withdraws it (back to the version live before, and the
   * draft back to waiting). */
  async function goLive(n: number): Promise<void> {
    const before = live.value
    const s = await act((id) => liveWith(id, `draft/${n}`), 'ver.unknownLive', true)
    if (!s) return
    void run.reread()
    const id = scenario.value!
    toasts.show(t('ver.goingLive', { v: s.going_live ?? s.live }), {
      label: t('ver.withdraw'),
      undo: before === null ? undefined : () => withdraw(id, before, n),
      busy: t('ver.withdrawing'),
    })
  }
  async function withdraw(id: string, back: number, draft: number | null): Promise<void> {
    const why = blocked()
    if (why) {
      toasts.show(t(`ver.notWithdrawn.${why}`, { v: goingLive.value ?? live.value }))
      return
    }
    const s = await act(async () => {
      const s = await liveWith(id, `v${back}`)
      repeats.set(s.going_live ?? s.live, back)
      if (draft !== null) await api.restore(id, draft)
      return s
    }, 'ver.unknownWithdraw', true)
    if (!s) return
    void run.reread()
    toasts.show(t('ver.withdrawn', { v: back }))
  }
  /** Version `v` goes live again (the daemon appends a version repeating it; `v` is shown live);
   * the toast withdraws it. */
  async function rollBack(v: number): Promise<void> {
    const before = live.value
    const s = await act(async (id) => {
      const s = await liveWith(id, `v${v}`)
      repeats.set(s.going_live ?? s.live, v)
      return s
    }, 'ver.unknownLive', true)
    if (!s) return
    void run.reread()
    const id = scenario.value!
    toasts.show(t('ver.goingLive', { v }), {
      label: t('ver.withdraw'),
      undo: before === null ? undefined : () => withdraw(id, before, null),
      busy: t('ver.withdrawing'),
    })
  }

  /** Draft `n` is sent back with no question; the toast restores it. */
  async function reject(n: number): Promise<void> {
    const ok = await act((id) => api.reject(id, n, ''))
    if (!ok) return
    toasts.show(t('ver.rejected'), { label: t('ver.restoreAct'), undo: () => restore(n, true), busy: t('ver.restoring') })
  }
  async function restore(n: number, say = false): Promise<void> {
    const why = say ? blocked() : null
    if (why) {
      toasts.show(t(`ver.notRestored.${why}`))
      return
    }
    const ok = await act((id) => api.restore(id, n))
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

  return {
    scenario, live, goingLive, pinned, history, listed, all, drafts, pending, busy, canAct, nextVersion,
    refresh, goLive, rollBack, reject, restore, pin, unpin,
  }
})
