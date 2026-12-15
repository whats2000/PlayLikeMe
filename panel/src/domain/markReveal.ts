// A composer the author placed never moves for a mark: a marked thing under it is brought out
// beside it instead (the canvas pans, the frame viewer shifts, a list scrolls). This is where to:
// the shortest move that puts the thing, with room for its badge, clear of the composer and still
// inside the view it is seen through.
import type { Rect } from './markTarget'

/** the room kept between the thing and the composer */
const GAP = 14
/** the room kept inside the view */
const INSET = 8

/** How far to move `r` (its badge's corner included) out from under composer `p`, inside `view`;
 * `sideways`: the content can move left and right too (a list only scrolls up and down). Null when
 * it is not under the composer, or cannot fit beside it in the view. */
export function revealShift(r: Rect, p: Rect, view: Rect, sideways: boolean): [number, number] | null {
  const a = { l: r.x - 12, t: r.y - 12, r: r.x + r.width + 2, b: r.y + r.height + 2 }
  const c = { l: p.x, t: p.y, r: p.x + p.width, b: p.y + p.height }
  if (!(a.l < c.r && a.r > c.l && a.t < c.b && a.b > c.t)) return null
  const v = { l: view.x + INSET, t: view.y + INSET, r: view.x + view.width - INSET, b: view.y + view.height - INSET }
  const ways: [number, number][] = [
    [0, c.t - GAP - a.b],
    [0, c.b + GAP - a.t],
  ]
  if (sideways) ways.push([c.l - GAP - a.r, 0], [c.r + GAP - a.l, 0])
  let best: [number, number] | null = null
  let least = Infinity
  for (const [dx, dy] of ways) {
    if (a.l + dx < v.l || a.t + dy < v.t || a.r + dx > v.r || a.b + dy > v.b) continue
    const d = Math.abs(dx) + Math.abs(dy)
    if (d < least) {
      least = d
      best = [dx, dy]
    }
  }
  return best
}
