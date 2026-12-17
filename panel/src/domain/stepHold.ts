// A live step's decision record is fetched after the step arrives (a tenth of a second or more).
// Saying "…" in between would make every word of the view blink at every step, so the step drawn
// before stays until the record is here and then everything changes in one go. Not for long: a
// record that is late, or that could not be fetched, is said, and steps that come faster than
// their records do not keep an old one on screen for good.

/** how long the step before may stay in place of one whose record has not come */
export const HOLD_MS = 1000

export interface Stand<R> {
  /** the record when it is here already */
  record: R | null
  ask: () => Promise<R | null>
  /** what is drawn now is the same thing at another step (not another state's, or another run's) */
  same: boolean
  /** `pending`: the record should come and has not */
  draw: (record: R | null, pending: boolean) => void
}

export function createStepHold<R>() {
  let turn = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  /** a record is drawn: there is something to keep */
  let real = false
  /** since when the drawn one is out of date */
  let since: number | null = null

  function draw(s: Stand<R>, record: R | null): void {
    clearTimeout(timer)
    real = record !== null
    since = null
    s.draw(record, record === null)
  }
  return {
    stand(s: Stand<R>): void {
      const mine = ++turn
      clearTimeout(timer)
      if (s.record !== null) return draw(s, s.record)
      if (real && s.same) {
        since ??= Date.now()
        timer = setTimeout(() => draw(s, null), Math.max(0, since + HOLD_MS - Date.now()))
      } else draw(s, null)
      void s.ask().then((r) => {
        if (mine === turn) draw(s, r)
      })
    },
    /** nothing waited for is drawn any more, and nothing drawn is kept */
    drop(): void {
      turn++
      clearTimeout(timer)
      real = false
      since = null
    },
  }
}
