// The scenario's versions and the drafts waiting for the author: what the title bar's chip counts
// and its list shows. Going live and sending a draft back never ask first; each says what it did
// in a toast whose action undoes it (the undo of a go-live is a rollback version plus restoring
// the draft: versions are never removed). Nothing is sent offline, and nothing is ever sent twice:
// an action in flight when the socket drops is not repeated, and the reconnect's snapshot re-reads
// what happened.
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
  const live = ref<number | null>(null)
  const goingLive = ref<number | null>(null)
  const pinned = ref<number | null>(null)
  const history = ref<VersionEntry[]>([])
  /** every draft of the scenario, whatever its state */
  const all = ref<DraftSummary[]>([])
  /** the drafts waiting for a decision, newest first */
  const drafts = computed(() => all.value.filter((d) => d.state === 'pending').sort((a, b) => b.n - a.n))
  const pending = computed(() => drafts.value.length)
  /** an action is in flight: the controls wait for its answer */
  const busy = ref(false)
  const canAct = computed(() => !conn.offline && !busy.value && !!scenario.value)
  /** the number the next version gets */
  const nextVersion = computed(() => Math.max(live.value ?? 0, goingLive.value ?? 0, ...history.value.map((v) => v.n)) + 1)

  function apply(s: Pick<LiveState, 'live' | 'going_live' | 'pinned'>): void {
    live.value = s.live
    goingLive.value = s.going_live
    pinned.value = s.pinned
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
  conn.on('live', (item: WsItem) => {
    if (item.scenario !== scenario.value) return
    const before = live.value
    apply(item as unknown as LiveState)
    if (live.value !== before) void refresh()
  })
  conn.on('pending', () => void refresh())
  // a reconnect re-reads what happened meanwhile (an action in flight is never sent again)
  conn.on('snapshot', () => void refresh())

  /** Run one action: never offline, never while another is in flight, never again on its own. */
  async function act<T>(send: (id: string) => Promise<T>): Promise<T | null> {
    const id = scenario.value
    if (!id || !canAct.value) return null
    busy.value = true
    try {
      return await send(id)
    } catch (e) {
      toasts.show(t('ver.failed', { e: e instanceof Error ? e.message : String(e) }))
      return null
    } finally {
      busy.value = false
      void refresh()
    }
  }

  /** `ref` goes live; a pin moves with it (the daemon does that; an older one did not). */
  async function liveWith(id: string, ref: string): Promise<LiveState> {
    const held = pinned.value !== null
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
    const s = await act((id) => liveWith(id, `draft/${n}`))
    if (!s) return
    const id = scenario.value!
    toasts.show(t('ver.goingLive', { v: s.going_live ?? s.live }), {
      label: t('ver.withdraw'),
      undo: before === null ? undefined : () => void withdraw(id, before, n),
    })
  }
  async function withdraw(id: string, back: number, draft: number | null): Promise<void> {
    const s = await act(async () => {
      const s = await liveWith(id, `v${back}`)
      if (draft !== null) await api.restore(id, draft)
      return s
    })
    if (s) toasts.show(t('ver.withdrawn', { v: back }))
  }
  /** An earlier version goes live again (a rollback version); the toast withdraws it. */
  async function rollBack(v: number): Promise<void> {
    const before = live.value
    const s = await act((id) => liveWith(id, `v${v}`))
    if (!s) return
    const id = scenario.value!
    toasts.show(t('ver.goingLive', { v }), {
      label: t('ver.withdraw'),
      undo: before === null ? undefined : () => void withdraw(id, before, null),
    })
  }

  /** Draft `n` is sent back with no question; the toast restores it. */
  async function reject(n: number): Promise<void> {
    const ok = await act((id) => api.reject(id, n, ''))
    if (!ok) return
    toasts.show(t('ver.rejected'), { label: t('ver.restoreAct'), undo: () => void restore(n, true) })
  }
  async function restore(n: number, say = false): Promise<void> {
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
    scenario, live, goingLive, pinned, history, all, drafts, pending, busy, canAct, nextVersion,
    refresh, goLive, rollBack, reject, restore, pin, unpin,
  }
})
