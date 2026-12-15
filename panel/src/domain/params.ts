// A node's parameters said two ways: as words for the inspector's rows (the template, its bar, the
// result aimed at, an offset, scroll notches, a reason), and in full as key=value for the tooltip.
// A parameter the words do not cover (a region, a glyph set) is left to the full form.

const sign = (n: number) => `${n >= 0 ? '+' : ''}${n}`

/** the parameters as short words; '' when none of them reads as one */
export function paramWords(p: Record<string, unknown> | null | undefined, say: (key: string) => string): string {
  if (!p) return ''
  const out: string[] = []
  for (const [k, v] of Object.entries(p)) {
    if (k === 'template' || k === 'name') out.push(String(v))
    else if (k === 'threshold') out.push(`≥${String(v)}`)
    else if (k === 'expect' && v === 'absent') out.push(say('params.absent'))
    else if (k === 'at') out.push(String(v).replace(/^result\./, ''))
    else if (k === 'offset' && v && typeof v === 'object') {
      const o = v as { x?: number; y?: number }
      if (o.x || o.y) out.push(`(${sign(o.x ?? 0)},${sign(o.y ?? 0)})`)
    } else if (k === 'reason') {
      const s = String(v)
      out.push(`“${s.length > 24 ? `${s.slice(0, 24)}…` : s}”`)
    } else if (k === 'notches' && typeof v === 'number') out.push(`${v > 0 ? '↓' : '↑'}${Math.abs(v)}`)
  }
  return out.join(' ')
}

/** the parameters in full, key=value */
export function paramLine(p: Record<string, unknown> | null | undefined): string {
  if (!p) return ''
  return Object.entries(p)
    .map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
    .join(' ')
}
