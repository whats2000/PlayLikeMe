// What the author selected on the canvas (and, later, in review and the log). The last item
// picked is the primary one: the inspector shows it and marks the others as "+N".
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { register } from '../domain/escStack'

export type Ref =
  | { kind: 'state'; id: string }
  /** `state` is '' for an event of the any-time lanes (global or unknown screen) */
  | { kind: 'event'; state: string; id: string }
  | { kind: 'node'; state: string; event: string; list: string; index: number }
  | { kind: 'change'; n: number }
  /** a group of level 2 that is no event: the values a state reads every step, or the Any time
   * section; the inspector lists its members. With `state` '' a fold group of level 1 (the Any
   * time lane, the states that may appear any time): only a feedback mark holds one */
  | { kind: 'group'; state: string; id: '@perceive' | '@any' | '@maybe' }

export function refKey(r: Ref): string {
  switch (r.kind) {
    case 'state':
      return `state:${r.id}`
    case 'event':
      return `event:${r.state}:${r.id}`
    case 'node':
      return `node:${r.state}:${r.event}:${r.list}:${r.index}`
    case 'change':
      return `change:${r.n}`
    case 'group':
      return `group:${r.state}:${r.id}`
  }
}

function focusInCanvas(): boolean {
  const el = typeof document !== 'undefined' ? document.activeElement : null
  return !!el?.closest?.('[data-region="canvas"]')
}

export const useSelection = defineStore('selection', () => {
  const items = ref<Ref[]>([])
  const primaryKey = ref<string | null>(null)
  /** inside a state a scrub shows the step while the selection keeps its ring; touching the selection again ends it */
  const showStep = ref(false)
  /** an incident's jump sets it: the step move that follows leaves nothing selected, so the inspector
   * shows that step itself (its alert, with the way into the incident), whatever screen it is on */
  const bare = ref(false)

  /** going to the step a picture is of sets it: the step move that follows leaves what is selected shown */
  const stay = ref(false)

  const primary = computed<Ref | null>(() => {
    const k = primaryKey.value
    return items.value.find((r) => refKey(r) === k) ?? items.value.at(-1) ?? null
  })

  /** Plain: the selection becomes `r`. Additive (Ctrl/Shift): `r` is added, or removed if it was in. */
  function select(r: Ref, additive: boolean): void {
    const k = refKey(r)
    showStep.value = false
    if (!additive) {
      items.value = [r]
      primaryKey.value = k
      return
    }
    if (items.value.some((x) => refKey(x) === k)) items.value = items.value.filter((x) => refKey(x) !== k)
    else {
      items.value = [...items.value, r]
      primaryKey.value = k
    }
  }

  /** Replace the whole selection (the canvas reports its own); `primary` names the last picked. */
  function set(rs: Ref[], primary?: Ref | null): void {
    items.value = rs
    showStep.value = false
    if (primary) primaryKey.value = refKey(primary)
  }

  function clear(): void {
    items.value = []
    primaryKey.value = null
    showStep.value = false
  }

  // Esc clears it only from inside the canvas region; elsewhere Esc goes on to the next layer
  register('selection', () => items.value.length > 0 && focusInCanvas(), clear)

  return { items, primary, showStep, bare, stay, select, set, clear }
})
