// The agent's inbox as the composer shows it: everything the author handed over (handoffs, drafts
// sent back) and where each one is. The engine keeps it (GET /api/inbox) and says when it changes
// (the `inbox` socket item); nothing here marks an item read. 撤回 and 復原 go to the engine at
// once, and 重新編寫 copies an item into the composer, where sending makes a new item. The list can
// show only the scenario on screen (and items of none); what that hides is counted under it,
// and the badge counts every scenario. That choice is a preference of this computer (`plm.inboxOnlyHere`).
import { defineStore } from 'pinia'
import { computed, ref, shallowRef, watch } from 'vue'
import { api } from '../api/client'
import type { InboxItem } from '../api/contract'
import type { MarkTarget } from '../domain/markTarget'
import * as prefs from '../domain/prefs'
import { t } from '../i18n'
import { useAgent } from './agent'
import { useConnection, type WsItem } from './connection'
import { frameRefs, useMarks, type Kept } from './marks'
import { useRun } from './run'
import { useToasts } from './toasts'

const ONLY_HERE = 'inboxOnlyHere'

/** still waiting for the agent */
export const waits = (x: Pick<InboxItem, 'state'>): boolean => x.state === 'new' || x.state === 'read'

/** one of the composer's marks as a handoff's context carries it */
interface SentMark {
  n: number
  target: MarkTarget
}

/** an item being rewritten, and what the composer held before (it comes back) */
export interface Rewriting {
  id: number
  text: string
  incident: string | null
  kept: Kept[]
}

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
  const rewriting = shallowRef<Rewriting | null>(null)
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
      })),
    )
  }
  /** what the composer holds now, for a rewrite to set aside */
  function holding(): Omit<Rewriting, 'id'> {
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
  async function rewrite(id: number, typed?: { text: string; kept: Kept[]; incident?: string | null }): Promise<boolean> {
    const x = items.value.find((y) => y.id === id)
    if (!x) return false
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
    const r = rewriting.value
    if (!r) return
    rewriting.value = null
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
  /** the item a send now replaces: the one rewritten, while it still waits */
  const replacing = computed(() => {
    const id = rewriting.value?.id
    const x = id === undefined ? null : items.value.find((y) => y.id === id)
    return x && waits(x) ? x.id : null
  })

  return {
    items, count, listening, view, openId, current, waiting, rest, rewriting, replacing, onlyHere, shownWaiting, shownRest, elsewhere, elsewhereWaiting,
    refresh, start, show, back, withdraw, restore, rewrite, putBack, cancelRewrite,
  }
})
