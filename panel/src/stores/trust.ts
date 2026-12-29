// Trusting a scenario that came from somewhere else. It is asked about once, in the bar over its
// graph (TrustBar), and until the author says yes nothing of it runs. Saying yes installs what its
// own nodes need first: that is one long request, answered when the packages are in. Ending it is a
// request of its own, and the long one then says it was cancelled. The work belongs to this store,
// one per scenario, so it goes on while another scenario is looked at. A page loaded again meanwhile
// asks again, and the engine joins that press to the install already going.
import { defineStore } from 'pinia'
import { computed, reactive, watch } from 'vue'
import { api, ApiError } from '../api/client'
import type { PackagesWhy, ScenarioStatus } from '../api/contract'
import { t } from '../i18n'
import { useAgent } from './agent'
import { useConnection } from './connection'
import { useInbox } from './inbox'
import { useMarks } from './marks'
import { useRun } from './run'
import { useScenarioFolder } from './scenarioFolder'
import { useToasts } from './toasts'

export interface Trusting {
  busy: boolean
  /** the install was asked to end, and has not said so yet */
  cancelling: boolean
  /** why its packages did not install the last time; null: they were not tried, or it was not that */
  why: PackagesWhy | null
  /** what the installer printed then */
  output: string[]
}
const NONE: Readonly<Trusting> = { busy: false, cancelling: false, why: null, output: [] }

/** why, from an answer the panel does not take for granted */
function whyOf(x: unknown): PackagesWhy {
  const w = (typeof x === 'object' && x !== null ? x : {}) as Partial<PackagesWhy>
  const kind = w.kind === 'not_found' || w.kind === 'offline' ? w.kind : 'other'
  return { kind, package: typeof w.package === 'string' && w.package ? w.package : null }
}

export const useTrust = defineStore('trust', () => {
  const conn = useConnection()
  const run = useRun()
  const work = reactive<Record<string, Trusting>>({})
  const at = (id: string): Readonly<Trusting> => work[id] ?? NONE
  const entry = (id: string | null | undefined) => conn.status.find((e) => e.id === id)
  /** it may not run: it came from somewhere else and was not trusted */
  const waits = (id: string | null | undefined) => entry(id)?.trusted === false
  /** the scenario on screen while it waits to be trusted */
  const asked = computed<ScenarioStatus | null>(() => {
    const e = entry(run.doc?.scenario.id)
    return e?.trusted === false ? e : null
  })

  // what was tried goes with its scenario
  watch(
    () => conn.status,
    (all) => {
      for (const id of Object.keys(work)) if (!all.some((e) => e.id === id)) delete work[id]
    },
  )

  async function trust(id: string): Promise<void> {
    if (at(id).busy || conn.offline) return
    work[id] = { busy: true, cancelling: false, why: null, output: [] }
    let next: Trusting = { ...NONE }
    try {
      await api.trust(id)
      // the list says so in a moment: the question does not come back for that moment
      conn.status = conn.status.map((e) => (e.id === id ? { ...e, trusted: true } : e))
    } catch (e) {
      const code = e instanceof ApiError ? e.code : null
      if (code === 'packages') {
        const { why, output } = (e as ApiError).data
        next = { ...next, why: whyOf(why), output: Array.isArray(output) ? output.map(String) : [] }
      } else if (code !== 'cancelled' && !(conn.offline && !(e instanceof ApiError)))
        useToasts().show(t('runs.keep.failed', { e: e instanceof Error ? e.message : String(e) }))
    }
    if (work[id]) work[id] = next
  }
  /** End the install: its own answer then says it was cancelled (or that it was done first). */
  async function cancel(id: string): Promise<void> {
    const w = work[id]
    if (!w?.busy || w.cancelling) return
    w.cancelling = true
    try {
      await api.cancelTrust(id)
    } catch {
      w.cancelling = false // not told: the install goes on, and still shows
    }
  }
  /** Delete it, from the bar: it is on screen, and the next scenario is shown in its place. */
  const remove = (id: string): Promise<boolean> => useScenarioFolder().remove(id, null)

  /** the last failure in the panel's words */
  function failure(id: string): string {
    const w = at(id).why
    if (w?.kind === 'not_found' && w.package) return t('trust.failed.not_found', { p: w.package })
    return t(w?.kind === 'offline' ? 'trust.failed.offline' : 'trust.failed.other')
  }

  /** where a scenario came from, as the author reads an address */
  const from = (id: string) => (entry(id)?.source ?? '').replace(/^(https?|ssh):\/\//, '')

  /** 請 AI 幫我看看: the question in the composer, not sent, once however often it is pressed. */
  function askAi(id: string): void {
    // it is about the scenario, not why a draft goes back
    useInbox().dropReturn()
    const agent = useAgent()
    const said = `${t('trust.askShort')}\n${t('trust.askWhere', { p: `scenarios/${id}/nodes/`, v: conn.live[id]?.live ?? '?', u: from(id) })}`
    if (!agent.text.includes(said)) agent.text = agent.text.trim() ? `${agent.text}\n${said}` : said
    agent.open = true
    agent.caretTo(null)
  }
  /** the bar's failure line, as a mark names it */
  const failRef = (id: string) => `install:${id}`
  /** 除錯 on a failed install, as on an incident: a mark on the failure and the reason in words, not
   * sent. What the installer printed goes with the mark. */
  function debug(id: string): void {
    useInbox().dropReturn()
    const agent = useAgent()
    const marks = useMarks()
    const target = { kind: 'dom' as const, ref: failRef(id), name: t('trust.failMark') }
    const said = t('trust.debugSay', { r: failure(id) })
    const output = [...at(id).output]
    if (marks.holds(target) && agent.text.includes(said)) {
      marks.carry(target, output)
      agent.open = true
      agent.caretTo(null)
    } else marks.say(target, (tok) => `${tok} ${said}`, undefined, output)
  }

  return { asked, at, waits, trust, cancel, remove, failure, from, failRef, askAi, debug }
})
