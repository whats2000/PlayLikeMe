// The composer's mark lines. Each mark adds a line "@圖片N note" to what the author writes; the
// token is the mark, the rest of its line is its note. The word in the token follows the panel's
// language (圖片, 图片, 画像, image), and a token in any of them is read, so switching languages
// mid-message loses nothing.

const TOKEN = /@(圖片|图片|画像|image)(\d+)(?!\d)/g
const tokenRe = () => new RegExp(TOKEN.source, 'g')

/** the numbers of the marks the text mentions */
export function tokensIn(text: string): Set<number> {
  return new Set([...text.matchAll(tokenRe())].map((m) => Number(m[2])))
}

/** The text with mark `n`'s line added at the end: "@<word>N " on a line of its own. */
export function addLine(text: string, n: number, word: string): string {
  const tok = `@${word}${n} `
  if (!text) return tok
  return text.endsWith('\n') ? text + tok : `${text}\n${tok}`
}

/** where token n's line is: [line start, token end, line end], or null when it is not there */
function find(text: string, n: number): [number, number, number] | null {
  for (const m of text.matchAll(tokenRe()))
    if (Number(m[2]) === n) {
      const at = m.index
      const start = text.lastIndexOf('\n', at - 1) + 1
      const nl = text.indexOf('\n', at)
      return [start, at + m[0].length, nl < 0 ? text.length : nl]
    }
  return null
}

/** the note of mark n: the rest of its line after the token (trimmed), null when it is gone */
export function noteOf(text: string, n: number): string | null {
  const f = find(text, n)
  return f ? text.slice(f[1], f[2]).trim() : null
}

/** mark n's note as typed (the one space after the token is the token's), or null */
export function noteRaw(text: string, n: number): string | null {
  const f = find(text, n)
  if (!f) return null
  const s = text.slice(f[1], f[2])
  return s.startsWith(' ') ? s.slice(1) : s
}

/** the text with mark n's note replaced (the token and the rest of the text as they were) */
export function setNote(text: string, n: number, note: string): string {
  const f = find(text, n)
  if (!f) return text
  return `${text.slice(0, f[1])} ${note}${text.slice(f[2])}`
}

/** the caret position at the end of mark n's line (the end of the text when it is gone) */
export function lineEnd(text: string, n: number): number {
  return find(text, n)?.[2] ?? text.length
}

/** Mark n taken out: its token goes (with its line, when nothing else is on it); the marks after
 * it count one down. Other lines are never joined. */
export function removeToken(text: string, n: number, _word?: string): string {
  void _word
  const lines = text.split('\n')
  const out: string[] = []
  for (const line of lines) {
    let had = false
    const next = line.replace(tokenRe(), (all, w: string, d: string) => {
      const k = Number(d)
      if (k === n) {
        had = true
        return '\u0000'
      }
      return k > n ? `@${w}${k - 1}` : all
    })
    if (!had) {
      out.push(next)
      continue
    }
    const left = next.replace(/\u0000 ?/g, '').replace(/ ?\u0000/g, '')
    if (left.trim()) out.push(left)
  }
  return out.join('\n')
}

/** each token replaced by what `say` gives for its number (left as written when null) */
export function expandTokens(text: string, say: (n: number) => string | null): string {
  return text.replace(tokenRe(), (all, _w: string, d: string) => say(Number(d)) ?? all)
}

// ---- the token as one unit -----------------------------------------------------------------------

export interface TokenSpan {
  n: number
  start: number
  end: number
}
/** every token in `text`, where it is */
export function tokenSpans(text: string): TokenSpan[] {
  return [...text.matchAll(tokenRe())].map((m) => ({ n: Number(m[2]), start: m.index, end: m.index + m[0].length }))
}

/** the text with each token's number changed by `to` (a token whose number maps to null is left);
 * `caret` moves with the text before it */
function renumber(text: string, to: (n: number) => number, caret: number): { text: string; caret: number } {
  let out = ''
  let at = 0
  let c = caret
  for (const t of tokenSpans(text)) {
    const tok = text.slice(t.start, t.end)
    const next = tok.replace(/\d+$/, String(to(t.n)))
    out += text.slice(at, t.start) + next
    if (t.end <= caret) c += next.length - tok.length
    at = t.end
  }
  return { text: out + text.slice(at), caret: c }
}

/** Make the textarea's edit of `old` into `next` (its caret after it at `caret`) whole for tokens:
 * an edit touching a token removes the whole token (and its line when nothing else is left on it);
 * nothing is typed inside a token, and a digit typed right after one does not join it; a token
 * typed or pasted by hand is not a mark (its @ becomes ＠). The marks left count down past the
 * removed ones. Returns the text, the caret and the removed marks (by their old numbers). */
