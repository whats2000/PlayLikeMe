// What a mark takes at a point of the canvas, in graph units: the node there, else the group whose
// body holds the point (the innermost one: a global event's group inside the Any time section is
// its own target). A group is marked by a hit anywhere in it, not only on its title bar.
import type { MarkTarget } from '../domain/markTarget'
import type { Ref } from '../stores/selection'
import { linkAt, type Level1Graph, type Link1 } from './level1'
import { wireAt, type Level2Graph, type Link2 } from './level2'

type Boxed = { pos: ArrayLike<number>; size: ArrayLike<number> }

/** `node`: the node under the point (null: none, or one that is hidden); `groups`: the groups the
 * level shows; `wire`: the wire under it (it wins over the group it crosses, as the demo's) */
export function markItemAt<N, G extends Boxed, W = never>(node: N | null, groups: readonly G[], x: number, y: number, wire: W | null = null): N | W | G | null {
  if (node) return node
  if (wire) return wire
  let best: G | null = null
  let area = Infinity
  for (const gr of groups) {
    const [gx, gy] = [gr.pos[0], gr.pos[1]]
    const [w, h] = [gr.size[0], gr.size[1]]
    if (x < gx || x > gx + w || y < gy || y > gy + h || w * h >= area) continue
    best = gr
    area = w * h
  }
  return best
}

/** a canvas thing's name as its mark shows it: a group that is no event by the canvas' own title
 * for it, a node by its event, list and place */
export function markLabel(r: Ref, t: (k: string) => string): string {
  switch (r.kind) {
    case 'node':
      return `${r.event} · ${r.list} ${r.index + 1}`
    case 'change':
      return String(r.n)
    case 'group':
      return t(r.id === '@perceive' ? 'canvas.perceive' : r.id === '@maybe' ? 'canvas.groupMaybe' : 'canvas.groupAny')
    default:
      return r.id
  }
}

// ---- wires: the demo hit-tests a link with a 10 px stroke, so a press within 5 screen px of one
/** half the demo's 10 px stroke a wire is hit-tested with, screen px */
const WIRE_PX = 5
/** the level-1 wire at graph point (x, y), at view scale `scale` */
export const wireAt1 = (g: Level1Graph, x: number, y: number, scale: number): Link1 | null => linkAt(g, x, y, scale, WIRE_PX)
/** the level-2 wire at graph point (x, y), at view scale `scale` */
export const wireAt2 = (g: Level2Graph, x: number, y: number, scale: number): Link2 | null => wireAt(g, x, y, scale, WIRE_PX)
const q1 = (v: number) => Math.round(v * 10) / 10
/** a level-1 wire as a mark holds it: its two states, and each event of its edges (in the state it
 * leaves) */
export function wireTarget1(l: Link1, at: [number, number]): MarkTarget {
  const about: Ref[] = []
  for (const e of l.edge.events) if (!about.some((r) => r.kind === 'event' && r.id === e.id && r.state === e.from)) about.push({ kind: 'event', state: e.from, id: e.id })
  return { kind: 'wire', level: 'states', a: l.edge.a, b: l.edge.b, name: `${l.edge.a} ↔ ${l.edge.b}`, about, at: [q1(at[0]), q1(at[1])] }
}
/** a level-2 wire inside state `sid` as a mark holds it: its two nodes, and the event it is part of
 * (or the values the state reads every step) */
export function wireTarget2(l: Link2, sid: string, at: [number, number]): MarkTarget {
  const key = (n: Link2['a']) => `n:${n.ev}:${n.list}:${n.index}`
  const about: Ref[] = [l.a.ev ? { kind: 'event', state: sid, id: l.a.ev } : { kind: 'group', state: sid, id: '@perceive' }]
  return { kind: 'wire', level: `state:${sid}`, a: key(l.a), b: key(l.b), name: `${l.a.title} ↔ ${l.b.title}`, about, at: [q1(at[0]), q1(at[1])] }
}

/** a fold group of level 1 as a mark holds it (state '' is level 1): the Any time lane, or the
 * states that may appear any time; null for any other group. It is a mark's alone: level 1 shows
 * no group in the inspector (as the demo), so a go-to to one restores and pans, selecting nothing. */
export function level1GroupRef(key: string): Ref | null {
  if (key === 'g:any') return { kind: 'group', state: '', id: '@any' }
  if (key === 'g:maybe') return { kind: 'group', state: '', id: '@maybe' }
  return null
}
