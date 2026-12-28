// The agent's inbox as the composer shows it: everything the author handed over (handoffs, drafts
// sent back) and where each one is. The engine keeps it (GET /api/inbox) and says when it changes
// (the `inbox` socket item); nothing here marks an item read. 撤回 and 復原 go to the engine at
// once, and 重新編寫 copies an item into the composer, where sending makes a new item. The list can
// show only the scenario on screen (and items of none); what that hides is counted under it,
// and the badge counts every scenario. Sending a draft back is written in the same composer
// (`returning`): what it held is set aside, as for a rewrite, and comes back after.
// That choice is a preference of this computer (`plm.inboxOnlyHere`).
import { defineStore } from 'pinia'
import { computed, ref, shallowRef, watch } from 'vue'
import { api } from '../api/client'
import type { InboxItem } from '../api/contract'
import type { MarkTarget } from '../domain/markTarget'
import * as prefs from '../domain/prefs'
import { loadSession } from '../domain/session'
import { t } from '../i18n'
import { useAgent } from './agent'
import { useConnection, type WsItem } from './connection'
import { frameRefs, useMarks, type Kept } from './marks'
import { useRun } from './run'
import { useToasts } from './toasts'
import { useVersions } from './versions'

const ONLY_HERE = 'inboxOnlyHere'

/** still waiting for the agent */
export const waits = (x: Pick<InboxItem, 'state'>): boolean => x.state === 'new' || x.state === 'read'

/** one of the composer's marks as a handoff's context carries it */
interface SentMark {
  n: number
  target: MarkTarget
  address?: string | null
  install?: string[]
}

/** the composer's own words and marks, set aside while an item or a draft has it (they come back) */
export interface Aside {
  text: string
  incident: string | null
  kept: Kept[]
}
/** an item being rewritten, and what the composer held before */
export interface Rewriting extends Aside {
  id: number
}
/** a draft being sent back: the composer holds why */
export interface Returning extends Aside {
  n: number
  scenario: string
  /** the composer was open before: it stays open when the sending back is dropped */
  open: boolean
}
/** the words and marks typed for a rewrite or a draft sent back */
interface Typed {
  text: string
  kept: Kept[]
  incident?: string | null
}
const isAside = (x: unknown): x is Aside =>
  typeof x === 'object' && x !== null && typeof (x as Aside).text === 'string' && Array.isArray((x as Aside).kept)

