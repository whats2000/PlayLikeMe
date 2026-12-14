import { describe, expect, it } from 'vitest'
import { litegraphKey } from './useViewOnlyKeys'

const key = (key: string, mods: { ctrlKey?: boolean; metaKey?: boolean } = {}, type = 'keydown') => ({ type, key, ctrlKey: false, metaKey: false, ...mods })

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
