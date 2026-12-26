// The composer's words as the field (Tiptap) holds them, and back. The stores keep plain text (each
// mark as its token `@<word>N`, each line break as `\n`); the field shows one paragraph of text,
// chips (one atom node per token) and hard breaks. Positions map both ways: a chip is one position
// in the field and its token's length in the text.
import type { JSONContent } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { tokenSpans } from './markText'

export const CHIP = 'markChip'

/** the text as the field's content: one paragraph of text, chips and hard breaks */
export function toContent(text: string): JSONContent {
  const out: JSONContent[] = []
  const words = (s: string) =>
    s.split('\n').forEach((part, i) => {
      if (i > 0) out.push({ type: 'hardBreak' })
      if (part) out.push({ type: 'text', text: part })
    })
  let at = 0
  for (const t of tokenSpans(text)) {
    words(text.slice(at, t.start))
    out.push({ type: CHIP, attrs: { n: t.n, tok: text.slice(t.start, t.end) } })
    at = t.end
  }
  words(text.slice(at))
  return { type: 'doc', content: [{ type: 'paragraph', content: out.length ? out : undefined }] }
}

/** one child's length in the text */
const lenOf = (n: PMNode): number => (n.isText ? n.text!.length : n.type.name === CHIP ? String(n.attrs.tok).length : 1)
const textOf = (n: PMNode): string => (n.isText ? n.text! : n.type.name === CHIP ? String(n.attrs.tok) : '\n')

/** the field's content as the stores hold it (paragraphs, if any came in, are lines) */
export function plainOf(doc: PMNode): string {
  const lines: string[] = []
  doc.forEach((p) => {
    let s = ''
    p.forEach((c) => (s += textOf(c)))
    lines.push(s)
  })
  return lines.join('\n')
}

/** a field position as a text offset */
export function plainAt(doc: PMNode, pos: number): number {
  let off = 0
  let p = 0
  for (let i = 0; i < doc.childCount; i++) {
    const para = doc.child(i)
    if (i > 0) off += 1
    let q = p + 1
    for (let k = 0; k < para.childCount; k++) {
      const c = para.child(k)
      if (pos <= q) return off
      if (pos >= q + c.nodeSize) off += lenOf(c)
      else return off + (c.isText ? pos - q : 0)
      q += c.nodeSize
    }
    if (pos <= p + para.nodeSize - 1) return off
    p += para.nodeSize
  }
  return off
}

/** a text offset as a field position (an offset inside a token: after its chip) */
export function posAt(doc: PMNode, off: number): number {
  let left = off
  let p = 0
  for (let i = 0; i < doc.childCount; i++) {
    const para = doc.child(i)
    if (i > 0) left -= 1
    let q = p + 1
    for (let k = 0; k < para.childCount; k++) {
      const c = para.child(k)
      if (left <= 0) return q
      const len = lenOf(c)
      if (c.isText && left <= len) return q + left
      if (!c.isText && left < len) return q + c.nodeSize
      left -= len
      q += c.nodeSize
    }
    if (left <= 0 || i === doc.childCount - 1) return q
    p += para.nodeSize
  }
  return 1
}

/** the browser's resize handle of a `resize: vertical` field: the corner at its bottom right */
const RESIZER = 16
/** whether client point (x, y) is on the field's resize handle (`r`: the field's client rect) */
export function onResizer(r: { left: number; top: number; right: number; bottom: number }, x: number, y: number): boolean {
  return x <= r.right && y <= r.bottom && x >= r.right - RESIZER && y >= r.bottom - RESIZER
}

/** A press in the field that the browser must have, not the editor: on a chip (its native drag;
 * ProseMirror cancels a press on a node that cannot be selected, so the chip would never drag) or
 * on the resize handle (the field's height). `target` is what was pressed, `r` the field's rect. */
export function pressForBrowser(target: Node | null, r: { left: number; top: number; right: number; bottom: number }, x: number, y: number): boolean {
  const el = target && target.nodeType !== 1 ? target.parentElement : (target as Element | null)
  if (el?.closest('.ag-chip')) return true
  return onResizer(r, x, y)
}
