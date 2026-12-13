import { createTestingPinia } from '@pinia/testing'
import PrimeVue from 'primevue/config'
import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { i18n } from '../i18n'
import { useLayout } from '../stores/layout'
import InspectorPane from './InspectorPane.vue'

function make() {
  const w = mount(InspectorPane, {
    attachTo: document.body,
    global: { plugins: [createTestingPinia({ createSpy: vi.fn }), i18n, PrimeVue] },
  })
  return { w, l: useLayout() }
}

afterEach(() => {
  document.body.innerHTML = ''
  i18n.global.locale.value = 'en'
})

describe('InspectorPane', () => {
  it('the header names the selection and has close and maximise', () => {
    i18n.global.locale.value = 'en'
    const { w } = make()
    expect(w.find('.ih-t').text()).toBe('Nothing selected')
    expect(w.find('button.ih-close').attributes('aria-label')).toBe('Close · Esc')
    expect(w.find('button.ih-max').attributes('aria-label')).toBe('Maximise (or double-click the header)')
  })

  it('× closes the inspector', async () => {
    const { w, l } = make()
    await w.find('button.ih-close').trigger('click')
    expect(l.close).toHaveBeenCalledOnce()
  })

  it('maximise toggles, and double-clicking the header does too', async () => {
    const { w, l } = make()
    await w.find('button.ih-max').trigger('click')
    expect(l.maximised).toBe(true)
    await w.find('.ih').trigger('dblclick')
    expect(l.maximised).toBe(false)
  })
})
