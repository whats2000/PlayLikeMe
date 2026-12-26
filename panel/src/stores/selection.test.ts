import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import { handleEscape, register } from '../domain/escStack'
import { refKey, useSelection } from './selection'

let canvasFocus: HTMLElement
let outside: HTMLElement
beforeEach(() => {
  setActivePinia(createPinia())
  document.body.innerHTML = '<div data-region="canvas"><canvas tabindex="0"></canvas></div><button>out</button>'
  canvasFocus = document.querySelector('canvas')!
  outside = document.querySelector('button')!
})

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

  it('showStep lasts until the selection is touched again', () => {
    const sel = useSelection()
    for (const touch of [() => sel.set([{ kind: 'state', id: 'a' }]), () => sel.select({ kind: 'state', id: 'a' }, false), () => sel.clear()]) {
      sel.showStep = true
      touch()
      expect(sel.showStep).toBe(false)
    }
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
    canvasFocus.focus()
    while (handleEscape());
    const s = useSelection()
    expect(handleEscape()).toBe(false)
    s.select({ kind: 'state', id: 'a' }, false)
    canvasFocus.focus()
    expect(handleEscape()).toBe(true)
    expect(s.items).toEqual([])
  })

  it('Esc outside the canvas leaves the selection and goes to the next layer', () => {
    canvasFocus.focus()
    while (handleEscape());
    const s = useSelection()
    s.select({ kind: 'state', id: 'a' }, false)
    let inspector = 0
    const off = register('inspector', () => true, () => inspector++)
    outside.focus()
    expect(handleEscape()).toBe(true)
    expect(inspector).toBe(1)
    expect(s.items.map(refKey)).toEqual(['state:a'])
    // nothing focused (the page body) is outside the canvas too
    outside.blur()
    handleEscape()
    expect(inspector).toBe(2)
    expect(s.items.map(refKey)).toEqual(['state:a'])
    canvasFocus.focus()
    handleEscape()
    expect(s.items).toEqual([])
    expect(inspector).toBe(2)
    off()
  })
})
