// The folder of scenarios, from the scenario list: shown in the file manager, read again, and a
// scenario deleted from it. Deleting asks nothing: a toast undoes it, and the recycle bin has it
// after that. The daemon has the last word; what is judged here keeps a control from being pressed
// in vain.
import { defineStore } from 'pinia'
import { ref } from 'vue'
import { api, ApiError } from '../api/client'
import { i18n } from '../i18n'
import { useConnection } from './connection'
import { HOSTED } from './run'
import { useToasts } from './toasts'

/** the daemon's codes the panel has words for (`runs.keep.err`) */
const WORDED = ['inUse', 'running', 'taken', 'gone']

export const useScenarioFolder = defineStore('scenarioFolder', () => {
  const conn = useConnection()
  const toasts = useToasts()
  const t = i18n.global.t
  const rereading = ref(false)
  /** the scenario being deleted */
  const deleting = ref<string | null>(null)

  function say(e: unknown): void {
    const code = e instanceof ApiError ? e.code : null
    if (code && WORDED.includes(code)) toasts.show(t(`runs.keep.err.${code}`, { s: (e as ApiError).scenario ?? '' }))
    else toasts.show(t('runs.keep.failed', { e: e instanceof Error ? e.message : String(e) }))
  }

  /** The list comes over the socket. `quiet`: nobody asked for it, so a failure is not said. */
  async function reread(quiet = false): Promise<void> {
    if (rereading.value || conn.offline) return
    rereading.value = true
    try {
      await api.rereadScenarios()
    } catch (e) {
      if (!quiet) say(e)
    } finally {
      rereading.value = false
    }
  }
  async function show(): Promise<void> {
    if (!conn.offline) await api.openScenarios().catch(say)
  }

  /** why `id` cannot be deleted now, as a key under `runs.keep`: it runs, or it is on screen */
  function kept(id: string, viewed: string | null): 'delRunning' | 'delViewed' | null {
    if (HOSTED.includes(conn.status.find((e) => e.id === id)?.run_status ?? '')) return 'delRunning'
    return id === viewed ? 'delViewed' : null
  }
  /** Delete it, and offer to undo that; false when it stays. */
  async function remove(id: string, viewed: string | null): Promise<boolean> {
    if (deleting.value || conn.offline || kept(id, viewed)) return false
    deleting.value = id
    try {
      await api.deleteScenario(id)
    } catch (e) {
      say(e)
      return false
    } finally {
      deleting.value = null
    }
    toasts.show(t('runs.keep.deleted', { s: id }), {
      label: t('runs.keep.undo'),
      busy: t('runs.keep.undoing'),
      undo: () => api.undeleteScenario(id).catch(say),
    })
    return true
  }

  return { rereading, deleting, reread, show, kept, remove }
})
