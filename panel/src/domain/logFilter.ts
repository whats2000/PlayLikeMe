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

/** Where the terms to light up are in `text`: sorted, merged `[from, to)` ranges. */
export function hits(text: string, f: LogFilter): [number, number][] {
  const h = text.toLowerCase()
  const r: [number, number][] = []
  for (const t of f.any) for (let k = h.indexOf(t); k >= 0; k = h.indexOf(t, k + t.length)) r.push([k, k + t.length])
  r.sort((a, b) => a[0] - b[0])
  const out: [number, number][] = []
  for (const x of r) {
    const l = out[out.length - 1]
    if (l && x[0] <= l[1]) l[1] = Math.max(l[1], x[1])
    else out.push([x[0], x[1]])
  }
  return out
}
