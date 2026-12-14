// A toast from anywhere in the panel (go-live, a draft sent back): the canvas shows it in its one
// toast (CanvasToast), so the panel never has two toasts at once. `undo` is its action, labelled
// `label` (default Undo); a newer toast replaces the one on screen.
import { defineStore } from 'pinia'
import { shallowRef } from 'vue'

export interface Toast {
  text: string
  undo: (() => void) | null
  label: string
  /** tells a repeat of the same sentence from the one on screen */
  n: number
}

export const useToasts = defineStore('toasts', () => {
  const current = shallowRef<Toast | null>(null)
  function show(text: string, opts: { undo?: () => void; label?: string } = {}): void {
    current.value = { text, undo: opts.undo ?? null, label: opts.label ?? '', n: (current.value?.n ?? 0) + 1 }
  }
  return { current, show }
})
