// Reviewing a draft, change by change. Entering keeps where the author was (level, each level's
// view, the selection, the inspector open or not) and leaving puts all of it back. Each move goes
// to the change: the level it is on, the thing it changes selected, the inspector open on it; the
// canvas reads `nav` to frame it. Reviewing is optional and never holds anything back: going live
// works with changes unseen. A reload puts the review back where it was (sessionStorage), and a
// draft that leaves the waiting list (gone live or sent back elsewhere) ends it with a word.
import { defineStore } from 'pinia'
import { computed, ref, shallowRef, watch } from 'vue'
import { api } from '../api/client'
import type { DraftChanges, ReturnBody } from '../api/contract'
import { register } from '../domain/escStack'
import { loadSession, saveSession } from '../domain/session'
import { changesOn, cornerIsSettings, markOf, offCanvas, stepFrom, targetOf, tipLines, type MarkWord } from '../domain/review'
import { currentLocale, i18n, t } from '../i18n'
import { useCanvas, type Level, type SavedView } from './canvas'
import { useConnection } from './connection'
import { useLayout } from './layout'
import { useRun } from './run'
import { useSelection, type Ref } from './selection'
import { useToasts } from './toasts'
import { useVersions } from './versions'

interface Snapshot {
  level: Level
  views: Record<string, SavedView>
  items: Ref[]
  primary: Ref | null
  inspectorOpen: boolean
}

/** What the canvas should do now: frame the whole level, frame a change's thing (`ref` null: the
 * view stays), or put back the place kept on entering. `n` tells repeats apart. */
export type Nav =
  | { n: number; kind: 'fit' }
  | { n: number; kind: 'focus'; ref: Ref | null }
  | ({ n: number; kind: 'restore' } & Snapshot)

/** what a reload brings back */
interface Kept {
  scn: string
  n: number
  at: number
  seen: number[]
  saved: Snapshot | null
}
const isKept = (x: unknown): x is Kept => {
  const k = x as Kept
  return !!k && typeof k.scn === 'string' && typeof k.n === 'number' && typeof k.at === 'number' && Array.isArray(k.seen)
}
const KEEP = 'review'

const copyViews = (vs: Record<string, SavedView>): Record<string, SavedView> =>
  Object.fromEntries(Object.entries(vs).map(([k, v]) => [k, { offset: [v.offset[0], v.offset[1]], scale: v.scale }]))

