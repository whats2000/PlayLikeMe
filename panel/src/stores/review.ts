// Reviewing a draft, change by change. Entering keeps where the author was (level, each level's
// view, the selection, the inspector open or not) and leaving puts all of it back. Each move goes
// to the change: the level it is on, the thing it changes selected, the inspector open on it; the
// canvas reads `nav` to frame it. Reviewing is optional and never holds anything back: going live
// works with changes unseen.
import { defineStore } from 'pinia'
import { computed, ref, shallowRef, watch } from 'vue'
import { api } from '../api/client'
import type { DraftChanges } from '../api/contract'
import { register } from '../domain/escStack'
import { changesOn, markOf, offCanvas, stepFrom, targetOf, tipLines } from '../domain/review'
import { currentLocale, i18n, t } from '../i18n'
import { useCanvas, type Level, type SavedView } from './canvas'
import { useLayout } from './layout'
import { useRun } from './run'
import { useSelection, type Ref } from './selection'
import { useToasts } from './toasts'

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

const copyViews = (vs: Record<string, SavedView>): Record<string, SavedView> =>
  Object.fromEntries(Object.entries(vs).map(([k, v]) => [k, { offset: [v.offset[0], v.offset[1]], scale: v.scale }]))

export const useReview = defineStore('review', () => {
  const run = useRun()
  const canvas = useCanvas()
  const sel = useSelection()
  const layout = useLayout()
  const toasts = useToasts()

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
  const nav = shallowRef<Nav | null>(null)
  let saved: Snapshot | null = null
  let navN = 0
  let readSeq = 0
  const say = (n: Nav extends infer N ? (N extends unknown ? Omit<N, 'n'> : never) : never) => (nav.value = { ...n, n: ++navN } as Nav)

  async function read(id: string, n: number): Promise<DraftChanges | null> {
    const seq = ++readSeq
    try {
      const d = await api.draftChanges(id, n, currentLocale())
      return seq === readSeq ? d : null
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
    if (to.ref) sel.set([to.ref], to.ref)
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
  /** its mark: changed, new, or none */
  const markFor = (r: Ref, inner = false): 'changed' | 'new' | null => markOf(marksOn(r, inner), changes.value)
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

  register('review', () => active.value, leave)

  return { number, draft, active, changes, at, seen, allSeen, corner, nav, enter, go, next, prev, leave, marksOn, markFor, tipFor }
})
