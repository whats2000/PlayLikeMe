import { createTestingPinia } from '@pinia/testing'
import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { i18n } from '../i18n'
import { useConnection } from '../stores/connection'
import HealthStrip from './HealthStrip.vue'

function make(initial: Record<string, unknown>) {
  const w = mount(HealthStrip, {
    global: { plugins: [createTestingPinia({ createSpy: vi.fn, stubActions: true, initialState: { connection: initial } }), i18n] },
  })
  return { w, c: useConnection() }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-01-01T12:00:00'))
  i18n.global.locale.value = 'en'
})
afterEach(() => vi.useRealTimers())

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
})
