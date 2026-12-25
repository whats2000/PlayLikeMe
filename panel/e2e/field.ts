import type { Locator } from '@playwright/test'
import { expect } from './helpers'

// The composer's prompt field is a contenteditable (Tiptap) whose chips are atom nodes. These read
// it as the plain text the store keeps: a chip counts as its token, a line break as "\n", and
// ProseMirror's own trailing break and separator images count as nothing.

/** The prompt field inside `scope` (the composer) */
export const fieldIn = (scope: Locator): Locator => scope.locator('[data-field]')

/** The field's text, as the store keeps it */
export function textOf(field: Locator): Promise<string> {
  return field.evaluate((root) => {
    const walk = (n: Node): string => {
      if (n.nodeType === 3) return (n as Text).data
      const el = n as HTMLElement
      if (el.classList?.contains('ag-chip')) return el.textContent ?? ''
      if (el.nodeName === 'BR') return el.classList.contains('ProseMirror-trailingBreak') ? '' : '\n'
      if (el.nodeName === 'IMG') return ''
      return [...el.childNodes].map(walk).join('')
    }
    return walk(root)
  })
}

/** Where the caret is, as an offset into textOf */
export function caretOf(field: Locator): Promise<number> {
  return field.evaluate((root) => {
    const s = getSelection()
    if (!s?.focusNode || !root.contains(s.focusNode)) return -1
    const r = document.createRange()
    r.setStart(root, 0)
    r.setEnd(s.focusNode, s.focusOffset)
    const walk = (n: Node): string => {
      if (n.nodeType === 3) return (n as Text).data
      const el = n as HTMLElement
      if (el.classList?.contains('ag-chip')) return el.textContent ?? ''
      if (el.nodeName === 'BR') return el.classList.contains('ProseMirror-trailingBreak') ? '' : '\n'
      if (el.nodeName === 'IMG') return ''
      return [...el.childNodes].map(walk).join('')
    }
    return walk(r.cloneContents()).length
  })
}

/** Focus the field and put the caret at `off` (an offset into textOf) */
export async function caretTo(field: Locator, off: number): Promise<void> {
  await field.focus()
  await field.evaluate((root, off) => {
    let n = 0
    const find = (el: Node): [Node, number] | null => {
      for (let i = 0; i < el.childNodes.length; i++) {
        const c = el.childNodes[i] as HTMLElement
        if (c.nodeType === 3) {
          const len = (c as unknown as Text).data.length
          if (off <= n + len) return [c, off - n]
          n += len
        } else if (c.classList?.contains('ag-chip')) {
          if (off === n) return [el, i]
          n += (c.textContent ?? '').length
          if (off <= n) return [el, i + 1]
        } else if (c.nodeName === 'BR') {
          if (c.classList.contains('ProseMirror-trailingBreak')) continue
          if (off === n) return [el, i]
          n += 1
        } else if (c.nodeName !== 'IMG') {
          const r = find(c)
          if (r) return r
        }
      }
      return null
    }
    const p = root.querySelector('p') ?? root
    const [node, at] = find(root) ?? [p, p.childNodes.length]
    getSelection()!.collapse(node, at)
  }, off)
  // ProseMirror reads the DOM selection on selectionchange
  await expect.poll(() => caretOf(field)).toBe(off)
}

/** The field shows `want` (the store's text), polled */
export async function expectText(field: Locator, want: string | RegExp): Promise<void> {
  if (typeof want === 'string') await expect.poll(() => textOf(field)).toBe(want)
  else await expect.poll(() => textOf(field)).toMatch(want)
}