export const useInbox = defineStore('inbox', () => {
  const toasts = useToasts()
  const items = ref<InboxItem[]>([])
  /** how many wait, as the engine last said (the badge counts it before the list is read) */
  const count = ref(0)
  const listening = ref(false)
  /** what the composer shows: its words, the inbox list, or one item */
  const view = ref<'compose' | 'list' | 'item'>('compose')
  const openId = ref<number | null>(null)
  const current = computed(() => items.value.find((x) => x.id === openId.value) ?? null)
  /** the engine's order: what waits first, then the rest newest first */
  const waiting = computed(() => items.value.filter(waits))
  const rest = computed(() => items.value.filter((x) => !waits(x)))
  // (a reload keeps what the composer was for, and what it had set aside: saved by the agent store)
  const was = loadSession('compose', (x): x is { rewriting?: unknown; returning?: unknown } => typeof x === 'object' && x !== null)
  const rewriting = shallowRef<Rewriting | null>(
    isAside(was?.rewriting) && typeof (was.rewriting as Rewriting).id === 'number' ? (was.rewriting as Rewriting) : null,
  )
  const returning = shallowRef<Returning | null>(
    !rewriting.value && isAside(was?.returning) && typeof (was.returning as Returning).n === 'number' && typeof (was.returning as Returning).scenario === 'string'
      ? (was.returning as Returning)
      : null,
  )
  /** the composer's own words and marks, while something else has it */
  const aside = computed<Aside | null>(() => rewriting.value ?? returning.value)
  /** other words are the composer's own now (another run's draft) */
  function setAside(a: Aside): void {
    if (rewriting.value) rewriting.value = { ...rewriting.value, ...a }
    else if (returning.value) returning.value = { ...returning.value, ...a }
  }
  /** the list shows only the scenario on screen, and items about none (remembered on this computer) */
  const onlyHere = ref(prefs.load<boolean>(ONLY_HERE, false, (x): x is boolean => typeof x === 'boolean'))
  watch(onlyHere, (on) => prefs.save(ONLY_HERE, on))
  const here = computed(() => useRun().doc?.scenario.id ?? null)
  const shown = (x: InboxItem) => !onlyHere.value || x.scenario === null || x.scenario === here.value
  const shownWaiting = computed(() => waiting.value.filter(shown))
  const shownRest = computed(() => rest.value.filter(shown))
  /** what the list hides while it shows only this scenario, and how many of those wait: said under
   * it, so nothing is hidden silently */
  const elsewhereWaiting = computed(() => waiting.value.length - shownWaiting.value.length)
  const elsewhere = computed(() => elsewhereWaiting.value + rest.value.length - shownRest.value.length)

  let seq = 0
  /** read the list again; an answer older than one already applied is dropped */
  async function refresh(): Promise<void> {
    const mine = ++seq
    try {
      const got = await api.inbox()
      if (mine !== seq) return
      items.value = got.items
      count.value = got.waiting
      listening.value = got.listening
    } catch {
      /* offline: the socket's next snapshot reads it again */
    }
  }
  function told(x: unknown): void {
    if (typeof x !== 'object' || x === null) return
    const e = x as { waiting?: unknown; listening?: unknown }
    if (typeof e.waiting === 'number') count.value = e.waiting
    if (typeof e.listening === 'boolean') listening.value = e.listening
  }
  let started = false
  /** listen to the engine: a snapshot and every `inbox` item read the list again */
  function start(): void {
    if (started) return
    started = true
    const conn = useConnection()
    conn.on('snapshot', (it: WsItem) => {
      told(it.inbox)
      void refresh()
    })
    conn.on('inbox', (it: WsItem) => {
      told(it)
      void refresh()
    })
    void refresh()
  }

  function show(id: number): void {
    openId.value = id
    view.value = 'item'
  }
  /** one step back: a rewrite → its item; an item → the list → the words. False at the words. */
  function back(): boolean {
    if (view.value === 'compose' && rewriting.value) cancelRewrite()
    else if (view.value === 'compose' && returning.value) cancelReturn()
    else if (view.value === 'item') view.value = 'list'
    else if (view.value === 'list') view.value = 'compose'
    else return false
    return true
  }

  function failed(e: unknown): void {
    toasts.show(t('ib.failed', { e: e instanceof Error ? e.message : String(e) }))
  }
  /** 撤回: the agent may no longer act on it; the toast's 復原 puts it back as it was */
  async function withdraw(id: number): Promise<void> {
    try {
      await api.withdrawItem(id)
    } catch (e) {
      return failed(e)
    }
    items.value = items.value.map((x) => (x.id === id ? { ...x, state: 'withdrawn' } : x))
    void refresh()
    toasts.show(t('ib.withdrawn', { id }), { label: t('ag.undo'), undo: () => restore(id) })
  }
  /** 復原: a withdrawn item back to the agent as it was */
  async function restore(id: number): Promise<void> {
    try {
      await api.unwithdrawItem(id)
    } catch (e) {
      return failed(e)
    }
    await refresh()
  }

  /** an item's marks as the composer keeps them, each with its own picture when one came */
  async function keptOf(x: InboxItem): Promise<Kept[]> {
    const sent = ((x.context?.marks as SentMark[] | undefined) ?? []).filter((m) => m && typeof m.n === 'number' && m.target)
    const run = useRun()
    return Promise.all(
      sent.map(async (m): Promise<Kept> => ({
        n: m.n,
        target: m.target,
        place: {
          run: run.doc?.run?.id ?? null,
          seq: m.target.kind === 'frame' ? (m.target.step ?? null) : null,
          level: { kind: 'states' },
          inspector: false,
          log: false,
          items: [],
          primary: null,
          showStep: true,
        },
        thumb: x.pics.includes(m.n) ? await api.inboxPicData(x.id, m.n) : null,
        ...(Array.isArray(m.install) ? { install: m.install } : {}),
        ...(m.address !== undefined ? { sent: { scenario: x.scenario, address: m.address } } : {}),
      })),
    )
  }
  /** what the composer holds now, for a rewrite to set aside */
  function holding(): Aside {
    const agent = useAgent()
    return { text: agent.text, incident: agent.incident, kept: useMarks().kept.map((m) => ({ ...m })) }
  }
  /** put words and marks into the composer as its own draft */
  function fill(text: string, kept: Kept[], incident: string | null): void {
    const agent = useAgent()
    useMarks().swap(text, kept)
    agent.text = text
    agent.incident = incident
  }
  /** 重新編寫: any item's words and marks copied into the composer; what it held is set aside.
   * `typed` (the cancel toast's 復原, a rewrite's send taken back) is what was typed in the rewrite
   * before. False when the item is no longer kept. */
  async function rewrite(id: number, typed?: Typed): Promise<boolean> {
    const x = items.value.find((y) => y.id === id)
    if (!x) return false
    if (returning.value) dropReturn()
    const aside = rewriting.value ?? { id, ...holding() }
    const kept = typed?.kept ?? (await keptOf(x))
    // the frames its marks point at are kept while their run is, as a fresh mark's are
    const refs = [...frameRefs(kept.map((m) => m.target))]
    if (refs.length) api.keepFrames(refs).catch(() => {})
    rewriting.value = { ...aside, id }
    // an incident goes along only on the scenario on screen (the engine refuses another's)
    const incident = typed?.incident !== undefined ? typed.incident : x.incident && x.scenario === useRun().doc?.scenario.id ? x.incident : null
    fill(typed?.text ?? x.note, kept, incident)
    useAgent().open = true
    view.value = 'compose'
    return true
  }
  /** the set-aside words and marks back in the composer */
  function putBack(): void {
    const r = aside.value
    if (!r) return
    rewriting.value = null
    returning.value = null
    fill(r.text, r.kept, r.incident)
  }
  /** ← or Esc in a rewrite: nothing is sent, the item shows again; the toast's 復原 reopens it */
  function cancelRewrite(): void {
    const r = rewriting.value
    if (!r) return
    const typed = { text: useAgent().text, kept: useMarks().kept.map((m) => ({ ...m })) }
    putBack()
    show(r.id)
    toasts.show(t('ib.editDropped', { id: r.id }), { label: t('ag.undo'), undo: () => rewrite(r.id, typed) })
  }
  /** the trash: draft `n` of the scenario on screen goes back to the agent, and the composer is where
   * the author says why (nothing need be said). `typed`: what was written for it before (a toast's
   * 復原): with the version list open they wait for the trash, and the list stays. */
  function returnDraft(n: number, typed?: Typed): void {
    const agent = useAgent()
    const scenario = useRun().doc?.scenario.id
    if (!scenario) return
    const now = returning.value
    if (now?.n !== n || now.scenario !== scenario || typed) {
      const open = now?.open ?? agent.open
      if (now) dropReturn()
      else if (rewriting.value) dropRewrite()
      returning.value = { ...holding(), n, scenario, open }
      fill(typed?.text ?? '', typed?.kept ?? [], typed?.incident ?? null)
    }
    view.value = 'compose'
    if (!typed || !useVersions().listOpen) agent.open = true
  }
  /** what is typed in the composer now, to bring back later; null when there is nothing */
  function typedNow(): Typed | null {
    const h = holding()
    return h.text.trim() || h.kept.length ? h : null
  }
  /** the sending back ends with nothing sent: the composer's own words are back. What was written
   * for it comes back with the toast's 復原. */
  function dropReturn(): void {
    const r = returning.value
    if (!r) return
    const typed = typedNow()
    putBack()
    notReturned(r, typed)
  }
  /** another scenario is on screen: its own draft takes the composer (the agent store does that), and
   * the one sent back here is dropped with what was written for it */
  function leaveReturn(typed: Typed): void {
    const r = returning.value
    if (!r) return
    returning.value = null
    notReturned(r, typed.text.trim() || typed.kept.length ? typed : null)
  }
  function notReturned(r: Returning, typed: Typed | null): void {
    if (typed)
      toasts.show(t('ver.notReturned', { n: r.n }), {
        label: t('ag.undo'),
        undo: () => {
          if (useRun().doc?.scenario.id === r.scenario) returnDraft(r.n, typed)
        },
      })
  }
  /** a rewrite makes room for a draft to send back */
  function dropRewrite(): void {
    const r = rewriting.value
    if (!r) return
    const typed = holding()
    putBack()
    toasts.show(t('ib.editDropped', { id: r.id }), { label: t('ag.undo'), undo: () => rewrite(r.id, typed) })
  }
  /** ← or Esc while sending a draft back: the draft stays, the composer is as it was */
  function cancelReturn(): void {
    const r = returning.value
    if (!r) return
    dropReturn()
    useAgent().open = r.open
  }
  // the draft left the waiting list some other way (it went live, the agent replaced it): there is
  // nothing to send back
  watch(
    () => useVersions().drafts,
    (ds, before) => {
      const r = returning.value
      if (!r || useAgent().sending || r.scenario !== useRun().doc?.scenario.id) return
      if (!before.some((d) => d.n === r.n) || ds.some((d) => d.n === r.n)) return
      putBack()
      useAgent().open = false
      toasts.show(t('ver.returnGone', { n: r.n }))
    },
  )
  /** the item a send now replaces: the one rewritten, while it still waits */
  const replacing = computed(() => {
    const id = rewriting.value?.id
    const x = id === undefined ? null : items.value.find((y) => y.id === id)
    return x && waits(x) ? x.id : null
  })

  return {
    items, count, listening, view, openId, current, waiting, rest, rewriting, returning, aside, setAside, replacing, onlyHere, shownWaiting, shownRest, elsewhere, elsewhereWaiting,
    refresh, start, show, back, withdraw, restore, rewrite, putBack, cancelRewrite, returnDraft, dropReturn, leaveReturn, cancelReturn,
  }
})
