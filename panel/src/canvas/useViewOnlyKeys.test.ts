import { describe, expect, it } from 'vitest'
import { editLetter, litegraphKey } from './useViewOnlyKeys'

const codeOf = (k: string) => (k.length === 1 && /[a-z]/i.test(k) ? `Key${k.toUpperCase()}` : k)
const key = (key: string, mods: { ctrlKey?: boolean; metaKey?: boolean } = {}, type = 'keydown') => ({ type, key, code: codeOf(key), ctrlKey: false, metaKey: false, ...mods })

describe('litegraphKey', () => {
  it('keeps Backspace from litegraph, which would take it as delete and stop it', () => {
    expect(litegraphKey(key('Backspace'))).toBe(false)
  })
  it('keeps Delete and Ctrl/Cmd+C from litegraph, which would delete or copy and stop the key', () => {
    for (const k of [key('Delete'), key('c', { ctrlKey: true }), key('C', { ctrlKey: true }), key('c', { metaKey: true })]) expect(litegraphKey(k)).toBe(false)
  })
  it('still gives litegraph the keys it navigates with and every key up', () => {
    for (const k of [key(' '), key('c'), key('a', { ctrlKey: true }), key('Escape'), key('Backspace', {}, 'keyup')]) expect(litegraphKey(k)).toBe(true)
  })
})

describe('keys by where they sit, not what they type', () => {
  it('Ctrl+C on a non-Latin layout (the key types another letter) is still kept from litegraph', () => {
    // a Cyrillic layout: the C key types с, but its code is still KeyC
    expect(litegraphKey({ type: 'keydown', key: 'с', code: 'KeyC', ctrlKey: true, metaKey: false })).toBe(false)
    expect(litegraphKey({ type: 'keydown', key: 'с', code: 'KeyC', ctrlKey: false, metaKey: true })).toBe(false)
  })
  it('names the editing letter by its code: Ctrl+Z/Y/X/C/V on any layout, nothing else', () => {
    expect(editLetter({ code: 'KeyC', key: 'с' })).toBe('c')
    expect(editLetter({ code: 'KeyV', key: 'м' })).toBe('v')
    expect(editLetter({ code: 'KeyZ', key: 'я' })).toBe('z')
    expect(editLetter({ code: 'KeyA', key: 'ф' })).toBe(null)
    expect(editLetter({ code: 'Digit1', key: '1' })).toBe(null)
  })
})
