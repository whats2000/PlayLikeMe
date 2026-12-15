// What a mark takes at a point of the canvas, in graph units: the node there, else the group whose
// body holds the point (the innermost one: a global event's group inside the Any time section is
// its own target). A group is marked by a hit anywhere in it, not only on its title bar.
import type { Ref } from '../stores/selection'

type Boxed = { pos: ArrayLike<number>; size: ArrayLike<number> }

/** `node`: the node under the point (null: none, or one that is hidden); `groups`: the groups the
 * level shows */
export function markItemAt<N, G extends Boxed>(node: N | null, groups: readonly G[], x: number, y: number): N | G | null {
  if (node) return node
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

/** a fold group of level 1 as a mark holds it (state '' is level 1): the Any time lane, or the
 * states that may appear any time; null for any other group. It is a mark's alone: level 1 shows
 * no group in the inspector (as the demo), so a go-to to one restores and pans, selecting nothing. */
export function level1GroupRef(key: string): Ref | null {
  if (key === 'g:any') return { kind: 'group', state: '', id: '@any' }
  if (key === 'g:maybe') return { kind: 'group', state: '', id: '@maybe' }
  return null
}
