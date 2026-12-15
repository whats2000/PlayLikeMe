// One tip on screen at a time, as the demo's one Tip: a tip the panel draws itself (the timeline's)
// and the shared tip each give way when the other shows.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, ref, withDirectives } from 'vue'
import { TIP_DELAY, TIP_EVENT, onOtherTip, tipShown, useOneTip, vTooltip } from './tooltip'

const Anchor = defineComponent({ render: () => withDirectives(h('button', { class: 'a' }, 'a'), [[vTooltip, 'Words']]) })
const vtip = () => document.getElementById('plm-vtip')

describe('one tip at a time', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('the shared tip says it shows, and goes when another tip shows', async () => {
    const w = mount(Anchor, { attachTo: document.body })
    const seen: string[] = []
    const f = (e: Event) => seen.push((e as CustomEvent).detail)
    document.addEventListener(TIP_EVENT, f)
    w.find('.a').element.dispatchEvent(new Event('pointerover', { bubbles: true }))
    vi.advanceTimersByTime(TIP_DELAY + 10)
    expect(vtip()?.hidden).toBe(false)
    expect(vtip()?.getAttribute('aria-hidden')).toBeNull()
    expect(seen).toContain('shared')
    // the timeline shows its own: the shared one goes
    tipShown('timeline')
    expect(vtip()?.getAttribute('aria-hidden')).toBe('true')
    document.removeEventListener(TIP_EVENT, f)
    w.unmount()
  })

  it('a tip of its own hides when another shows, never for its own', () => {
    const hide = vi.fn()
    const off = onOtherTip('timeline', hide)
    tipShown('timeline')
    expect(hide).not.toHaveBeenCalled()
    tipShown('shared')
    expect(hide).toHaveBeenCalledTimes(1)
    off()
    tipShown('shared')
    expect(hide).toHaveBeenCalledTimes(1)
  })
})

describe('useOneTip', () => {
  it('a component tip says when it shows, and goes when another shows', async () => {
    const seen: string[] = []
    const f = (e: Event) => seen.push((e as CustomEvent).detail)
    document.addEventListener(TIP_EVENT, f)
    const on = ref(false)
    const C = defineComponent({
      setup() {
        useOneTip('health', () => on.value, () => (on.value = false))
        return () => h('i')
      },
    })
    const w = mount(C)
    on.value = true
    expect(seen).toEqual(['health'])
    tipShown('health')
    expect(on.value).toBe(true)
    tipShown('canvas')
    expect(on.value).toBe(false)
    w.unmount()
    on.value = true
    tipShown('canvas')
    expect(on.value).toBe(true)
    document.removeEventListener(TIP_EVENT, f)
  })
})
