import { describe, expect, it } from 'vitest'
import { addLine, expandTokens, lineEnd, noteOf, removeToken, setNote, tokensIn } from './markText'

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
