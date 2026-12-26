import { afterEach, describe, expect, it } from 'vitest'
import * as prefs from './prefs'

const isNum = (x: unknown): x is number => typeof x === 'number'

afterEach(() => localStorage.clear())

describe('prefs', () => {
  it('saves under the plm. prefix and loads it back', () => {
    prefs.save('size', 42)
    expect(localStorage.getItem('plm.size')).toBe('42')
    expect(prefs.load('size', 0, isNum)).toBe(42)
  })

  it('missing, corrupt or stale entries give the fallback', () => {
    expect(prefs.load('size', 7, isNum)).toBe(7)
    localStorage.setItem('plm.size', '{bad')
    expect(prefs.load('size', 7, isNum)).toBe(7)
    localStorage.setItem('plm.size', '"text"')
    expect(prefs.load('size', 7, isNum)).toBe(7)
  })
})
