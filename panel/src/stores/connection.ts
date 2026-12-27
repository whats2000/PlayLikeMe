import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { api } from '../api/client'
import type { LiveState, ScenarioStatus } from '../api/contract'
import { connectSocket, type SocketHandle } from '../api/socket'

export type ConnState = 'connecting' | 'online' | 'offline'
export type WsType = 'snapshot' | 'step' | 'held' | 'run' | 'written' | 'live' | 'pending' | 'scenarios' | 'ui_changed' | 'gap' | 'frames.usage' | 'marks' | 'inbox'
export type WsItem = { type: string; [k: string]: unknown }
export const HEALTH_POLL_MS = 5000
/** the `reasons` of a `run` item: a waiting run's reason per panel language */
export const isReasons = (x: unknown): x is Record<string, string> =>
  typeof x === 'object' && x !== null && !Array.isArray(x) && Object.values(x).every((v) => typeof v === 'string')
type Handler = (item: WsItem) => void

export const useConnection = defineStore('connection', () => {
  const state = ref<ConnState>('connecting')
  const lastUpdateAt = ref<number | null>(null)
  const lastStepAt = ref<number | null>(null)
  const daemon = ref<string | null>(null)
  const disk = ref<string | null>(null)
  const scenarioId = ref<string | null>(null)
  // What the last snapshot (or later item) said; each reconnect's snapshot replaces all three.
  const status = ref<ScenarioStatus[]>([])
  const pending = ref(0)
  const live = ref<Record<string, LiveState>>({})

  const handlers = new Map<string, Set<Handler>>()
  let handle: SocketHandle | null = null

  /** the live version of the scenario the panel views (the run store selects it), or null */
  const scenario = computed(() => {
    const id = scenarioId.value
    return id != null ? (live.value[id]?.live ?? null) : null
  })
  const versions = computed(() => ({ daemon: daemon.value, disk: disk.value, scenario: scenario.value }))
  const mismatch = computed(() => disk.value != null && daemon.value != null && disk.value !== daemon.value)
  const offline = computed(() => state.value === 'offline')

  // The health rows the author folded into the dot. Memory only: a page load starts with nothing
  // folded, so a case that is still true shows its row again.
  /** the disk version the program-updated row was folded at: another disk version unfolds it */
  const foldedProg = ref<string | null>(null)
  /** the runs whose "another daemon runs this" row is folded */
  const foldedOth = ref<string[]>([])
  // once the versions agree the case is over, and a later one is a new case
  watch(mismatch, (m) => { if (!m) foldedProg.value = null })

  function setState(next: ConnState): void {
    state.value = next
    if (typeof document !== 'undefined') document.documentElement.classList.toggle('is-offline', next === 'offline')
  }

  function on(type: WsType, handler: Handler): () => void {
    let set = handlers.get(type)
    if (!set) handlers.set(type, (set = new Set()))
    set.add(handler)
    return () => { set.delete(handler) }
  }

  let healthSeq = 0
  let healthTimer: ReturnType<typeof setInterval> | undefined
  const onFocus = () => { if (handle) void refreshHealth() }

  // The disk version moves while the daemon keeps running, so it is re-read, not pushed:
  // an out-of-order answer, or one after stop(), is dropped.
  async function refreshHealth(): Promise<void> {
    const seq = ++healthSeq
    try {
      const h = await api.health()
      if (seq !== healthSeq || !handle) return
      daemon.value = h.version
      disk.value = h.disk_version
    } catch { /* the socket decides online or offline; a missed health read keeps the last versions */ }
  }

  /** A run moved: its scenario's entry names it, with its status, reason, tab and mode, until
   * the next snapshot replaces them all. A scenario the snapshot did not list is left out. */
  function patchStatus(item: WsItem): void {
    const k = status.value.findIndex((e) => e.id === item.scenario)
    if (k < 0 || typeof item.run !== 'string') return
    const e = status.value[k]
    const next: ScenarioStatus = {
      ...e,
      run: item.run,
      run_status: typeof item.status === 'string' ? item.status : e.run_status,
      reason: typeof item.reason === 'string' && item.reason ? item.reason : null,
      reasons: isReasons(item.reasons) ? item.reasons : null,
      title: typeof item.title === 'string' ? item.title : null,
      mode: (item.mode as ScenarioStatus['mode']) ?? null,
    }
    status.value = status.value.map((x, j) => (j === k ? next : x))
  }

  /** A step of the run an entry names: the entry's state follows it (for a run viewed elsewhere). */
  function stepState(item: WsItem): void {
    const k = status.value.findIndex((e) => e.id === item.scenario && e.run === item.run)
    if (k < 0 || !('state' in item)) return
    const state = typeof item.state === 'string' ? item.state : null
    if (status.value[k].state === state) return
    status.value = status.value.map((x, j) => (j === k ? { ...x, state } : x))
  }

  function receive(item: WsItem): void {
    lastUpdateAt.value = Date.now()
    switch (item.type) {
      case 'snapshot':
        status.value = (item.status as ScenarioStatus[]) ?? []
        pending.value = (item.pending as number) ?? 0
        live.value = (item.live as Record<string, LiveState>) ?? {}
        setState('online')
        void refreshHealth()
        break
      case 'scenarios': // one was added, or may act now: the list as a snapshot has it
        status.value = (item.status as ScenarioStatus[]) ?? status.value
        live.value = (item.live as Record<string, LiveState>) ?? live.value
        break
      case 'step':
        lastStepAt.value = Date.now()
        stepState(item)
        break
      case 'run':
        patchStatus(item)
        break
      case 'pending':
        pending.value = (item.count as number) ?? 0
        break
      case 'live': {
        const { type: _t, scenario: id, ...rest } = item
        if (typeof id === 'string') live.value = { ...live.value, [id]: rest as unknown as LiveState }
        break
      }
      // 'ui_changed': the reload store waits for a quiet moment (its listener)
    }
    for (const h of handlers.get(item.type) ?? []) {
      try { h(item) } catch (e) { console.error(e) }
    }
  }

  function start(): void {
    if (handle) return
    handle = connectSocket({
      onMessage: receive,
      onClose: () => setState('offline'),
    })
    void refreshHealth()
    healthTimer = setInterval(() => { if (state.value === 'online') void refreshHealth() }, HEALTH_POLL_MS)
    window.addEventListener('focus', onFocus)
  }

  function stop(): void {
    handle?.close()
    handle = null
    healthSeq++
    clearInterval(healthTimer)
    window.removeEventListener('focus', onFocus)
  }

  function selectScenario(id: string | null): void {
    scenarioId.value = id
  }

  return {
    state, lastUpdateAt, lastStepAt, daemon, disk, versions, mismatch, offline, status, pending, live, foldedProg, foldedOth,
    on, start, stop, selectScenario, receive,
  }
})

