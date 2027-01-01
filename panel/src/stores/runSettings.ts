// The run settings this computer sets above the scenario's (`/api/scenarios/{id}/run-settings`): how
// long a run waits for the person at the computer, for a new picture and on an unknown screen. The start
// box sets them, and every handoff says the ones that differ. Reads and saves go one after another: each
// answer is all three. A change shows at once; one the engine did not keep goes back to what it has.
import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { api, ApiError } from '../api/client'
import type { RunSettings, RunSettingsPlan } from '../api/contract'
import { RUN_SETTINGS, type RunSettingKey } from '../domain/runSettings'
import { useRun } from './run'

/** what the pause comes back on at when nothing was set before */
const PAUSE_START_MS = 60_000

export const useRunSettings = defineStore('runSettings', () => {
  const run = useRun()
  const scenario = computed(() => run.doc?.scenario.id ?? null)
  /** what the engine has (null: not read, or it could not say) */
  const kept = ref<RunSettingsPlan | null>(null)
  /** changes on their way to it */
  const going = ref<Partial<RunSettings>>({})
  const plan = computed<RunSettingsPlan | null>(() => kept.value && { ...kept.value, ...going.value })
  /** the last change that could not be kept, as i18n key and arguments */
  const error = ref<{ key: string; args: Record<string, string | number> } | null>(null)
  /** the pause last set, kept while it is off so switching it on again brings it back */
  const lastPause = ref(PAUSE_START_MS)
  let queue: Promise<void> = Promise.resolve()

  const differing = computed<RunSettingKey[]>(() => {
    const p = plan.value
    return p ? RUN_SETTINGS.filter((s) => p[s.key] !== p.default[s.key]).map((s) => s.key) : []
  })

  function take(p: RunSettingsPlan): void {
    kept.value = p
    const pause = p.resume_after_idle_ms || p.default.resume_after_idle_ms
    if (pause) lastPause.value = pause
  }
  function forget(): void {
    kept.value = null
    going.value = {}
    error.value = null
    lastPause.value = PAUSE_START_MS
  }
  watch(scenario, forget) // they were the other scenario's

  /** Read them as they are now, best effort; never rejects. */
  function know(): Promise<void> {
    const id = scenario.value
    return (queue = queue.then(async () => {
      if (!id || scenario.value !== id) return
      try {
        const p = await api.runSettings(id)
        if (scenario.value === id) take(p)
      } catch {
        /* the box shows none then; a run still starts, with what the engine has */
      }
    }))
  }

  /** Set one for this computer; the scenario's own value is forgotten again, so a later change of it
   * is followed. True when the engine kept it; if not, `error` says why. */
  function save(key: RunSettingKey, ms: number): Promise<boolean> {
    const id = scenario.value
    const p = plan.value
    if (!id || !p) return Promise.resolve(false)
    error.value = null
    going.value = { ...going.value, [key]: ms }
    if (key === 'resume_after_idle_ms' && ms) lastPause.value = ms
    const done = queue.then(async () => {
      try {
        const now = await api.setRunSettings(id, { [key]: ms === p.default[key] ? null : ms })
        if (scenario.value === id) kept.value = now
        return true
      } catch (e) {
        if (scenario.value === id) {
          error.value = e instanceof ApiError ? { key: 'start.plan.failed', args: { e: e.message } } : { key: 'start.port.offline', args: {} }
        }
        return false
      } finally {
        // a later change of the same one is still on its way: that one is shown
        if (scenario.value === id && going.value[key] === ms) {
          const { [key]: _done, ...rest } = going.value
          going.value = rest
        }
      }
    })
    queue = done.then(() => {})
    return done
  }

  /** a change is on its way */
  const saving = computed(() => Object.keys(going.value).length > 0)
  /** Wait for what is on its way; false when one could not be kept. */
  async function settled(): Promise<boolean> {
    await queue
    return !error.value
  }
  const clearError = (): void => void (error.value = null)

  return { plan, differing, lastPause, error, saving, know, save, settled, clearError }
})