export function reconcile(old: string, next: string, caret: number, _word?: string): { text: string; caret: number; removed: number[] } {
  void _word
  // the edit, anchored at the caret: old[a, b) became ins
  let suffix = 0
  const maxSuf = Math.min(old.length, next.length - caret)
  while (suffix < maxSuf && old[old.length - 1 - suffix] === next[next.length - 1 - suffix]) suffix++
  let prefix = 0
  const maxPre = Math.min(old.length, next.length) - suffix
  while (prefix < maxPre && old[prefix] === next[prefix]) prefix++
  let a = prefix
  let b = old.length - suffix
  let ins = next.slice(prefix, next.length - suffix)
  const spans = tokenSpans(old)
  if (a === b && !ins) return { text: old, caret, removed: [] }
  if (a < b) {
    for (const t of spans) if (t.start < b && t.end > a) {
      a = Math.min(a, t.start)
      b = Math.max(b, t.end)
    }
  } else {
    const inside = spans.find((t) => t.start < a && a < t.end)
    if (inside) a = b = inside.end
  }
  const removed = spans.filter((t) => t.start >= a && t.end <= b).map((t) => t.n)
  // a digit right after a kept token would join it
  const before = spans.find((t) => t.end === a && !removed.includes(t.n))
  if (before && /^\d/.test(ins)) ins = ` ${ins}`
  let text = old.slice(0, a) + ins + old.slice(b)
  let c = a + ins.length
  const delta = ins.length - (b - a)
  const expected = new Map(spans.filter((t) => !removed.includes(t.n)).map((t) => [t.start >= b ? t.start + delta : t.start, t.n]))
  // a kept token followed by digits now (the space between was deleted): keep them apart
  for (const t of tokenSpans(text).reverse())
    if (expected.has(t.start) && expected.get(t.start) !== t.n) {
      const n = expected.get(t.start)!
      const end = t.start + `${n}`.length + (text.slice(t.start).match(/^@\D+/)?.[0].length ?? 0)
      text = `${text.slice(0, end)} ${text.slice(end)}`
      if (c >= end) c++
    }
  // a token that is no mark: typed or pasted by hand
  for (const t of tokenSpans(text).reverse()) if (!expected.has(t.start)) text = `${text.slice(0, t.start)}＠${text.slice(t.start + 1)}`
  if (removed.length) {
    // the space that followed a removed token goes with it; an emptied line goes too
    if (text[a] === ' ' && (a === 0 || text[a - 1] === '\n' || text[a - 1] === ' ') && !ins) text = text.slice(0, a) + text.slice(a + 1)
    const ls = text.lastIndexOf('\n', a - 1) + 1
    const le = text.indexOf('\n', a) < 0 ? text.length : text.indexOf('\n', a)
    if (!ins && !text.slice(ls, le).trim()) {
      if (ls > 0) {
        text = text.slice(0, ls - 1) + text.slice(le)
        c = ls - 1
      } else {
        text = text.slice(le + (le < text.length ? 1 : 0))
        c = 0
      }
    }
    const gone = [...removed].sort((x, y) => x - y)
    const r = renumber(text, (n) => n - gone.filter((g) => g < n).length, c)
    text = r.text
    c = r.caret
  }
  return { text, caret: Math.max(0, Math.min(text.length, c)), removed }
}

/** `pos` moved out of any token it is inside: to the nearer edge, or with an arrow (`dir`) to the
 * edge it was moving toward */
export function snapCaret(text: string, pos: number, dir: -1 | 0 | 1 = 0): number {
  const t = tokenSpans(text).find((x) => x.start < pos && pos < x.end)
  if (!t) return pos
  if (dir > 0) return t.end
  if (dir < 0) return t.start
  return pos - t.start <= t.end - pos ? t.start : t.end
}

/** Mark n's token moved as one block to `to` (a position in `text`): its old place closes up (its
 * line goes when nothing else is on it); it stands apart from the words around it there */
export function moveToken(text: string, n: number, to: number): { text: string; caret: number } {
  const t = tokenSpans(text).find((x) => x.n === n)
  if (!t || (to >= t.start && to <= t.end)) return { text, caret: t ? t.end : to }
  const tok = text.slice(t.start, t.end)
  let a = t.start
  let b = t.end
  if (text[b] === ' ') b++
  else if (a > 0 && text[a - 1] === ' ') a--
  let rest = text.slice(0, a) + text.slice(b)
  let at = to > t.start ? to - (b - a) : to
  const ls = rest.lastIndexOf('\n', a - 1) + 1
  const le = rest.indexOf('\n', a) < 0 ? rest.length : rest.indexOf('\n', a)
  if (!rest.slice(ls, le).trim() && rest.length) {
    const cut = ls > 0 ? [ls - 1, le] : [ls, Math.min(rest.length, le + 1)]
    rest = rest.slice(0, cut[0]) + rest.slice(cut[1])
    if (at > cut[0]) at -= cut[1] - cut[0]
  }
  const pre = at > 0 && !/[\s]/.test(rest[at - 1]) ? ' ' : ''
  const post = at < rest.length && rest[at] !== ' ' && rest[at] !== '\n' ? ' ' : rest[at] === ' ' ? '' : ' '
  const block = pre + tok + post
  return { text: rest.slice(0, at) + block + rest.slice(at), caret: at + pre.length + tok.length }
}
