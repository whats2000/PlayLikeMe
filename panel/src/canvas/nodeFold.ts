// Node collapse, as the approved demo's (graph.js `fold`): the dot at the left of a node's title
// folds its body up into the title, the node narrowing to a pill just wide enough for its name,
// and unfolds it again from the title. One move of 160 ms, eased out, either way; a turn half way
// goes back from where it is. The layout and the wires follow every frame. A collapsed node is its
// title only: it does not resize, and its wires meet it at the middle of its title.
// This is the node's own collapse; a group's fold (groupFold) is another thing and stays as it is.
import { easeOut } from '../domain/viewport'
import { LiteGraph } from './lg'
import { DOT_X, TITLE_X } from './nodes/draw'

/** the demo's FOLD_MS */
export const NODE_FOLD_MS = 160

/** a node that collapses into its title */
export interface NodeFoldable {
  /** 0 open .. 1 collapsed: how far the body has gone into the title (eased in time) */
  ck: number
  /** where it is going: true collapsed */
  folded: boolean
  /** put its size (and litegraph's collapsed flag) where `ck` says */
  applyFold(): void
}

/** the size of a node `ck` of the way from `open` to its pill `pill` wide (graph units) */
export function foldedSize(open: readonly number[], pill: number, ck: number): [number, number] {
  const p = Math.min(open[0], pill)
  return [open[0] + (p - open[0]) * ck, open[1] * (1 - ck)]
}

/** whether graph point (x, y) is on the status dot at the left of a node's title (pos: the node's
 * body corner) */
export function onDot(pos: ArrayLike<number>, x: number, y: number): boolean {
  const th = LiteGraph.NODE_TITLE_HEIGHT
  return x >= pos[0] && x <= pos[0] + Math.max(TITLE_X - 2, DOT_X * 2) && y >= pos[1] - th && y <= pos[1]
}

/** a wire end at a node `ck` of the way into its title: from its slot to the middle of the title's side */
export function foldedEnd(slot: readonly number[], side: readonly number[], ck: number): [number, number] {
  return [slot[0] + (side[0] - slot[0]) * ck, slot[1] + (side[1] - slot[1]) * ck]
}

export interface NodeFoldOptions {
  /** lay the level out again from the nodes' current sizes */
  relayout: () => void
  /** the fold time (0 with reduced motion) */
  motionMs?: () => number
  now?: () => number
  frame?: (cb: () => void) => void
}

export interface NodeFold {
  /** collapse (true) or expand `n`; `animate` false jumps there */
  set: (n: NodeFoldable, folded: boolean, animate: boolean) => void
  /** true while any node is moving */
  busy: () => boolean
}

export function createNodeFold(o: NodeFoldOptions): NodeFold {
  const ms = o.motionMs ?? (() => NODE_FOLD_MS)
  const now = o.now ?? (() => performance.now())
  const frame = o.frame ?? ((cb: () => void) => void requestAnimationFrame(cb))
  const runs = new Map<NodeFoldable, number>()
  let token = 0

  function set(n: NodeFoldable, folded: boolean, animate: boolean): void {
    n.folded = folded
    const to = folded ? 1 : 0
    const dur = animate ? ms() : 0
    if (dur <= 0 || n.ck === to) {
      runs.delete(n)
      n.ck = to
      n.applyFold()
      o.relayout()
      return
    }
    const id = ++token
    runs.set(n, id)
    const from = n.ck
    const t0 = now()
    const tick = () => {
      if (runs.get(n) !== id) return
      const t = Math.min(1, (now() - t0) / dur)
      n.ck = t >= 1 ? to : from + (to - from) * easeOut(t)
      if (t >= 1) runs.delete(n)
      n.applyFold()
      o.relayout()
      if (t < 1) frame(tick)
    }
    // the first frame moves at once: an expand leaves the pill on this frame
    n.applyFold()
    frame(tick)
  }

  return { set, busy: () => runs.size > 0 }
}
