// The log filter's words, as in VS Code's Problems filter: a comma separates terms, a term that
// starts with `!` excludes, and a line shows when it contains any other term (all of them when
// there is none) and no excluded one. Matching ignores case.

export interface LogFilter {
  any: string[]
  not: string[]
}

export function parseFilter(q: string): LogFilter {
  const any: string[] = []
  const not: string[] = []
  for (const raw of q.split(',')) {
    const t = raw.trim().toLowerCase()
    if (!t) continue
    if (t.startsWith('!')) {
      const x = t.slice(1).trim()
      if (x) not.push(x)
    } else any.push(t)
  }
  return { any, not }
}

/** `text` as the row reads on screen (time, step, words). */
export function matches(text: string, f: LogFilter): boolean {
  const h = text.toLowerCase()
  if (f.not.some((t) => h.includes(t))) return false
  return !f.any.length || f.any.some((t) => h.includes(t))
}

export const isEmpty = (f: LogFilter): boolean => !f.any.length && !f.not.length

export interface Piece {
  text: string
  hit: boolean
}

/** Each column cut into lit and plain pieces: a character is lit when any term (not an excluded
 * one) covers it in the row as read, the columns joined by one space. An empty column has no
 * pieces. */
export function markColumns(cols: readonly string[], f: LogFilter): Piece[][] {
  const row = cols.join(' ')
  const low = row.toLowerCase()
  const lit = new Uint8Array(row.length)
  for (const term of f.any) {
    for (let at = low.indexOf(term); at >= 0; at = low.indexOf(term, at + 1)) lit.fill(1, at, at + term.length)
  }
  const out: Piece[][] = []
  let start = 0
  for (const col of cols) {
    const pieces: Piece[] = []
    for (let k = 0; k < col.length; ) {
      const hit = lit[start + k] === 1
      let e = k + 1
      while (e < col.length && (lit[start + e] === 1) === hit) e++
      pieces.push({ text: col.slice(k, e), hit })
      k = e
    }
    out.push(pieces)
    start += col.length + 1
  }
  return out
}
