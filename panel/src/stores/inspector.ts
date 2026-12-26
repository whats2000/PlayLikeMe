// What the inspector keeps while its content changes: the rule the author opened, the condition
// whose evidence they asked for, the frame viewer's zoom (kept across steps), and the header line
// the view shows under the selection's name.
import { defineStore } from 'pinia'
import { ref, shallowRef } from 'vue'
import type { FView } from '../domain/frameView'

/** the kind of thing the inspector shows, drawn as an icon before its name */
export type HeadIcon = 'state' | 'event' | 'node' | 'alert' | 'clock' | 'step' | 'review'

export interface Head {
  icon?: HeadIcon
  /** the heading when nothing is selected (the step) */
  title?: string
  /** the line beside the heading: a verdict, a dwell, where the step is */
  sub?: string
  /** the time, kept readable at the line's end: `sub` is then only the part that gives way before it */
  time?: string
  /** a shorter `sub`, for a narrow header */
  short?: string
  /** a longer reason, in the line's tooltip */
  tip?: string
  /** the line warns (an unknown screen) */
  warn?: boolean
}

export const useInspector = defineStore('inspector', () => {
  /** the rule open in the list: undefined = the featured one (what fired); null = all closed */
  const pick = ref<string | null | undefined>(undefined)
  /** the condition whose evidence is open (its index in the open rule), else null */
  const evidence = ref<number | null>(null)
  /** the incident report is out (beside the inspector, over it, or in its place); it belongs to the step shown, so any move away shuts it */
  const flyOpen = ref(false)
  /** it covers the whole work area (its ⤢); each time it opens it starts at its own size */
  const flyMax = ref(false)
  /** how much of the canvas it takes while it is out next to the inspector, px (0: shut, or over the inspector) */
  const flySpan = ref(0)
  /** the frame viewer's view; null = fitted (it fits again when the frame or its size changes) */
  const view = ref<FView | null>(null)
  const head = ref<Head>({})
  /** the action pointed at in the list (its `Op.key`): its mark on the frame lights up */
  const opHot = ref<string | null>(null)
  /** the marks of what a step did show on its frame: for every step, until the panel reloads */
  const opsOn = ref(true)
  /** the frame viewer's view moved by (dx, dy) client px (a marked box brought out from under the
   * composer the author placed); `n` tells repeats apart */
  const shift = shallowRef<{ dx: number; dy: number; n: number } | null>(null)
  function shiftBy(dx: number, dy: number): void {
    shift.value = { dx, dy, n: (shift.value?.n ?? 0) + 1 }
  }

  /** A new step or a new selection: the open rule goes back to the one that decided. */
  function reset(): void {
    pick.value = undefined
    evidence.value = null
  }

  return { opHot, opsOn, pick, evidence, view, head, reset, shift, shiftBy, flyOpen, flyMax, flySpan }
})
