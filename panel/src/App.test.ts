import { createTestingPinia } from '@pinia/testing'
import { mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { outsideTaken } from './testing/keys'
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
    // the incident flyout slides out from behind the inspector: it comes after it, and takes no room
    const kids = [...work.element.children].map((e) => e.getAttribute('data-region') ?? e.getAttribute('role'))
    expect(kids).toEqual(['canvas', 'separator', 'inspector', 'incident'])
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

  it('changing dock morphs the inspector rect to rect: its size changes on the way, not only its place', async () => {
    document.documentElement.style.setProperty('--motion', '180ms')
    const animate = vi.fn()
    const was = HTMLElement.prototype.animate
    HTMLElement.prototype.animate = animate as unknown as HTMLElement['animate']
    const { w, l } = make({ preferredDock: 'right', inspectorOpen: true })
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    await new Promise((r) => setTimeout(r, 20))
    l.preferredDock = 'bottom'
    await w.vm.$nextTick()
    await w.vm.$nextTick()
    const frames = animate.mock.calls.at(-1)?.[0] as Record<string, string>[] | undefined
    expect(frames?.[0]).toHaveProperty('flexBasis')
    expect(frames?.[0]).toHaveProperty('width')
    expect(frames?.[1]).toHaveProperty('flexBasis')
    expect(frames?.[0]).toHaveProperty('transform')
    document.documentElement.style.removeProperty('--motion')
    HTMLElement.prototype.animate = was
    w.unmount()
  })

  // VS Code's built-in browser marks Esc handled from outside the page; the panel still answers
  it('Esc closes the inspector though something outside the page marked it handled', () => {
    const { w, l } = make({ inspectorOpen: true })
    window.dispatchEvent(outsideTaken('Escape'))
    expect(l.close).toHaveBeenCalled()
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
