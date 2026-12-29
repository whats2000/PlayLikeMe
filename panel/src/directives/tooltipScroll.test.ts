// A tip goes when its anchor is scrolled away from under it, and only then: the inspector scrolls by
// itself at a step, and a tip elsewhere was gone for good with the pointer still on its anchor.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, withDirectives } from 'vue'
import { TIP_DELAY, vTooltip } from './tooltip'

const Page = defineComponent({
  render: () => [
    h('div', { class: 'mine' }, [withDirectives(h('button', { class: 'a' }, 'a'), [[vTooltip, 'Words']])]),
    h('div', { class: 'other' }),
  ],
})
const shows = () => document.getElementById('plm-vtip')?.getAttribute('aria-hidden') === null

describe('a tip and what scrolls', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())
  const hovered = () => {
    const w = mount(Page, { attachTo: document.body })
    w.find('.a').element.dispatchEvent(new Event('pointerover', { bubbles: true }))
    vi.advanceTimersByTime(TIP_DELAY + 10)
    expect(shows()).toBe(true)
    return w
  }

  it('stays while something else scrolls', () => {
    const w = hovered()
    w.find('.other').element.dispatchEvent(new Event('scroll'))
    expect(shows()).toBe(true)
    w.unmount()
  })

  it('goes when what holds its anchor scrolls, or the page', () => {
    for (const what of [(w: ReturnType<typeof hovered>) => w.find('.mine').element, () => document]) {
      const w = hovered()
      what(w).dispatchEvent(new Event('scroll'))
      expect(shows()).toBe(false)
      w.unmount()
    }
  })
})
