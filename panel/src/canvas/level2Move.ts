// Moving things on level 2 (plm2-l2-drag). A move is panel layout, never the script: it changes the
// offsets a Level2Graph keeps from its automatic layout (level2.relayout). One move is a session:
// beginMove when a node or a group's title is pressed, moveTo as the pointer goes, endMove on release.
// The order of the groups is the engine's priority, so a move that would lift a group above its
// own slot (over the group before it) is a reorder, an edit this version does not make: endMove
// refuses it whole and says where everything goes back to.
import { snapNear } from '../domain/viewport'
import { offKey, relayout, type Level2Graph, type Off } from './level2'
import { LiteGraph } from './lg'
import { groupTitleH } from './nodes/FoldGroup'
import { AnySection, EventGroup, PNode } from './nodes/level2Nodes'

/** How far (screen px) a group may be pulled above its slot before the pull counts as a reorder. */
export const REORDER_PULL_PX = 28

/** A node or an event group a move carries. */
export interface Carried {
  key: string
  isGroup: boolean
  /** its offset when the move began */
  from: Off
  /** it follows the pointer up and down: every node; of the groups only the one highest in the
   * order, since the layout pushes the groups below it along with it */
  followsY: boolean
  /** the smallest offset y it can take: a node's top stays under its group's title bar, a group
   * stays in its slot */
  lowestY: number
}

export interface MoveSession {
  graph: Level2Graph
  /** what moves; the pressed thing first */
  carried: Carried[]
  /** the top-left corner of the pressed thing when the move began: it is what snaps to the grid
   * (with Shift held) */
  anchor: [number, number]
  /** the pointer, as it is now, pulls a group above its slot */
  reorder: boolean
}

export type MoveEnd =
  /** something moved: keep the offsets */
  | { outcome: 'kept' }
  /** the pointer came back where it started: nothing to keep or say */
  | { outcome: 'unchanged' }
  /** a reorder: the offsets every carried thing goes back to (zero offsets are left out) */
  | { outcome: 'refused'; restore: Map<string, Off> }

const titleBar = () => LiteGraph.NODE_TITLE_HEIGHT
const offsetOf = (graph: Level2Graph, key: string): Off => {
  const o = graph.off.get(key)
  return o ? [o[0], o[1]] : [0, 0]
}

/** Start moving `pressed`: with it the rest of `selection` when it is part of it, else just it.
 * Hidden nodes stay; a node whose own group is carried rides with the group, and a group whose
 * Any time section is carried rides with the section. */
export function beginMove(graph: Level2Graph, pressed: PNode | EventGroup | AnySection, selection: readonly unknown[]): MoveSession {
  const things = (selection.includes(pressed) ? selection : [pressed]).filter(
    (x): x is PNode | EventGroup | AnySection => x instanceof PNode || x instanceof EventGroup || x instanceof AnySection,
  )
  // the pressed one leads
  things.sort((a, b) => Number(b === pressed) - Number(a === pressed))
  const section = things.find((x): x is AnySection => x instanceof AnySection) ?? null
  const groups = new Set(things.filter((x): x is EventGroup => x instanceof EventGroup && !(section && x.outer === section)))
  // the one highest in the order takes the vertical move (the layout pushes the rest): the section
  // stands above every group
  const highest = section ?? graph.groups2.find((gr) => groups.has(gr)) ?? null
  const rides = (n: PNode) => !!n.fg && (groups.has(n.fg) || (!!section && n.fg.outer === section))
  const moving = things.filter((x) => x === section || (x instanceof EventGroup && groups.has(x)) || (x instanceof PNode && !x.hidden && !rides(x)))
  const carried = moving.map((x): Carried => {
    const key = offKey(x)
    const from = offsetOf(graph, key)
    if (!(x instanceof PNode)) return { key, isGroup: true, from, followsY: x === highest, lowestY: 0 }
    // room between the node's top and its group's title bar, in graph units
    const room = x.fg ? x.pos[1] - titleBar() - (x.fg.pos[1] + groupTitleH()) : 0
    return { key, isGroup: false, from, followsY: true, lowestY: from[1] - room }
  })
  const lead = moving[0]
  const anchor: [number, number] = !lead ? [0, 0] : lead instanceof PNode ? [lead.pos[0], lead.pos[1] - titleBar()] : [lead.pos[0], lead.pos[1]]
  return { graph, carried, anchor, reorder: false }
}

/** The pointer is (dx, dy) graph units from where it was pressed, at zoom `scale`. With `snap`
 * (Shift held, as ComfyUI) the anchor snaps near a grid line, else everything follows the pointer
 * exactly; a carried thing never goes under its lowest y. Returns the grid lines the anchor caught
 * (a line held off by that floor does not light). */
export function moveTo(s: MoveSession, dx: number, dy: number, scale: number, snap: boolean): { guides: { x?: number; y?: number }[] } {
  const free = (v: number) => ({ v, line: null })
  const sx = snap ? snapNear(s.anchor[0] + dx, scale) : free(s.anchor[0] + dx)
  const sy = snap ? snapNear(s.anchor[1] + dy, scale) : free(s.anchor[1] + dy)
  const shift: Off = [sx.v - s.anchor[0], sy.v - s.anchor[1]]
  let anchorFloored = false
  s.reorder = false
  for (const c of s.carried) {
    const wanted = c.followsY ? c.from[1] + shift[1] : c.from[1]
    const y = Math.max(c.lowestY, wanted)
    if (c === s.carried[0] && y !== wanted) anchorFloored = true
    // a group the pointer pulls well above its slot would change the priority
    if (c.isGroup && c.followsY && (c.lowestY - (c.from[1] + dy)) * scale > REORDER_PULL_PX) s.reorder = true
    s.graph.off.set(c.key, [c.from[0] + shift[0], y])
  }
  relayout(s.graph)
  const guides: { x?: number; y?: number }[] = []
  if (sx.line !== null) guides.push({ x: sx.line })
  if (sy.line !== null && !anchorFloored) guides.push({ y: sy.line })
  return { guides }
}

/** The release: a reorder is refused (where things go back to), a move that ends where it began
 * is unchanged (the offsets are put back exactly), anything else is kept. */
export function endMove(s: MoveSession): MoveEnd {
  if (s.reorder) {
    const restore = new Map(s.graph.off)
    for (const c of s.carried) {
      if (c.from[0] === 0 && c.from[1] === 0) restore.delete(c.key)
      else restore.set(c.key, c.from)
    }
    return { outcome: 'refused', restore }
  }
  const same = s.carried.every((c) => {
    const now = offsetOf(s.graph, c.key)
    return Math.round(now[0]) === Math.round(c.from[0]) && Math.round(now[1]) === Math.round(c.from[1])
  })
  if (!same) return { outcome: 'kept' }
  for (const c of s.carried) {
    if (c.from[0] === 0 && c.from[1] === 0) s.graph.off.delete(c.key)
    else s.graph.off.set(c.key, c.from)
  }
  relayout(s.graph)
  return { outcome: 'unchanged' }
}

/** The nodes a move lifts: the carried nodes and the members of carried groups (and of a carried
 * section's groups). */
export function liftedNodes(s: MoveSession): PNode[] {
  const keys = new Set(s.carried.map((c) => c.key))
  const carriedGroup = (n: PNode) => !!n.fg && (keys.has(offKey(n.fg)) || (!!n.fg.outer && keys.has(offKey(n.fg.outer))))
  return s.graph._nodes.filter((n): n is PNode => n instanceof PNode && (keys.has(offKey(n)) || carriedGroup(n)))
}
