// A virtual list that keeps to its newest row while the reader is there: a scroll that leaves the
// end stops following, one that reaches it follows again, and a list that grows or changes size
// while following goes back to its end. Rows that arrive meanwhile are counted.
import type { Virtualizer } from '@tanstack/vue-virtual'
import { nextTick, onBeforeUnmount, onMounted, watch, type Ref } from 'vue'

/** how close to the end still counts as "at the end", in px */
export const END_SLACK = 4

interface Follow {
  /** following the newest row */
  stick: boolean
  /** rows that arrived while not following */
  fresh: number
}

export function useTailFollow(
  scroller: Ref<HTMLElement | null>,
  list: () => Virtualizer<HTMLElement, Element>,
  state: Follow,
  /** how many rows (or lines) there are: its growth is what arrives */
  size: () => number,
) {
  let offset: number | null = null

  /** where the list scrolled to, as the virtualizer reports it */
  function scrolled(): void {
    const v = list()
    const now = v.scrollOffset
    if (now === null || now === offset) return
    offset = now
    const end = v.isAtEnd(END_SLACK)
    state.stick = end
    if (end) state.fresh = 0
  }

  function toEnd(smooth = false): void {
    const v = list()
    v.scrollToOffset(v.getTotalSize(), { align: 'end', behavior: smooth ? 'smooth' : 'auto' })
  }

  /** the "N new" button: back to the end, following again */
  function catchUp(): void {
    state.stick = true
    state.fresh = 0
    const calm = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
    toEnd(!calm)
  }

  watch(size, (n, was) => {
    if (n <= was) return
    if (state.stick) void nextTick(() => toEnd())
    else state.fresh += n - was
  })

  let ro: ResizeObserver | undefined
  onMounted(() => {
    if (state.stick) void nextTick(() => toEnd())
    if (typeof ResizeObserver !== 'undefined' && scroller.value) {
      ro = new ResizeObserver(() => {
        if (state.stick) toEnd()
      })
      ro.observe(scroller.value)
    }
  })
  onBeforeUnmount(() => ro?.disconnect())

  return { scrolled, toEnd, catchUp }
}
