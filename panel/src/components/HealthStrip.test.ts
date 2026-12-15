import { createTestingPinia } from '@pinia/testing'
import { mount } from '@vue/test-utils'
import { defineComponent } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { i18n } from '../i18n'
import { useConnection } from '../stores/connection'
import HealthDot from './HealthDot.vue'
import HealthStrip from './HealthStrip.vue'

/** the dot (in the timeline row) and the bottom row, side by side as in the panel */
const Both = defineComponent({ components: { HealthDot, HealthStrip }, template: '<div><HealthDot /><HealthStrip /></div>' })

function make(initial: Record<string, unknown>) {
  const w = mount(Both, {
    attachTo: document.body,
    global: { plugins: [createTestingPinia({ createSpy: vi.fn, stubActions: true, initialState: { connection: initial } }), i18n] },
  })
  return { w, c: useConnection() }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-01-01T12:00:00'))
  i18n.global.locale.value = 'en'
})
afterEach(() => {
  document.body.innerHTML = ''
  vi.useRealTimers()
})

describe('HealthStrip', () => {
  it('at rest renders dot and age only', async () => {
    const { w } = make({ state: 'online', lastUpdateAt: Date.now(), lastStepAt: Date.now() - 4000 })
    expect(w.find('.hs-dot').exists()).toBe(true)
    expect(w.find('.hs-tx').text()).toBe('4 s')
    expect(w.find('.hs-ban').attributes('inert')).toBeDefined()
    await vi.advanceTimersByTimeAsync(2000)
    expect(w.find('.hs-tx').text()).toBe('6 s')
  })

  it('at rest with no step shows the dot alone', () => {
    const { w } = make({ state: 'online', lastUpdateAt: Date.now(), lastStepAt: null })
    expect(w.find('.hs-tx').exists()).toBe(false)
  })

  it('offline shows last update and ticks', async () => {
    const { w } = make({ state: 'offline', lastUpdateAt: Date.now() })
    expect(w.find('.hs-ban').attributes('inert')).toBeUndefined()
    const before = w.find('.hs-ban').text()
    expect(before).toMatch(/12:00:00/)
    expect(before).toMatch(/0 s ago/)
    await vi.advanceTimersByTimeAsync(3000)
    const after = w.find('.hs-ban').text()
    expect(after).not.toBe(before)
    expect(after).toMatch(/3 s ago/)
  })

  it('a mismatch grows the strip with both versions', () => {
    const { w } = make({ state: 'online', lastUpdateAt: Date.now(), daemon: '0.1.0', disk: '0.2.0' })
    expect(w.find('.hs-ban').attributes('inert')).toBeUndefined()
    expect(w.find('.hs-ban').text()).toContain('0.1.0')
    expect(w.find('.hs-ban').text()).toContain('0.2.0')
  })

  it('focusing the strip shows the versions', async () => {
    const { w } = make({ state: 'online', lastUpdateAt: Date.now(), daemon: '0.1.0', disk: '0.1.0' })
    expect(w.find('[role=tooltip]').exists()).toBe(false)
    ;(w.find('.hs').element as HTMLElement).focus()
    await w.vm.$nextTick()
    const tip = w.find('[role=tooltip]')
    expect(tip.text()).toContain('daemon v0.1.0')
    expect(w.find('.hs').attributes('aria-describedby')).toBe(tip.attributes('id'))
    await w.find('.hs').trigger('blur')
    expect(w.find('[role=tooltip]').exists()).toBe(false)
  })

  it('hovering shows the tooltip too', async () => {
    const { w } = make({ state: 'online', lastUpdateAt: Date.now() })
    await w.find('.hs').trigger('mouseenter')
    expect(w.find('[role=tooltip]').exists()).toBe(true)
  })

  it('the ticking offline text is not in a live region; the announcement is stable', async () => {
    const { w } = make({ state: 'offline', lastUpdateAt: Date.now() })
    const live = w.find('[role=status]')
    expect(live.text()).toBe('Disconnected')
    expect(live.text()).not.toMatch(/\d+ s/)
    await vi.advanceTimersByTimeAsync(3000)
    expect(w.find('[role=status]').text()).toBe('Disconnected')
    expect(w.find('.hs-ban').element.closest('[role=status]')).toBeNull()
    expect(w.find('.hs-more').attributes('aria-live')).toBe('off')
  })

  it('shows never when no update has arrived', () => {
    const { w } = make({ state: 'offline', lastUpdateAt: null })
    expect(w.find('.hs-ban').text()).toContain('never')
  })

  it('the row shrinking after a reconnect keeps its last words, never a mismatch of equal versions', async () => {
    const { w, c } = make({ state: 'offline', lastUpdateAt: Date.now(), daemon: '0.1.0', disk: '0.1.0' })
    const before = w.find('.hs-more').text()
    expect(before).toMatch(/Disconnected/)
    c.state = 'online'
    await w.vm.$nextTick()
    expect(w.find('.hs-ban').classes()).not.toContain('on')
    expect(w.find('.hs-more').text()).toBe(before)
    expect(w.find('.hs-more').text()).not.toMatch(/mismatch/i)
  })

  it('at rest with equal versions the hidden row holds no mismatch text', () => {
    const { w } = make({ state: 'online', lastUpdateAt: Date.now(), daemon: '0.1.0', disk: '0.1.0' })
    expect(w.find('.hs-more').text()).not.toMatch(/mismatch/i)
  })
})
