import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import LoadingSpin from './LoadingSpin.vue'

function reduce(on: boolean) {
  vi.stubGlobal('matchMedia', () => ({ matches: on, addEventListener() {}, removeEventListener() {} }))
}

beforeEach(() => {
  vi.useFakeTimers()
  reduce(false)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('LoadingSpin', () => {
  it('shows nothing for a load shorter than 300 ms, then the spinner', async () => {
    const w = mount(LoadingSpin)
    expect(w.find('[role="status"]').exists()).toBe(false)
    vi.advanceTimersByTime(299)
    await w.vm.$nextTick()
    expect(w.find('[role="status"]').exists()).toBe(false)
    vi.advanceTimersByTime(1)
    await w.vm.$nextTick()
    expect(w.find('[role="status"]').exists()).toBe(true)
    expect(w.find('.ls-ring').exists()).toBe(true)
  })

  it('a load that ends first never shows it (the timer is cleared on unmount)', async () => {
    const w = mount(LoadingSpin)
    w.unmount()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('a delay of 0 shows it at once (a button that is busy shows its spinner in place of its icon)', () => {
    const w = mount(LoadingSpin, { props: { delay: 0 } })
    expect(w.find('[role="status"]').exists()).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('says its word after the ring, and the ring alone without one', () => {
    const a = mount(LoadingSpin, { props: { delay: 0, word: 'Loading' } })
    expect(a.find('[role="status"]').text()).toBe('Loading')
    expect(a.find('.ls-ring').attributes('aria-hidden')).toBe('true')
    const b = mount(LoadingSpin, { props: { delay: 0 } })
    expect(b.find('[role="status"]').text()).toBe('')
  })

  it('takes its size from the prop (12 px by default)', () => {
    expect(mount(LoadingSpin, { props: { delay: 0 } }).find('.ls-ring').attributes('style')).toContain('12px')
    expect(mount(LoadingSpin, { props: { delay: 0, size: 11 } }).find('.ls-ring').attributes('style')).toContain('11px')
  })

  it('turns by default, and stands still for a reader who asks for less motion', () => {
    expect(mount(LoadingSpin, { props: { delay: 0 } }).find('[role="status"]').classes()).not.toContain('still')
    reduce(true)
    expect(mount(LoadingSpin, { props: { delay: 0 } }).find('[role="status"]').classes()).toContain('still')
  })

  it('hands its class and attributes to the status element', () => {
    const w = mount(LoadingSpin, { props: { delay: 0 }, attrs: { class: 'mine', 'data-a': 'x' } })
    expect(w.find('[role="status"]').classes()).toContain('mine')
    expect(w.find('[role="status"]').attributes('data-a')).toBe('x')
  })
})
