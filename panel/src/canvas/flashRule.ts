// When level 1 draws the newest transition in (its wire from source to target): the step landed on
// is that transition's own step or the one after it, and the view stood before it. A ← → step onto
// it, a log row or timeline click, or several steps arriving at once all draw it.

/** the index of the step where the newest transition up to `i` landed (-1: none) */
export function newestTransition(steps: readonly { state: string | null }[], i: number): number {
  let last: string | null = null
  let j = -1
  for (let k = 0; k <= i && k < steps.length; k++) {
    const st = steps[k].state
    if (st == null) continue
    if (last != null && st !== last) j = k
    last = st
  }
  return j
}

export function flashesAt(steps: readonly { state: string | null }[], prev: number, i: number): boolean {
  if (prev < 0) return false
  const j = newestTransition(steps, i)
  return j >= 0 && prev < j && i >= j && i - j <= 1
}
