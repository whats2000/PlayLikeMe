// What is kept of the recorded frames (Settings > Advanced) and what they take now. A change
// applies at once on screen and is written 300 ms after the last one (a slider drag is one write,
// not one per step); there is no Apply. The usage comes from the engine: read when Advanced opens
// and on each connect, then from its `frames.usage` items (after each sweep and each Clear now).
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { api } from '../api/client'
import type { FrameSettings, FrameUsage } from '../api/contract'
import { useConnection } from './connection'

/** the engine counts a GB as 10^9 bytes, as the setting does */
export const GB = 1_000_000_000
export const SAVE_MS = 300
/** the limit a switched-on storage limit starts at, before the author has set one */
export const LIMIT_START_GB = 100

export const DEFAULTS: FrameSettings = { keep_by: 'time', keep_minutes: 5, keep_count: 300, limit_gb: null, per_screen: 20, runs_keep: 3, inbox_keep_days: 7 }

/** bytes as GB, one decimal below 100 */
export const gb = (bytes: number): string => {
  const n = bytes / GB
  return n >= 100 ? Math.round(n).toString() : n.toFixed(1)
}

export const useFrameKeep = defineStore('frameKeep', () => {
  const conn = useConnection()
  const settings = ref<FrameSettings>({ ...DEFAULTS })
  const usage = ref<FrameUsage | null>(null)
  /** the limit last set, kept while the limit is off so switching it on again brings it back */
  const lastLimit = ref(LIMIT_START_GB)
  /** the disk row folded into the dot (memory only, as the other rows) */
  const folded = ref(false)
  /** Advanced asked for from elsewhere (the disk row's 整理): the settings menu opens it */
  const openAsked = ref(0)

  let pending: Partial<FrameSettings> = {}
  let timer: ReturnType<typeof setTimeout> | undefined
  let writes = 0
  let waiting: { resolve: () => void; reject: (e: unknown) => void }[] = []

  function take(s: FrameSettings): void {
    settings.value = s
    if (s.limit_gb != null) lastLimit.value = s.limit_gb
  }

  async function refresh(): Promise<void> {
    const [s, u] = await Promise.allSettled([api.frameSettings(), api.frameUsage()])
    if (s.status === 'fulfilled' && !timer) take(s.value)
    if (u.status === 'fulfilled') usage.value = u.value
  }
  async function refreshUsage(): Promise<void> {
    try { usage.value = await api.frameUsage() } catch { /* the socket brings the next */ }
  }

  async function flush(): Promise<void> {
    timer = undefined
    const changes = pending
    pending = {}
    const n = ++writes
    try {
      const s = await api.setFrameSettings(changes)
      if (n === writes && !timer) take(s)
    } catch (e) {
      if (n === writes && !timer) await refresh()   // what the engine has, not what failed
      throw e
    }
  }
  /** Change settings now on screen; written after SAVE_MS of quiet. */
  function save(changes: Partial<FrameSettings>): Promise<void> {
    settings.value = { ...settings.value, ...changes }
    if (changes.limit_gb != null) lastLimit.value = changes.limit_gb
    pending = { ...pending, ...changes }
    clearTimeout(timer)
    timer = setTimeout(() => {
      const now = waiting.splice(0)
      void flush().then(() => now.forEach((w) => w.resolve()), (e) => now.forEach((w) => w.reject(e)))
    }, SAVE_MS)
    return new Promise((resolve, reject) => waiting.push({ resolve, reject }))
  }
  /** the storage limit on (at the last one set) or off */
  const limitOn = computed(() => settings.value.limit_gb != null)
  const setLimitOn = (on: boolean) => save({ limit_gb: on ? lastLimit.value : null })

  /** Delete every ordinary frame now; the bytes freed. */
  async function clear(): Promise<number> {
    const { freed } = await api.clearFrames()
    await refreshUsage()
    return freed
  }

  /** what Clear now would free */
  const clearable = computed(() => (usage.value ? Math.max(0, usage.value.used - usage.value.protected) : 0))
  /** the frames are past the limit set */
  const over = computed(() => !!usage.value && settings.value.limit_gb != null && usage.value.used > settings.value.limit_gb * GB)
  /** the disk has under 10 % free */
  const diskLow = computed(() => !!usage.value && usage.value.total > 0 && usage.value.free / usage.value.total < 0.1)
  /** the disk row: the disk is nearly full, or the frames near the limit the author set */
  const warn = computed(() =>
    diskLow.value || (!!usage.value && settings.value.limit_gb != null && usage.value.used >= 0.9 * settings.value.limit_gb * GB))
  const freePct = computed(() => (usage.value && usage.value.total > 0 ? Math.round((usage.value.free / usage.value.total) * 100) : 100))

  conn.on('frames.usage', (item) => {
    const { type: _t, ...u } = item
    usage.value = u as unknown as FrameUsage
  })
  conn.on('snapshot', () => void refresh())

  return { settings, usage, lastLimit, folded, openAsked, limitOn, clearable, over, diskLow, warn, freePct, refresh, refreshUsage, save, setLimitOn, clear }
})
