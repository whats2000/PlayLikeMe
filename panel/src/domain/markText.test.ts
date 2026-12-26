import { describe, expect, it } from 'vitest'
import { addLine, expandTokens, lineEnd, moveToken, noteOf, reconcile, removeToken, setNote, snapCaret, tokensIn, noteRaw } from './markText'

describe('mark lines in the composer text', () => {
  it('each mark adds its own line, after what was typed', () => {
    expect(addLine('', 1, '圖片')).toBe('@圖片1 ')
    expect(addLine('it stops', 1, '圖片')).toBe('it stops\n@圖片1 ')
    expect(addLine('it stops\n', 2, 'image')).toBe('it stops\n@image2 ')
  })

  it('the note is the rest of the mark line; setting it rewrites only that', () => {
    const text = 'top\n@圖片1 wrong one\n@圖片2 '
    expect(noteOf(text, 1)).toBe('wrong one')
    expect(noteOf(text, 2)).toBe('')
    expect(noteOf(text, 3)).toBeNull()
    expect(setNote(text, 2, 'this too')).toBe('top\n@圖片1 wrong one\n@圖片2 this too')
  })

  it('removing a token drops it (and its line when empty) and renumbers the later ones', () => {
    const text = 'a\n@圖片1 one\n@圖片2 \n@圖片3 three'
    expect(removeToken(text, 2, '圖片')).toBe('a\n@圖片1 one\n@圖片2 three')
    // a token inside other words: only the token goes
    expect(removeToken('see @image1 and @image2 here', 1, 'image')).toBe('see and @image1 here')
  })

  it('tokens in any of the panel languages are found', () => {
    expect([...tokensIn('@圖片1 @image2 @图片3 @画像4 @圖片12')]).toEqual([1, 2, 3, 4, 12])
  })

  it('the caret goes to the end of the mark line', () => {
    const text = 'a\n@圖片1 one\nb'
    expect(lineEnd(text, 1)).toBe('a\n@圖片1 one'.length)
    expect(lineEnd(text, 9)).toBe(text.length)
  })

  it('tokens are expanded in place for the agent', () => {
    expect(expandTokens('see @圖片1 and @圖片7', (n) => (n === 1 ? '@image1 (state menu)' : null))).toBe('see @image1 (state menu) and @圖片7')
  })
})

describe('the token is one unit', () => {
  const W = '圖片'
  /** the textarea after typing: `before` with [s, e) replaced by `ins`, the caret after it */
  const typed = (before: string, s: number, e: number, ins: string) => ({ next: before.slice(0, s) + ins + before.slice(e), caret: s + ins.length })

  it('Backspace on @圖片12 takes the whole token and its mark, never leaving @圖片1 behind', () => {
    const lines = Array.from({ length: 12 }, (_, i) => `@圖片${i + 1} note ${i + 1}`)
    const old = lines.join('\n')
    const end12 = old.indexOf('@圖片12') + '@圖片12'.length
    const { next, caret } = typed(old, end12 - 1, end12, '')
    const r = reconcile(old, next, caret, W)
    expect(r.removed).toEqual([12])
    // the note stays, as plain words, never attributed to mark 1
    expect(r.text.split('\n').at(-1)).toBe('note 12')
    expect([...r.text.matchAll(/@圖片1(?!\d)/g)]).toHaveLength(1)
    expect(r.caret).toBe(r.text.length - 'note 12'.length)
  })

  it('a token alone on its line goes with its line; later marks count down', () => {
    const old = 'a\n@圖片1 \n@圖片2 two'
    const at = 'a\n@圖片1'.length
    const { next, caret } = typed(old, at - 1, at, '')
    const r = reconcile(old, next, caret, W)
    expect(r.removed).toEqual([1])
    expect(r.text).toBe('a\n@圖片1 two')
    expect(r.caret).toBe(1)
  })

  it('Delete in front of a token and a selection through part of one take it whole', () => {
    const old = 'x @圖片1 y'
    expect(reconcile(old, 'x 圖片1 y', 2, W)).toMatchObject({ text: 'x y', removed: [1] })
    // select "@圖" through "y" partly: the token goes, the rest of the selection too
    expect(reconcile(old, 'x 片1 y', 2, W)).toMatchObject({ text: 'x y', removed: [1] })
  })

  it('typing never goes inside a token, and a digit typed after one does not join it', () => {
    const old = 'x @圖片1 y'
    // a caret inside the token (from code or a click) types after it
    const r = reconcile(old, 'x @圖片z1 y', 'x @圖片z'.length, W)
    expect(r.text).toBe('x @圖片1z y')
    expect(r.removed).toEqual([])
    const d = reconcile('@圖片1', '@圖片12', 4, W)
    expect(d.text).toBe('@圖片1 2')
    // deleting the space between a token and digits keeps them apart
    expect(reconcile('@圖片1 2', '@圖片12', 4, W).text).toBe('@圖片1 2')
  })

  it('a token typed or pasted by hand is not a mark', () => {
    const r = reconcile('see ', 'see @圖片3', 'see @圖片3'.length, W)
    expect(r.text).toBe('see ＠圖片3')
    expect(tokensIn(r.text).size).toBe(0)
  })

  it('plain typing is left exactly as typed', () => {
    const r = reconcile('@圖片1 ab', '@圖片1 abc', '@圖片1 abc'.length, W)
    expect(r).toEqual({ text: '@圖片1 abc', caret: '@圖片1 abc'.length, removed: [] })
  })

  it('the caret is never left inside a token: the nearer edge, or the far one in the arrow\'s direction', () => {
    const t = 'ab @圖片12 c'
    const s = 3
    const e = s + '@圖片12'.length
    expect(snapCaret(t, s + 1)).toBe(s)
    expect(snapCaret(t, e - 1)).toBe(e)
    expect(snapCaret(t, s + 1, 1)).toBe(e)
    expect(snapCaret(t, e - 1, -1)).toBe(s)
    expect(snapCaret(t, 1)).toBe(1)
  })

  it('a token moves as one block; its note is what follows it there', () => {
    expect(moveToken('a\n@圖片1 one\nb two', 1, 'a\n@圖片1 one\nb '.length)).toEqual({ text: 'a\none\nb @圖片1 two', caret: 'a\none\nb @圖片1'.length })
    expect(moveToken('@圖片1 x', 9, 0).text).toBe('@圖片1 x')
  })
})

describe('noteRaw: the note as it is being typed', () => {
  it('keeps the spaces the author types (one after the token is the token\'s)', () => {
    expect(noteRaw('@圖片1 kept ', 1)).toBe('kept ')
    expect(noteRaw('a\n@圖片1  two', 1)).toBe(' two')
    expect(noteRaw('@圖片1', 1)).toBe('')
    expect(noteRaw('x', 1)).toBeNull()
  })
})
