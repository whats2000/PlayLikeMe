// Toasts from anywhere in the panel (go-live, a draft sent back, a run that could not load): one
// stack above the timeline (ToastStack), several at once, oldest on top. Each goes after TOAST_MS
// unless it must be acted on (`stay`: until × or until its sender `clear`s it). `undo` is its
// action, labelled `label`; an action that returns a promise keeps its toast, the button busy
// (`busy` says what is happening), until the promise settles. `gone` runs when the toast leaves
// without its action (its time is up, or ×): what the toast still let the author undo is then done.
import { defineStore } from 'pinia'
import { computed, shallowRef } from 'vue'

/** how long a toast stays (the approved demo's) */
export const TOAST_MS = 6000

export interface Toast {
  text: string
  undo: (() => unknown) | null
  label: string
  /** what the action is doing while its promise is out */
  busy: string
  /** stays until dismissed or cleared, rather than going after its time */
  stay: boolean
  /** its action is running: it stays until that ends */
  working: boolean
  /** tells a repeat of the same sentence from the one on screen */
  n: number
  /** runs when it leaves without its action having been taken */
  gone: (() => unknown) | null
}

export const useToasts = defineStore('toasts', () => {
  const items = shallowRef<Toast[]>([])
  /** the newest toast on screen */
  const latest = computed(() => items.value.at(-1) ?? null)
  let count = 0
  const timers = new Map<number, ReturnType<typeof setTimeout>>()

  function drop(n: number, acted = false): void {
    clearTimeout(timers.get(n))
    timers.delete(n)
    const x = items.value.find((y) => y.n === n)
    items.value = items.value.filter((y) => y.n !== n)
    if (x?.gone && !acted) x.gone()
  }
  /** Show a toast; the number it answers is what `clear` takes. */
  function show(text: string, opts: { undo?: () => unknown; label?: string; busy?: string; stay?: boolean; gone?: () => unknown } = {}): number {
    const n = ++count
    const x: Toast = { text, undo: opts.undo ?? null, label: opts.label ?? '', busy: opts.busy ?? '', stay: opts.stay ?? false, working: false, n, gone: opts.gone ?? null }
    items.value = [...items.value, x]
    if (!x.stay) timers.set(n, setTimeout(() => { if (!items.value.find((y) => y.n === n)?.working) drop(n) }, TOAST_MS))
    return n
  }
  /** What toast `n` said is resolved (or × was pressed): it goes. */
  function clear(n: number): void {
    drop(n)
  }
  /** Toast `n`'s action: done at once, or busy until its promise settles. */
  function act(n: number): void {
    const x = items.value.find((y) => y.n === n)
    if (!x?.undo || x.working) return
    const r = x.undo()
    if (!(r instanceof Promise)) return drop(n, true)
    items.value = items.value.map((y) => (y.n === n ? { ...y, working: true } : y))
    void r.catch(() => {}).finally(() => drop(n, true))
  }
  return { items, latest, show, clear, act }
})
