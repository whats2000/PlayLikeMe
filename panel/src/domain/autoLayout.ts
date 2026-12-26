// The first layout of level 1: states in columns by how far they are from a root state.

export const GAP_X = 80
export const GAP_Y = 60

/** Each state's column, the approved demo's way: every state no declared edge leads into is a
 * root at 0 (the first state when there is none), and a breadth-first walk from all the roots at
 * once numbers the rest, so a state two roots reach sits after the nearer one. A state the walk
 * does not reach is 0. `skip` (the states that may appear at any time) take no part. */
export function ranks(ids: readonly string[], edges: readonly { from: string; to: string }[], skip: ReadonlySet<string> = new Set()): Record<string, number> {
  const E = edges.filter((e) => e.from !== e.to && !skip.has(e.from) && !skip.has(e.to))
  const into = new Set(E.map((e) => e.to))
  const rank: Record<string, number> = {}
  const q: string[] = []
  for (const s of ids)
    if (!skip.has(s) && !into.has(s)) {
      rank[s] = 0
      q.push(s)
    }
  const first = ids.find((s) => !skip.has(s))
  if (!q.length && first !== undefined) {
    rank[first] = 0
    q.push(first)
  }
  while (q.length) {
    const s = q.shift()!
    for (const e of E) if (e.from === s && rank[e.to] === undefined) {
      rank[e.to] = rank[s] + 1
      q.push(e.to)
    }
  }
  for (const s of ids) if (!skip.has(s) && rank[s] === undefined) rank[s] = 0
  return rank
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
