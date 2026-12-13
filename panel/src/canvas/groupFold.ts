// Group fold: one mechanism for every group on every level. A group folds to its title bar: the
// arrow at the far left of the title (▾ open, ▸ folded) toggles it, the contents fade while the
// group shrinks over 160 ms (ease-out), and the layout closes the gap below it on every frame.
// The level owns the layout (`relayout`) and where a choice is kept (`save`); this module owns
// the state, the motion and the arrow's hit area.
import { easeOut } from '../domain/viewport'

export const FOLD_MS = 160
/** the arrow's hit width at the left of a group title, in screen px */
export const ARROW_W = 26

export interface Foldable {
  key: string
  /** where the group is going: true folded */
  fold: boolean
  /** 0 open .. 1 folded; between while it moves */
  k: number
}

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
    const t0 = now()
    const tick = () => {
      if (runs.get(g) !== id) return
      const t = Math.min(1, (now() - t0) / dur)
      g.k = from + (to - from) * easeOut(t)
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
