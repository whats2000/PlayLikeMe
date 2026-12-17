import { createTestingPinia } from '@pinia/testing'
import { mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { outsideTaken } from '../testing/keys'
import toy from '../api/__fixtures__/toy-run.json'
import type { UiRun } from '../api/contract'
import { register } from '../domain/escStack'
import { i18n } from '../i18n'
import { useLog } from '../stores/log'
import { useRun } from '../stores/run'
import LogButton from './LogButton.vue'

const mounted: { unmount(): void }[] = []

function make() {
  const doc = structuredClone(toy) as unknown as UiRun
  const w = mount(LogButton, {
    attachTo: document.body,
    global: { plugins: [createTestingPinia({ createSpy: vi.fn, stubActions: false, initialState: { run: { doc, index: 1, follow: false } } }), i18n, PrimeVue] },
  })
  mounted.push(w)
  const log = useLog()
  log.text = 'menu'
  return { w, log, run: useRun() }
}

const f8 = () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F8', bubbles: true, cancelable: true }))

beforeEach(() => {
  i18n.global.locale.value = 'en'
  localStorage.clear()
})
afterEach(() => {
  for (const w of mounted.splice(0)) w.unmount()
  document.body.innerHTML = ''
})

describe('LogButton', () => {
  it('F8 goes to the next matching step', () => {
    const { run } = make()
    f8()
    expect(run.index).toBe(3)
  })

  // VS Code's built-in browser marks F8 handled from outside the page; the panel still answers
  it('F8 still goes on though something outside the page marked it handled', () => {
    const { run } = make()
    window.dispatchEvent(outsideTaken('F8'))
    expect(run.index).toBe(3)
  })

  it('F8 is heard only while the button is there', () => {
    const { w, run } = make()
    mounted.splice(0)
    w.unmount()
    f8()
    expect(run.index).toBe(1)
  })

  it('F8 is left alone while a menu or a dialog has the focus', () => {
    const { run } = make()
    for (const role of ['menu', 'dialog']) {
      const box = document.createElement('div')
      box.setAttribute('role', role)
      const item = document.createElement('button')
      box.appendChild(item)
      document.body.appendChild(box)
      item.focus()
      f8()
      expect(run.index).toBe(1)
      box.remove()
    }
  })

  it('F8 yields to marking', () => {
    const { run } = make()
    const off = register('marking', () => true, () => {})
    f8()
    expect(run.index).toBe(1)
    off()
    f8()
    expect(run.index).toBe(3)
  })

  it('F8 still works while a box floats open but the focus is not in it (the agent composer holding words)', () => {
    const { run } = make()
    const off = register('popover', () => true, () => {})
    f8()
    expect(run.index).toBe(3)
    off()
  })

  it('F8 is left alone while a popover has the focus', () => {
    const { run } = make()
    const box = document.createElement('div')
    box.className = 'p-popover'
    const item = document.createElement('button')
    box.appendChild(item)
    document.body.appendChild(box)
    item.focus()
    f8()
    expect(run.index).toBe(1)
    box.remove()
  })
})
