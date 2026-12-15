import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { i18n } from '../i18n'
import { useToasts } from '../stores/toasts'
import ToastStack from './ToastStack.vue'

const mounted: { unmount(): void }[] = []
function make() {
  const pinia = createPinia()
  setActivePinia(pinia)
  const w = mount(ToastStack, { attachTo: document.body, global: { plugins: [pinia, i18n, PrimeVue] } })
  mounted.push(w)
  return { w, toasts: useToasts() }
}
beforeEach(() => {
  i18n.global.locale.value = 'en'
  vi.useFakeTimers()
})
afterEach(() => {
  for (const w of mounted.splice(0)) w.unmount()
  document.body.innerHTML = ''
  vi.useRealTimers()
})

describe('ToastStack', () => {
  it('shows every toast at once, oldest on top; × takes one away', async () => {
    const { w, toasts } = make()
    toasts.show('one')
    toasts.show('two', { undo: () => {}, label: 'Undo' })
    await flushPromises()
    expect(w.findAll('.toast .toast-tx').map((x) => x.text())).toEqual(['one', 'two'])
    expect(w.findAll('.toast')[1]!.find('[data-a="act"]').text()).toBe('Undo')
    await w.findAll('.toast')[0]!.find('[data-a="close"]').trigger('click')
    expect(w.findAll('.toast .toast-tx').map((x) => x.text())).toEqual(['two'])
  })

  it('the stack lets clicks through between its toasts', () => {
    const { w } = make()
    expect(w.find('.toasts').attributes('data-through')).toBe('true')
  })

  it('an action that takes time turns its button into a spinner with what it is doing, disabled', async () => {
    const { w, toasts } = make()
    let done!: () => void
    toasts.show('Handed to the agent', { undo: () => new Promise<void>((r) => { done = r }), label: 'Undo', busy: 'Taking back…' })
    await flushPromises()
    await w.find('[data-a="act"]').trigger('click')
    const b = w.find('[data-a="act"]')
    expect(b.attributes('aria-busy')).toBe('true')
    expect(b.attributes('disabled')).toBeDefined()
    expect(b.find('.toast-spin').exists()).toBe(true)
    expect(b.text()).toBe('Taking back…')
    done()
    await vi.runAllTimersAsync()
    expect(w.findAll('.toast')).toHaveLength(0)
  })

  it('says each toast politely to a screen reader', async () => {
    const { w, toasts } = make()
    toasts.show('one')
    await flushPromises()
    expect(w.find('.toasts').attributes('role')).toBe('status')
  })
})
