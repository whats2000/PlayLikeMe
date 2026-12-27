// What a run sees now, for the run's own view: asked again with each step and one at a time, so a slow
// answer is followed by the newest step and never by a queue. It comes from the engine's memory and
// stays in this page's: neither side saves it. Nothing is asked while no view shows it, nor while the
// page is hidden.
import { onBeforeUnmount, watch, type Ref } from 'vue'
import { liveFrame } from '../api/client'

/** Keeps in `src` the address (a blob: one) of what run `id()` sees now, at most `max()` px on its long side (0: whole);
 * null while there is none. `tick` changes with each step. With no `id()` the last one stays as long as
 * `stay()`: the run has just stopped, and the picture it kept has not come yet. */
export function useLiveFrame(src: Ref<string | null>, id: () => string | null, stay: () => boolean, tick: () => unknown, max: () => number): void {
  let busy = false
  let again = false
  let over = false
  let gone: string | null = null // a run the engine has no picture of (it ended, or an older engine)
  let before: string | null = null // the one before stays until the next has been drawn
  function show(url: string | null): void {
    if (before) URL.revokeObjectURL(before)
    before = src.value
    src.value = url
  }
  function clear(): void {
    if (src.value) show(null)
    if (before) show(null)
  }
  async function ask(): Promise<void> {
    const of = id()
    if (!of && stay()) return
    if (!of || of === gone) return clear()
    if (document.hidden) return
    if (busy) {
      again = true
      return
    }
    busy = true
    again = false
    try {
      const got = await liveFrame(of, max())
      if (over || (id() !== of && !stay())) return
      if (got === 'gone') {
        if (id() !== of) return // it ended meanwhile: the last one stays
        gone = of
        clear()
      } else if (got) show(URL.createObjectURL(got))
    } finally {
      busy = false
      if (again && !over) void ask()
    }
  }
  watch([id, stay, tick, max], () => void ask(), { immediate: true })
  const seen = () => void ask()
  document.addEventListener('visibilitychange', seen)
  onBeforeUnmount(() => {
    over = true
    document.removeEventListener('visibilitychange', seen)
    clear()
  })
}
