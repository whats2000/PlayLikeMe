// Group fold: one mechanism for every group on every level. A group folds to its title bar: the
// arrow at the far left of the title (▾ open, ▸ folded) toggles it. Folding is two steps of 120 ms:
// first what is inside fades out while the box keeps its size, then the empty box shrinks to its
// title, and the layout closes the gap below it on every frame. Opening walks the same path back:
// the box grows, then its contents fade in. Nothing is ever drawn outside the box, and turning
// back half way retraces the path with no jump.
// The level owns the layout (`relayout`) and where a choice is kept (`save`); this module owns
// the state, the motion and the arrow's hit area.
/** the whole fold, both steps */
export const FOLD_MS = 240
/** the arrow's hit width at the left of a group title, in screen px */
export const ARROW_W = 26

export interface Foldable {
  key: string
  /** where the group is going: true folded */
  fold: boolean
  /** 0 open .. 1 folded, even in time; between while it moves (see foldPhase) */
  k: number
  /** a fold that holds this one (level 2's any-time section): folding it hides this one too */
  outer?: Foldable | null
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x))

/** eased both ways, so a step reads the same forwards and backwards */
const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t))

/** Where a group is in its two steps, from `k` alone (so both directions share one path):
 * `fade` 0 = contents drawn .. 1 = gone, over the first half of k; `shrink` 0 = the box at its full
 * size .. 1 = down to its title, over the second half. */
export function foldPhase(g: Foldable): { fade: number; shrink: number } {
  const fade = easeInOut(clamp01(2 * g.k))
  // inside a folding outer group the contents fade with it; the box keeps its own size
  return { fade: g.outer ? Math.max(fade, foldPhase(g.outer).fade) : fade, shrink: easeInOut(clamp01(2 * g.k - 1)) }
}

/** whether a group's members are out of sight (their fade is done): not drawn, hit or tabbed to */
export const membersGone = (g: Foldable): boolean => g.k >= 0.5 || (!!g.outer && membersGone(g.outer))

export interface FoldOptions {
  /** keep the author's choice (true folded, false open) */
  save: (key: string, folded: boolean) => void
  /** lay the level out again from the groups' current `k` */
  relayout: () => void
  /** the fold time (0 with reduced motion) */
  motionMs?: () => number
  now?: () => number
  frame?: (cb: () => void) => void
}

export interface GroupFold {
  /** fold or open `g`; `animate` false jumps there (first paint, reduced motion) */
  set: (g: Foldable, folded: boolean, animate: boolean) => void
  /** the author clicked the arrow: flip, keep the choice */
  toggle: (g: Foldable) => void
  /** whether graph point (x, y) is on the arrow of a group whose box is `box` and title `titleH` high */
  arrowHit: (box: readonly number[], titleH: number, x: number, y: number, scale: number) => boolean
  /** true while any group is moving */
  busy: () => boolean
}

export function createGroupFold(o: FoldOptions): GroupFold {
  const ms = o.motionMs ?? (() => FOLD_MS)
  const now = o.now ?? (() => performance.now())
  const frame = o.frame ?? ((cb: () => void) => void requestAnimationFrame(cb))
  const runs = new Map<Foldable, number>()
  let token = 0

  function set(g: Foldable, folded: boolean, animate: boolean): void {
    g.fold = folded
    const to = folded ? 1 : 0
    const dur = animate ? ms() : 0
    if (dur <= 0 || g.k === to) {
      runs.delete(g)
      g.k = to
      o.relayout()
      return
    }
    const id = ++token
    runs.set(g, id)
    const from = g.k
    // a reversal mid-way takes only the time left to go back
    const span = dur * Math.abs(to - from)
    const t0 = now()
    const tick = () => {
      if (runs.get(g) !== id) return
      const t = span > 0 ? Math.min(1, (now() - t0) / span) : 1
      g.k = from + (to - from) * t
      if (t >= 1) {
        g.k = to
        runs.delete(g)
      }
      o.relayout()
      if (t < 1) frame(tick)
    }
    frame(tick)
  }

  return {
    set,
    toggle(g) {
      const folded = !g.fold
      o.save(g.key, folded)
      set(g, folded, true)
    },
    arrowHit(box, titleH, x, y, scale) {
      // the arrow grows with its title bar (base 30), and never gets narrower than 26 screen px
      const w = Math.max(ARROW_W / scale, (ARROW_W * titleH) / 30)
      return x >= box[0] && x <= box[0] + w && y >= box[1] && y <= box[1] + titleH
    },
    busy: () => runs.size > 0,
  }
}

/** The fold rule for a group whose events can fire at any step: it opens on a step where one of
 * them fired and folds when none did. The author's own fold or open wins until the next step
 * where one of them fires, which clears it. */
export function autoFold(i: { user: boolean | null; firedNow: boolean; stepChanged: boolean }): { fold: boolean; user: boolean | null } {
  const user = i.stepChanged && i.firedNow ? null : i.user
  return { fold: user ?? !i.firedNow, user }
}
