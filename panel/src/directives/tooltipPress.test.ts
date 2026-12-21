// A press on a control that cannot be used says why at once, and the reason stays; a press on one
// that can be used quiets its tip, as before.
import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, withDirectives } from 'vue'
import { TIP_DELAY, vTooltip } from './tooltip'

const Box = defineComponent({
  render: () =>
    h('div', [
      h('input', { class: 'f' }),
      withDirectives(h('button', { class: 'grey', 'aria-disabled': 'true' }, 'g'), [[vTooltip, 'Why not']]),
      withDirectives(h('button', { class: 'ok' }, 'o'), [[vTooltip, 'Does it']]),
    ]),
})
const vtip = () => document.getElementById('plm-vtip')
const shownOn = (el: Element) => (el.getAttribute('aria-describedby') ?? '').includes('plm-vtip')
const press = (el: Element) => el.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 5, clientY: 5 }))
const over = (el: Element) => el.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }))

describe('a press on a control', () => {
  let w: ReturnType<typeof mount>
  beforeEach(() => {
    vi.useFakeTimers()
    w = mount(Box, { attachTo: document.body })
    // a press from the test before is forgotten once the pointer moves away
    document.body.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 200, clientY: 200 }))
  })
  afterEach(() => {
    w.unmount()
    vi.useRealTimers()
  })

  it('that cannot be used shows its reason at once, and focus moving does not take it away', () => {
    const f = w.find('.f').element as HTMLInputElement
    const g = w.find('.grey').element as HTMLButtonElement
    f.focus()
    over(g)
    press(g)
    expect(shownOn(g)).toBe(true)
    expect(vtip()!.textContent).toBe('Why not')
    // the press moves focus from the field to the control
    g.focus()
    vi.advanceTimersByTime(TIP_DELAY * 3)
    expect(shownOn(g)).toBe(true)
    // pressed again: it stays
    press(g)
    expect(shownOn(g)).toBe(true)
    // its own anchor losing focus hides it
    f.focus()
    expect(shownOn(g)).toBe(false)
  })

  it('that can be used hides any tip and shows none until the pointer moves', () => {
    const ok = w.find('.ok').element as HTMLButtonElement
    over(ok)
    vi.advanceTimersByTime(TIP_DELAY + 10)
    expect(shownOn(ok)).toBe(true)
    press(ok)
    expect(shownOn(ok)).toBe(false)
    vi.advanceTimersByTime(TIP_DELAY * 3)
    expect(shownOn(ok)).toBe(false)
  })

  it('focus leaving an element that is not the tip’s anchor leaves the tip', () => {
    const f = w.find('.f').element as HTMLInputElement
    const ok = w.find('.ok').element as HTMLButtonElement
    f.focus()
    over(ok)
    vi.advanceTimersByTime(TIP_DELAY + 10)
    expect(shownOn(ok)).toBe(true)
    f.blur()
    expect(shownOn(ok)).toBe(true)
  })
})
