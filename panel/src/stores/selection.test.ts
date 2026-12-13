import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import { handleEscape } from '../domain/escStack'
import { refKey, useSelection } from './selection'

beforeEach(() => setActivePinia(createPinia()))

describe('selection store', () => {
  it('select replaces, additive adds or removes, the last is primary', () => {
    const s = useSelection()
    s.select({ kind: 'state', id: 'a' }, false)
    s.select({ kind: 'state', id: 'b' }, true)
    expect(s.items.map(refKey)).toEqual(['state:a', 'state:b'])
    expect(s.primary).toEqual({ kind: 'state', id: 'b' })
    s.select({ kind: 'state', id: 'a' }, true)
    expect(s.items.map(refKey)).toEqual(['state:b'])
    s.select({ kind: 'event', state: '', id: 'x' }, false)
    expect(s.items.map(refKey)).toEqual(['event::x'])
  })

  it('set keeps a primary that is still selected', () => {
    const s = useSelection()
    s.set([{ kind: 'state', id: 'a' }, { kind: 'state', id: 'b' }], { kind: 'state', id: 'a' })
    expect(s.primary).toEqual({ kind: 'state', id: 'a' })
    s.set([{ kind: 'state', id: 'b' }])
    expect(s.primary).toEqual({ kind: 'state', id: 'b' })
  })

  it('Esc clears the selection at the selection layer', () => {
    // stores of earlier tests (other pinia instances) stay registered: empty them first
    while (handleEscape());
    const s = useSelection()
    expect(handleEscape()).toBe(false)
    s.select({ kind: 'state', id: 'a' }, false)
    expect(handleEscape()).toBe(true)
    expect(s.items).toEqual([])
  })
})
