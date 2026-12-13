import { createTestingPinia } from '@pinia/testing'
import { mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { describe, expect, it, vi } from 'vitest'
import App from './App.vue'
import { i18n } from './i18n'

describe('App', () => {
  it('mounts the shell with its five regions', () => {
    const w = mount(App, { global: { plugins: [createTestingPinia({ createSpy: vi.fn }), i18n, PrimeVue] } })
    for (const r of ['titlebar', 'canvas', 'inspector', 'timeline', 'health'])
      expect(w.find(`[data-region="${r}"]`).exists()).toBe(true)
  })
})
