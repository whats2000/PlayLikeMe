// The first layout of level 1: states in columns by how far they are from the first state.
import type { PairEdge } from './edges'

export const GAP_X = 80
export const GAP_Y = 60

/** Top-left corners for boxes of `size`, one per id. Breadth-first layers from the first state,
 * following the direction each event runs; a state the walk does not reach starts a new walk
 * from column 0. Columns by layer, rows inside a column in file order. Deterministic, and no
 * two boxes overlap. */
export function layoutStates(
  ids: readonly string[],
  edges: readonly PairEdge[],
  size: { w: number; h: number },
): Record<string, [number, number]> {
  const next = new Map<string, string[]>()
  for (const e of edges)
    for (const ev of e.events) {
      const list = next.get(ev.from) ?? []
      if (!list.includes(ev.to)) list.push(ev.to)
      next.set(ev.from, list)
    }
  const known = new Set(ids)
  const layer = new Map<string, number>()
  for (const start of ids) {
    if (layer.has(start)) continue
    layer.set(start, 0)
    const queue = [start]
    while (queue.length) {
      const s = queue.shift()!
      for (const t of next.get(s) ?? [])
        if (known.has(t) && !layer.has(t)) {
          layer.set(t, layer.get(s)! + 1)
          queue.push(t)
        }
    }
  }
  const rows = new Map<number, number>()
  const out: Record<string, [number, number]> = {}
  for (const id of ids) {
    const col = layer.get(id)!
    const row = rows.get(col) ?? 0
    rows.set(col, row + 1)
    out[id] = [col * (size.w + GAP_X), row * (size.h + GAP_Y)]
  }
  return out
}

/** Tops for boxes of the given heights stacked down from `top` with `gap` between them: a box
 * that shrinks (a folded group) moves everything below it up. */
export function stackColumn(heights: readonly number[], gap: number, top: number): number[] {
  const out: number[] = []
  let y = top
  for (const h of heights) {
    out.push(y)
    y += h + gap
  }
  return out
}
