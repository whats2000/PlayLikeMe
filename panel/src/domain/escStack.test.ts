import { afterEach, describe, expect, it, vi } from 'vitest'
import { handleEscape, isOn, register } from './escStack'

const offs: (() => void)[] = []
const reg = (...a: Parameters<typeof register>) => offs.push(register(...a))
afterEach(() => {
  offs.splice(0).forEach((off) => off())
  document.body.innerHTML = ''
})

describe('escStack', () => {
  it('escape runs only the first active layer', () => {
    const inspector = vi.fn()
    const selection = vi.fn()
    const popover = vi.fn()
    const marking = vi.fn()
    // registration order is not priority order
    reg('inspector', () => true, inspector)
    reg('selection', () => true, selection)
    reg('popover', () => true, popover)
    reg('marking', () => false, marking)
    expect(handleEscape()).toBe(true)
    expect(popover).toHaveBeenCalledOnce()
    expect(marking).not.toHaveBeenCalled()
    expect(selection).not.toHaveBeenCalled()
    expect(inspector).not.toHaveBeenCalled()
  })

  it('the incident flyout closes before the selection or the inspector, after a popover', () => {
    const calls: string[] = []
    reg('inspector', () => true, () => calls.push('inspector'))
    reg('selection', () => true, () => calls.push('selection'))
    reg('flyout', () => true, () => calls.push('flyout'))
    reg('popover', () => true, () => calls.push('popover'))
    handleEscape()
    expect(calls).toEqual(['popover'])
    offs.splice(0).forEach((off) => off())
    reg('inspector', () => true, () => calls.push('inspector'))
    reg('flyout', () => true, () => calls.push('flyout'))
    handleEscape()
    expect(calls).toEqual(['popover', 'flyout'])
  })

  it('nothing active: escape is not handled', () => {
    const run = vi.fn()
    reg('inspector', () => false, run)
    expect(handleEscape()).toBe(false)
    expect(run).not.toHaveBeenCalled()
  })

  it('an unregistered layer no longer runs', () => {
    const run = vi.fn()
    const off = register('inspector', () => true, run)
    off()
    expect(handleEscape()).toBe(false)
    expect(run).not.toHaveBeenCalled()
  })

  it('a focused input or textarea keeps its own Esc', () => {
    const run = vi.fn()
    reg('inspector', () => true, run)
    for (const tag of ['input', 'textarea']) {
      const el = document.createElement(tag)
      document.body.append(el)
      el.focus()
      expect(handleEscape()).toBe(false)
      el.blur()
    }
    expect(run).not.toHaveBeenCalled()
    expect(handleEscape()).toBe(true)
  })

  it('isOn tells whether any handler of a layer is active (a menu open over marking)', () => {
    let open = false
    reg('popover', () => open, vi.fn())
    expect(isOn('popover')).toBe(false)
    open = true
    expect(isOn('popover')).toBe(true)
    expect(isOn('review')).toBe(false)
  })
})
