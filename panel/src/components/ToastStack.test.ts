import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { i18n } from '../i18n'
import { TOAST_MS, useToasts } from '../stores/toasts'
import ToastStack from './ToastStack.vue'

// the toasts sit over a spot just above the timeline (and the health strip under it)
const Shell = defineComponent(() => () => h('div', { class: 'shell' }, [h('div', { class: 'toast-anchor' }, [h(ToastStack)]), h('div', { class: 'tl' })]))

const mounted: { unmount(): void }[] = []
function make() {
  const pinia = createPinia()
  setActivePinia(pinia)
  const w = mount(Shell, { attachTo: document.body, global: { plugins: [pinia, i18n, PrimeVue] } })
  mounted.push(w)
  return { w, toasts: useToasts() }
}
/** PrimeVue's stack and its toasts live in <body> */
const stack = () => document.querySelector<HTMLElement>('.p-toast')
const items = () => [...document.querySelectorAll<HTMLElement>('.p-toast .p-toast-message')]
const texts = () => items().map((x) => x.querySelector('.toast-tx')!.textContent)
beforeEach(() => {
  i18n.global.locale.value = 'en'
  vi.useFakeTimers()
})
afterEach(() => {
  for (const w of mounted.splice(0)) w.unmount()
  document.body.innerHTML = ''
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('ToastStack', () => {
  it('shows every toast at once, oldest on top; × takes one away', async () => {
    const { toasts } = make()
    toasts.show('one')
    toasts.show('two', { undo: () => {}, label: 'Undo' })
    await flushPromises()
    expect(texts()).toEqual(['one', 'two'])
    expect(items()[1]!.querySelector('[data-a="act"]')!.textContent).toBe('Undo')
    items()[0]!.querySelector<HTMLElement>('[data-a="close"]')!.click()
    await flushPromises()
    expect(texts()).toEqual(['two'])
  })

  it('each toast goes after its time, unless it must be acted on', async () => {
    const { toasts } = make()
    toasts.show('goes')
    toasts.show('stays', { stay: true })
    await flushPromises()
    expect(texts()).toEqual(['goes', 'stays'])
    vi.advanceTimersByTime(TOAST_MS + 10)
    await flushPromises()
    expect(texts()).toEqual(['stays'])
  })

  it('the stack lets clicks through between its toasts; each toast takes its own', async () => {
    const { toasts } = make()
    toasts.show('one')
    await flushPromises()
    expect(stack()!.style.pointerEvents).toBe('none')
  })

  it('sits just above the spot it holds, 8 px in from each side, over the canvas', async () => {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      return this.classList.contains('toast-spot') ? new DOMRect(0, 600, 1000, 0) : new DOMRect(0, 0, 0, 0)
    })
    vi.stubGlobal('innerHeight', 700)
    const { toasts } = make()
    toasts.show('one')
    await flushPromises()
    const s = stack()!.style
    expect([s.position, s.left, s.width, s.bottom]).toEqual(['fixed', '8px', '984px', '108px'])
    expect(Number(s.zIndex)).toBe(80)
    vi.unstubAllGlobals()
  })

  it('an action that takes time turns its button into a spinner with what it is doing, disabled', async () => {
    const { toasts } = make()
    let done!: () => void
    toasts.show('Handed to the agent', { undo: () => new Promise<void>((r) => { done = r }), label: 'Undo', busy: 'Taking back…' })
    await flushPromises()
    items()[0]!.querySelector<HTMLElement>('[data-a="act"]')!.click()
    await flushPromises()
    const b = items()[0]!.querySelector<HTMLElement>('[data-a="act"]')!
    expect(b.getAttribute('aria-busy')).toBe('true')
    expect(b.hasAttribute('disabled')).toBe(true)
    expect(b.querySelector('.toast-spin')).not.toBeNull()
    expect(b.textContent).toBe('Taking back…')
    // a toast at work outlives its time
    vi.advanceTimersByTime(TOAST_MS + 10)
    await flushPromises()
    expect(items()).toHaveLength(1)
    done()
    await vi.runAllTimersAsync()
    expect(items()).toHaveLength(0)
  })

  it('says each toast politely to a screen reader', async () => {
    const { toasts } = make()
    toasts.show('one')
    await flushPromises()
    expect(items()[0]!.getAttribute('role')).toBe('status')
    expect(items()[0]!.getAttribute('aria-live')).toBe('polite')
  })
})
