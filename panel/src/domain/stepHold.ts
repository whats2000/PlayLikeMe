// A live step's decision record is fetched after the step arrives (a tenth of a second or more).
// Saying "…" in between would make every word of the view blink at every step, so the step drawn
// before stays until the record is here and then everything changes in one go. Not for long: a
// record that is late, or that could not be fetched, is said. When steps come faster than their
// records, a record overtaken by the next step is still drawn: it is newer than what is on screen.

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
  /** the turn of the record drawn last; nothing older is drawn */
  let shown = 0
  /** the newest step, while its record is awaited */
  let awaited: Stand<R> | null = null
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
  function keepFor(s: Stand<R>): void {
    since ??= Date.now()
    timer = setTimeout(() => draw(s, null), Math.max(0, since + HOLD_MS - Date.now()))
  }
  function answered(s: Stand<R>, mine: number, r: R | null): void {
    if (mine === turn) {
      awaited = null
      if (r !== null) shown = mine
      draw(s, r)
    } else if (awaited && r !== null && mine > shown) {
      shown = mine
      draw(s, r)
      keepFor(awaited)
    }
  }
  return {
    stand(s: Stand<R>): void {
      const mine = ++turn
      clearTimeout(timer)
      awaited = null
      if (!s.same) shown = mine - 1
      if (s.record !== null) {
        shown = mine
        return draw(s, s.record)
      }
      awaited = s
      if (real && s.same) keepFor(s)
      else draw(s, null)
      void s.ask().then((r) => answered(s, mine, r))
    },
    /** nothing waited for is drawn any more, and nothing drawn is kept */
    drop(): void {
      shown = ++turn
      awaited = null
      clearTimeout(timer)
      real = false
      since = null
    },
  }
}
