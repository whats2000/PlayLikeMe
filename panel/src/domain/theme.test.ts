import { describe, expect, it } from 'vitest'
import { isTheme, resolveDark } from './theme'

describe('theme resolution', () => {
  it('follows the system while nothing is chosen', () => {
    expect(resolveDark('', true)).toBe(true)
    expect(resolveDark('', false)).toBe(false)
  })
  it('a chosen theme overrides the system either way', () => {
    expect(resolveDark('light', true)).toBe(false)
    expect(resolveDark('dark', false)).toBe(true)
  })
  it('only "", light and dark are themes', () => {
    expect(['', 'light', 'dark'].every(isTheme)).toBe(true)
    for (const bad of ['Dark', 'auto', 'system', 1, null, undefined, {}]) expect(isTheme(bad)).toBe(false)
  })
})
