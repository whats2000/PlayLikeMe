// Which steps of a run still show a frame (`run.frame_ranges`, docs/ui-data-contract.md).
// A step shows its own frame, else the nearest earlier step's; the range it falls in says
// whether that frame is still on disk. The panel never asks `/frames` outside a kept range.
import type { FrameRange, UiStep } from '../api/contract'

/** `kept`: the frame is on disk; `cleared`: it existed and was deleted; `none`: the step never had one. */
export type FrameState = 'kept' | 'cleared' | 'none'

const STATE = { true: 'kept', false: 'cleared', null: 'none' } as const

/** The frame state of step `i`, by binary search over `ranges`. A step no range covers has none. */
export function frameStateAt(ranges: readonly FrameRange[], i: number): FrameState {
  let lo = 0
  let hi = ranges.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const [first, last, kept] = ranges[mid]
    if (i < first) hi = mid - 1
    else if (i > last) lo = mid + 1
    else return STATE[String(kept) as keyof typeof STATE]
  }
  return 'none'
}

/** The frame ref step `i` shows (its own, else the nearest earlier step's), or null unless its
 * range is kept. */
export function frameRefFor(steps: readonly UiStep[], ranges: readonly FrameRange[], i: number): string | null {
  if (i < 0 || i >= steps.length || frameStateAt(ranges, i) !== 'kept') return null
  for (let k = i; k >= 0; k--) {
    const f = steps[k].frame
    if (f) return f
  }
  return null
}
