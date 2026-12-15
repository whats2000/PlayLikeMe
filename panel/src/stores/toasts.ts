// A toast from anywhere in the panel (go-live, a draft sent back): the canvas shows it in its one
// toast (CanvasToast), so the panel never has two toasts at once. `undo` is its action, labelled
// `label` (default Undo); a newer toast replaces the one on screen. A toast the author must act on
// (`stay`: a run that could not be loaded) stays until × or until what it says is resolved, when
// its sender `clear`s it; every other toast goes after its short time.
import { defineStore } from 'pinia'
import { shallowRef } from 'vue'

export interface Toast {
  text: string
  undo: (() => void) | null
  label: string
  /** stays until dismissed or cleared, rather than going after its time */
  stay: boolean
  /** tells a repeat of the same sentence from the one on screen */
  n: number
}

export const useToasts = defineStore('toasts', () => {
  const current = shallowRef<Toast | null>(null)
  let count = 0
  /** Show a toast; the number it answers is what `clear` takes. */
  function show(text: string, opts: { undo?: () => void; label?: string; stay?: boolean } = {}): number {
    const n = Math.max(count, current.value?.n ?? 0) + 1
    count = n
    current.value = { text, undo: opts.undo ?? null, label: opts.label ?? '', stay: opts.stay ?? false, n }
    return n
  }
  /** What toast `n` said is resolved: it goes, if it is still the one on screen. */
  function clear(n: number): void {
    if (current.value?.n === n) current.value = null
  }
  return { current, show, clear }
})
