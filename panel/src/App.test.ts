import { createTestingPinia } from '@pinia/testing'
import { mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { afterEach, describe, expect, it, vi } from 'vitest'
import App from './App.vue'
import { i18n } from './i18n'
import { useLayout } from './stores/layout'

function make(layout: Record<string, unknown> = {}) {
  const w = mount(App, {
    attachTo: document.body,
    // the canvas needs a real 2D context (jsdom has none); it is covered by its own tests and the e2e
    global: { plugins: [createTestingPinia({ createSpy: vi.fn, initialState: { layout } }), i18n, PrimeVue], stubs: { GraphCanvas: true } },
  })
  return { w, l: useLayout() }
}

afterEach(() => {
  document.body.innerHTML = ''
})

const esc = () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))

describe('App', () => {
  it('mounts the shell with its five regions', () => {
    const { w } = make()
    for (const r of ['titlebar', 'canvas', 'inspector', 'timeline', 'health'])
      expect(w.find(`[data-region="${r}"]`).exists()).toBe(true)
    w.unmount()
  })

  it('canvas and inspector sit in one greyable part with the sash between them', () => {
    const { w } = make()
    const work = w.find('.work')
    expect(work.classes()).toContain('region')
    expect(work.element.parentElement!.classList.contains('shell')).toBe(true)
    const kids = [...work.element.children].map((e) => e.getAttribute('data-region') ?? e.getAttribute('role'))
    expect(kids).toEqual(['canvas', 'separator', 'inspector'])
    w.unmount()
  })

  it('the title bar button toggles the inspector and says whether it is open', async () => {
    const { w, l } = make({ inspectorOpen: true })
    const b = w.find('button.tb-insp')
    expect(b.attributes('aria-pressed')).toBe('true')
    await b.trigger('click')
    expect(l.toggle).toHaveBeenCalledOnce()
    w.unmount()
  })

  it('Esc restores a maximised inspector first, then closes it', async () => {
    const { w, l } = make({ inspectorOpen: true, maximised: true })
    esc()
    expect(l.maximised).toBe(false)
    expect(l.close).not.toHaveBeenCalled()
    esc()
    expect(l.close).toHaveBeenCalledOnce()
    w.unmount()
  })

  it('Esc with the inspector closed does nothing', () => {
    const { w, l } = make({ inspectorOpen: false })
    const ev = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })
    window.dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(false)
    expect(l.close).not.toHaveBeenCalled()
    w.unmount()
  })
})
