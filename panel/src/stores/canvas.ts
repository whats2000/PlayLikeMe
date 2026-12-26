// What the canvas keeps for the author: the level shown, a view per level, where they put and how
// they sized nodes (per scenario), which groups they folded, and the minimap switch. All of it is
// a panel preference (localStorage `plm.`), never part of the scenario.
import { defineStore } from 'pinia'
import { computed, reactive, ref, shallowRef, watch } from 'vue'
import type { UiScenario } from '../api/contract'
import type { Ref } from './selection'
import * as prefs from '../domain/prefs'

export type Level = { kind: 'states' } | { kind: 'state'; id: string }
/** `states` for level 1, `state:<id>` for a state's level 2 */
export const levelKey = (l: Level) => (l.kind === 'states' ? 'states' : `state:${l.id}`)
/** what a feedback mark's goTo asks of the canvas once any change of level has played */
export interface Reveal {
  ref: Ref | null
  items: Ref[]
  primary: Ref | null
  showStep: boolean
  /** an area on the canvas (graph units) to pan to, when there is no ref */
  box?: readonly number[]
  n: number
}
export interface SavedView {
  offset: [number, number]
  scale: number
}
export interface Placed {
  pos: [number, number]
  size?: [number, number]
}

/** The smallest a state (`s:`) and an any-time lane (`e:`) can be sized. */
export const STATE_MIN: [number, number] = [150, 100]
export const LANE_MIN: [number, number] = [140, 30]
const minOf = (key: string) => (key.startsWith('e:') ? LANE_MIN : STATE_MIN)

const LAYOUT = 'canvas.layout'
const FOLDS = 'canvas.folds'
const MINI = 'canvas.minimap'
const L2LAYOUT = 'canvas.l2layout'

/** a stored entry: [x, y] or [x, y, w, h] */
type Entry = number[]
type Layouts = Record<string, Record<string, Entry>>

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)
const num = (x: unknown, lo: number, hi: number) => typeof x === 'number' && Number.isFinite(x) && x >= lo && x <= hi

/** One bad entry is dropped, the rest kept. */
function readLayouts(): Layouts {
  const raw = prefs.load<unknown>(LAYOUT, {}, (x): x is unknown => isObj(x))
  const out: Layouts = {}
  if (!isObj(raw)) return out
  for (const [scn, entries] of Object.entries(raw)) {
    if (!isObj(entries)) continue
    const keep: Record<string, Entry> = {}
    for (const [k, v] of Object.entries(entries)) {
      if (!Array.isArray(v) || !num(v[0], -1e5, 1e5) || !num(v[1], -1e5, 1e5)) continue
      keep[k] = v.length >= 4 && num(v[2], 20, 5000) && num(v[3], 20, 5000) ? [v[0], v[1], v[2], v[3]] : [v[0], v[1]]
    }
    out[scn] = keep
  }
  return out
}

/** level 2's offsets from its automatic layout: scenario → state → item key → [dx, dy] */
type L2Layouts = Record<string, Record<string, Record<string, [number, number]>>>
function readL2(): L2Layouts {
  const raw = prefs.load<unknown>(L2LAYOUT, {}, (x): x is unknown => isObj(x))
  const out: L2Layouts = {}
  if (!isObj(raw)) return out
  for (const [scn, states] of Object.entries(raw)) {
    if (!isObj(states)) continue
    out[scn] = {}
    for (const [sid, items] of Object.entries(states)) {
      if (!isObj(items)) continue
      const keep: Record<string, [number, number]> = {}
      for (const [k, v] of Object.entries(items)) if (Array.isArray(v) && num(v[0], -1e5, 1e5) && num(v[1], -1e5, 1e5)) keep[k] = [v[0], v[1]]
      out[scn][sid] = keep
    }
  }
  return out
}

function readFolds(): Record<string, boolean> {
  const raw = prefs.load<unknown>(FOLDS, {}, (x): x is unknown => isObj(x))
  const out: Record<string, boolean> = {}
  if (isObj(raw)) for (const [k, v] of Object.entries(raw)) if (typeof v === 'boolean') out[k] = v
  return out
}

/** The keys a scenario's level-1 nodes have: `s:<state>` and `e:<event>` (any-time lanes). */
export function nodeKeys(s: UiScenario): Set<string> {
  return new Set([...s.states.map((x) => `s:${x.id}`), ...[...s.global_events, ...s.on_unknown].map((e) => `e:${e.id}`)])
}