export const useReview = defineStore('review', () => {
  const run = useRun()
  const canvas = useCanvas()
  const sel = useSelection()
  const layout = useLayout()
  const toasts = useToasts()
  const versions = useVersions()
  const conn = useConnection()

  /** the draft reviewed (its number) and what it changes */
  const number = ref<number | null>(null)
  const draft = shallowRef<DraftChanges | null>(null)
  const active = computed(() => draft.value !== null)
  const changes = computed(() => draft.value?.changes ?? [])
  /** the change shown: an index in `changes`, -1 before the first */
  const at = ref(-1)
  const seen = ref(new Set<number>())
  const allSeen = computed(() => changes.value.length > 0 && seen.value.size >= changes.value.length)
  /** changes with no node on the canvas: the corner mark carries them */
  const corner = computed(() => offCanvas(changes.value))
  /** the corner mark's words: scenario settings, or other changes (a new state, a new any-time event) */
  const cornerText = computed(() =>
    t(cornerIsSettings(corner.value, changes.value) ? 'rv.corner' : 'rv.otherPill', { n: corner.value.length }, corner.value.length))
  const nav = shallowRef<Nav | null>(null)
  let saved: Snapshot | null = null
  let navN = 0
  let readSeq = 0
  const say = (n: Nav extends infer N ? (N extends unknown ? Omit<N, 'n'> : never) : never) => (nav.value = { ...n, n: ++navN } as Nav)

  async function read(id: string, n: number): Promise<DraftChanges | null> {
    const seq = ++readSeq
    try {
      const d = await api.draftChanges(id, n, currentLocale())
      if (seq !== readSeq) return null
      versions.detail[n] = d
      return d
    } catch (e) {
      if (seq === readSeq) toasts.show(t('rv.loadFailed', { e: e instanceof Error ? e.message : String(e) }))
      return null
    }
  }

  /** Review draft `n`. From another review, the place kept on first entering stays the one to go
   * back to. */
  async function enter(n: number): Promise<void> {
    const id = run.doc?.scenario.id
    if (!id || (active.value && number.value === n)) return // already under review: keep the place
    const d = await read(id, n)
    if (!d) return
    if (!saved)
      saved = {
        level: { ...canvas.level },
        views: copyViews(canvas.views),
        items: [...sel.items],
        primary: sel.primary,
        inspectorOpen: layout.inspectorOpen,
      }
    number.value = n
    draft.value = d
    at.value = -1
    seen.value = new Set()
    layout.open()
    layout.flash()
    say({ kind: 'fit' })
    // a draft never verified is verified on entering (only recorded frames are replayed)
    if (!d.verify && !versions.verifying.has(n)) void versions.verify(n)
  }

  /** Show change `i`: its level, its thing selected, the inspector open on it. */
  function go(i: number): void {
    const c = changes.value[i]
    const s = run.doc?.scenario
    if (!c || !s) return
    at.value = i
    seen.value = new Set([...seen.value, i])
    const to = targetOf(c, s)
    if (to.level) canvas.level = to.level
    // a change with no node (a scenario setting) leaves nothing selected: the last one's ring goes
    if (to.ref) sel.set([to.ref], to.ref)
    else sel.set([], null)
    layout.open()
    layout.flash()
    say({ kind: 'focus', ref: to.ref })
  }
  const PAST = { end: 'rv.wrapNext', start: 'rv.wrapPrev', only: 'rv.onlyOne' } as const
  function move(dir: 1 | -1): void {
    const step = stepFrom(at.value, changes.value.length, dir)
    if (!step) return
    if (step.past !== 'only') go(step.to)
    if (step.past) toasts.show(t(PAST[step.past]))
  }
  const next = () => move(1)
  const prev = () => move(-1)

  /** Back to where the author was before reviewing, exactly. */
  function leave(): void {
    readSeq++
    if (!draft.value) return
    const s = saved
    draft.value = null
    number.value = null
    at.value = -1
    seen.value = new Set()
    saved = null
    if (!s) return
    canvas.level = { ...s.level }
    for (const k of Object.keys(canvas.views)) delete canvas.views[k]
    Object.assign(canvas.views, copyViews(s.views))
    sel.set([...s.items], s.primary)
    layout.inspectorOpen = s.inspectorOpen
    say({ kind: 'restore', ...s, views: copyViews(s.views) })
  }

  /** the changes (indices) a thing on the canvas carries; `inner` (level 2): an event only its own */
  const marksOn = (r: Ref, inner = false): number[] => (active.value ? changesOn(r, changes.value, inner) : [])
  /** its mark: changed, new, removed, or none */
  const markFor = (r: Ref, inner = false): MarkWord | null => markOf(marksOn(r, inner), changes.value)
  /** its mark's label: the word and how many changes it carries */
  function markText(r: Ref, inner = false): string {
    const on = marksOn(r, inner)
    const w = markOf(on, changes.value)
    return w ? t(w === 'new' ? 'rv.markNew' : w === 'removed' ? 'rv.markRemoved' : 'rv.markChanged', { n: on.length }) : ''
  }
  /** its mark's tip: the draft, how many changes are here, each before → after; '' with none */
  function tipFor(r: Ref, inner = false): string {
    const on = marksOn(r, inner)
    if (!on.length) return ''
    const lines = tipLines(on.map((i) => changes.value[i]), t('rv.none')).join('\n')
    return t('rv.markTip', { d: number.value, k: on.length, lines }, on.length)
  }
  // the changes are worded in the panel's language: a switch reads them again, in place
  watch(
    () => i18n.global.locale.value,
    async () => {
      const id = run.doc?.scenario.id
      const n = number.value
      if (!id || n === null || !draft.value) return
      const d = await read(id, n)
      if (d && number.value === n && draft.value) draft.value = d
    },
  )

  // what verifying (or another read) learns about the draft shows in place
  watch(
    () => (number.value === null ? undefined : versions.detail[number.value]),
    (d) => {
      if (d && draft.value && d.draft === number.value && d !== draft.value) draft.value = d
    },
  )
  /** a draft changed on the daemon (verified, edited, decided): its changes are read again in place */
  async function reread(): Promise<void> {
    const id = run.doc?.scenario.id
    const n = number.value
    if (!id || n === null || !draft.value) return
    const d = await read(id, n)
    if (d && number.value === n && draft.value) draft.value = d
  }
  conn.on('pending', () => void reread())
  conn.on('live', () => void reread())

  // ---- going live and sending back from the review: the review stays until the action is done ----
  /** the draft whose go-live or send-back this review started: its leaving the list is no news */
  let acting: number | null = null
  async function decide(how: 'live' | 'drop', n: number | null = number.value, note = '', sent: ReturnBody = {}, again?: () => unknown): Promise<boolean> {
    if (n === null) return false
    acting = n
    try {
      const ok = how === 'live' ? await versions.goLive(n) : await versions.reject(n, note, sent, again)
      if (ok && number.value === n) leave()
      return ok
    } finally {
      acting = null
    }
  }
  // a draft that leaves the waiting list elsewhere (gone live, sent back) ends its review
  watch(
    () => versions.drafts,
    (ds) => {
      const n = number.value
      if (n === null || !draft.value || acting === n || versions.pend?.n === n) return
      if (!ds.some((d) => d.n === n)) {
        toasts.show(t('rv.gone'))
        leave()
      }
    },
  )

  // ---- a reload puts the review back ----
  watch([number, at, seen], () => {
    const scn = run.doc?.scenario.id
    saveSession(KEEP, number.value === null || !scn ? null : ({ scn, n: number.value, at: at.value, seen: [...seen.value], saved } satisfies Kept))
  }, { flush: 'sync' })
  let restoring = false
  async function restore(): Promise<void> {
    const k = loadSession(KEEP, isKept)
    const id = run.doc?.scenario.id
    if (!k || !id || k.scn !== id || active.value || restoring) return
    restoring = true
    try {
      await versions.refresh()
      if (!versions.drafts.some((d) => d.n === k.n)) return saveSession(KEEP, null)
      const d = await read(id, k.n)
      if (!d || active.value) return
      saved = k.saved
      number.value = k.n
      draft.value = d
      at.value = -1
      seen.value = new Set(k.seen.filter((i) => i >= 0 && i < d.changes.length))
      if (k.at >= 0 && k.at < d.changes.length) go(k.at)
      else say({ kind: 'fit' })
    } finally {
      restoring = false
    }
  }
  watch(() => run.doc?.scenario.id, (id) => id && void restore(), { immediate: true })

  register('review', () => active.value, leave)

  return { number, draft, active, changes, at, seen, allSeen, corner, cornerText, nav, enter, go, next, prev, leave, decide, restore, marksOn, markFor, markText, tipFor }
})
