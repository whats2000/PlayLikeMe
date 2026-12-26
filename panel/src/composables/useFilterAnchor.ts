// Filtering moves the list under the reader; clearing the filter puts it back. When a filter
// starts, the line at the top of the view (or "the end", while following) is noted; when the last
// filter goes, the list returns to that line's row.
import { nextTick, watch } from 'vue'
import type { LogLine } from '../domain/logLines'

export function useFilterAnchor(o: {
  filtering: () => boolean
  following: () => boolean
  /** the line of the row at the top of the view */
  topLine: () => LogLine | null
  /** back there: a row to put at the top, or the end */
  restore: (to: LogLine | 'end') => void
}): void {
  let noted: LogLine | 'end' | null = null
  watch(o.filtering, (now, before) => {
    if (now && !before) noted = o.following() ? 'end' : o.topLine()
    if (!now && before) {
      const to = noted ?? 'end'
      noted = null
      void nextTick(() => o.restore(to))
    }
  })
}