export const useCanvas = defineStore('canvas', () => {
  const level = ref<Level>({ kind: 'states' })
  const views = reactive<Record<string, SavedView>>({})
  const layouts = reactive<Layouts>(readLayouts())
  const folds = reactive<Record<string, boolean>>(readFolds())
  const l2 = reactive<L2Layouts>(readL2())
  /** a sentence for the canvas' toast (the event log's F8, for one); `n` tells repeats apart */
  const notice = shallowRef<{ text: string; n: number } | null>(null)
  function notify(text: string): void {
    notice.value = { text, n: (notice.value?.n ?? 0) + 1 }
  }
  const minimap = ref(prefs.load<boolean>(MINI, false, (x): x is boolean => typeof x === 'boolean'))

  const persist = () => prefs.save(LAYOUT, layouts)

  /** Saved places of the scenario's nodes; entries of nodes it no longer has are dropped. */
  function positions(s: UiScenario): Record<string, Placed> {
    const mine = layouts[s.id]
    if (!mine) return {}
    const keys = nodeKeys(s)
    let dropped = false
    const out: Record<string, Placed> = {}
    for (const [k, v] of Object.entries(mine)) {
      if (!keys.has(k)) {
        delete mine[k]
        dropped = true
        continue
      }
      const m = minOf(k)
      out[k] = v.length >= 4 ? { pos: [v[0], v[1]], size: [Math.max(m[0], v[2]), Math.max(m[1], v[3])] } : { pos: [v[0], v[1]] }
    }
    if (dropped) persist()
    return out
  }

  function savePosition(scenario: string, key: string, pos: [number, number], size?: [number, number]): void {
    const mine = (layouts[scenario] ??= {})
    const r = (x: number) => Math.round(x)
    mine[key] = size ? [r(pos[0]), r(pos[1]), r(size[0]), r(size[1])] : [r(pos[0]), r(pos[1])]
    persist()
  }

  /** Forget the scenario's places and sizes; returns them so a toast can undo. */
  function resetLayout(scenario: string): Record<string, Placed> {
    const old: Record<string, Placed> = {}
    for (const [k, v] of Object.entries(layouts[scenario] ?? {}))
      old[k] = v.length >= 4 ? { pos: [v[0], v[1]], size: [v[2], v[3]] } : { pos: [v[0], v[1]] }
    delete layouts[scenario]
    persist()
    return old
  }

  function restoreLayout(scenario: string, old: Record<string, Placed>): void {
    const mine: Record<string, Entry> = {}
    for (const [k, p] of Object.entries(old)) mine[k] = p.size ? [...p.pos, ...p.size] : [...p.pos]
    layouts[scenario] = mine
    persist()
  }

  /** Level 2 of a state: where the author dragged its nodes and groups, as offsets from the
   * automatic layout (a copy). */
  function l2Offsets(scenario: string, sid: string): Record<string, [number, number]> {
    const mine = l2[scenario]?.[sid] ?? {}
    return Object.fromEntries(Object.entries(mine).map(([k, v]) => [k, [v[0], v[1]] as [number, number]]))
  }
  /** Keep a state's level-2 offsets (rounded; zero offsets and an empty state are not kept). */
  function saveL2Offsets(scenario: string, sid: string, off: Record<string, readonly number[]>): void {
    const keep: Record<string, [number, number]> = {}
    for (const [k, v] of Object.entries(off)) {
      const r: [number, number] = [Math.round(v[0]), Math.round(v[1])]
      if (r[0] || r[1]) keep[k] = r
    }
    const mine = (l2[scenario] ??= {})
    if (Object.keys(keep).length) mine[sid] = keep
    else delete mine[sid]
    if (!Object.keys(mine).length) delete l2[scenario]
    prefs.save(L2LAYOUT, l2)
  }
  /** Forget a state's level-2 offsets; returns them so a toast can undo (saveL2Offsets). */
  function resetL2Layout(scenario: string, sid: string): Record<string, [number, number]> {
    const old = l2Offsets(scenario, sid)
    saveL2Offsets(scenario, sid, {})
    return old
  }

  /** The author's own fold of a group: true folded, false open, null when they never chose. */
  function foldOf(scenario: string, key: string): boolean | null {
    const v = folds[`${scenario}:${key}`]
    return v === undefined ? null : v
  }
  function setFold(scenario: string, key: string, v: boolean | null): void {
    if (v === null) delete folds[`${scenario}:${key}`]
    else folds[`${scenario}:${key}`] = v
    prefs.save(FOLDS, folds)
  }
  /** Forget the scenario's folds under `prefix` (default the level-1 groups, `g:`) other than
   * `keys` (groups it no longer has). Level 2 prunes its own (`l2:<state>:`) when it is built. */
  function keepFolds(scenario: string, keys: string[], prefix = 'g:'): void {
    const keep = new Set(keys.map((k) => `${scenario}:${k}`))
    drop(Object.keys(folds).filter((k) => k.startsWith(`${scenario}:${prefix}`) && !keep.has(k)))
  }
  /** Forget the level-2 folds (`l2:<state>:`) and offsets of states the scenario no longer has. */
  function keepStates(scenario: string, states: string[]): void {
    const live = states.map((s) => `${scenario}:l2:${s}:`)
    drop(Object.keys(folds).filter((k) => k.startsWith(`${scenario}:l2:`) && !live.some((p) => k.startsWith(p))))
    const mine = l2[scenario]
    const gone = mine ? Object.keys(mine).filter((sid) => !states.includes(sid)) : []
    if (gone.length) {
      for (const sid of gone) delete mine![sid]
      prefs.save(L2LAYOUT, l2)
    }
  }
  function drop(keys: string[]): void {
    if (!keys.length) return
    for (const k of keys) delete folds[k]
    prefs.save(FOLDS, folds)
  }
  /** `scenario:key` of every group the author folded */
  const collapsed = computed(() => new Set(Object.keys(folds).filter((k) => folds[k])))

  watch(minimap, (v) => prefs.save(MINI, v), { flush: 'sync' })

  /** Open a state's event wiring (level 2); only from level 1. */
  function enterState(id: string): void {
    if (level.value.kind !== 'states') return
    level.value = { kind: 'state', id }
  }
  /** Back up to the state graph. */
  function leave(): void {
    if (level.value.kind === 'states') return
    level.value = { kind: 'states' }
  }
  /** Each level keeps its own view for the session (not stored: a fresh page fits again), the one
   * the author moved to: a level left fitted (`moved` false) keeps none and fits again (the demo's) */
  function saveView(l: Level, v: SavedView, moved = true): void {
    if (!moved) {
      delete views[levelKey(l)]
      return
    }
    views[levelKey(l)] = { offset: [v.offset[0], v.offset[1]], scale: v.scale }
  }
  function viewOf(l: Level): SavedView | null {
    return views[levelKey(l)] ?? null
  }

  /** a thing to bring into view (a feedback mark's goTo): the canvas opens what hides it and pans
   * to it once any level change has played; `n` tells repeats apart */
  const reveal = shallowRef<Reveal | null>(null)
  /** `ref`: the thing to select and pan to; with none, the selection (and level 2's shown step) to
   * put back */
  function revealRef(ref: Ref | null, back: { items: Ref[]; primary: Ref | null; showStep: boolean; box?: readonly number[] } = { items: ref ? [ref] : [], primary: ref, showStep: false }): void {
    reveal.value = { ref, ...back, n: (reveal.value?.n ?? 0) + 1 }
  }

  /** the view moved by (dx, dy) client px (a marked thing brought out from under the composer the
   * author placed); `n` tells repeats apart */
  const pan = shallowRef<{ dx: number; dy: number; n: number } | null>(null)
  function panBy(dx: number, dy: number): void {
    pan.value = { dx, dy, n: (pan.value?.n ?? 0) + 1 }
  }

  /** a resize's refit is due or playing (the view, and every mark on it, is about to move):
   * `refitted` counts the refits done, so what is placed against the marks places once, after */
  const refitting = ref(false)
  const refitted = ref(0)
  function refitStart(): void {
    refitting.value = true
  }
  function refitEnd(): void {
    if (!refitting.value) return
    refitting.value = false
    refitted.value++
  }

  /** an editing control outside the canvas was used (the inspector's locked pen): the canvas
   * shows its one view-only note */
  const refused = ref(0)
  function refuse(): void {
    refused.value++
  }

  return { notice, notify, level, views, minimap, enterState, leave, saveView, viewOf, positions, savePosition, resetLayout, restoreLayout, l2Offsets, saveL2Offsets, resetL2Layout, foldOf, setFold, keepFolds, keepStates, collapsed, refused, refuse, reveal, revealRef, pan, panBy, refitting, refitted, refitStart, refitEnd }
})
