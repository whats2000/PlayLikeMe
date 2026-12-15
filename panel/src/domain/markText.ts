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
