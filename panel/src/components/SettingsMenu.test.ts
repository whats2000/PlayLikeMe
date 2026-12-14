import { flushPromises, mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import Menu from 'primevue/menu'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { handleEscape } from '../domain/escStack'
import { i18n, setLocale } from '../i18n'
import SettingsMenu from './SettingsMenu.vue'

const mounted: { unmount(): void }[] = []
function make() {
  // the real <Transition>: the menu's enter hook is what focuses it
  const w = mount(SettingsMenu, { attachTo: document.body, global: { plugins: [i18n, PrimeVue], stubs: { transition: false } } })
  mounted.push(w)
  return w
}
const gear = () => document.querySelector<HTMLButtonElement>('button.tb-set')!
const menuEl = () => document.querySelector<HTMLElement>('.lc-menu')
const items = () => [...document.querySelectorAll<HTMLElement>('.lc-menu li[data-pc-section="item"]')]
const visible = (w: ReturnType<typeof make>) => (w.findComponent(Menu).vm as unknown as { overlayVisible: boolean }).overlayVisible
const key = (el: Element, k: string, code = k) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, code, bubbles: true, cancelable: true }))

beforeEach(() => {
  localStorage.clear()
  setLocale('zh-TW', false)
})
afterEach(() => {
  mounted.splice(0).forEach((w) => w.unmount())
  document.body.innerHTML = ''
  localStorage.clear()
  i18n.global.locale.value = 'en'
})

describe('SettingsMenu', () => {
  it('is an icon-only gear whose name always carries the English word', async () => {
    make()
    expect(gear().textContent!.trim()).toBe('')
    expect(gear().getAttribute('aria-label')).toBe('設定 · Settings')
    expect(gear().getAttribute('aria-haspopup')).toBe('menu')
    expect(gear().getAttribute('aria-expanded')).toBe('false')
    setLocale('en', false)
    await flushPromises()
    expect(gear().getAttribute('aria-label')).toBe('Settings')
  })

  it('opens a menu headed 語言 · Language listing each language in its own script, the current one checked', async () => {
    make()
    gear().click()
    await flushPromises()
    expect(gear().getAttribute('aria-expanded')).toBe('true')
    expect(menuEl()!.querySelector('.lc-head')!.textContent!.trim()).toBe('語言 · Language')
    expect(items().map((e) => e.textContent!.replace('✓', '').trim())).toEqual(['English', '繁體中文', '简体中文', '日本語'])
    expect(items().map((e) => e.getAttribute('lang'))).toEqual(['en', 'zh-Hant', 'zh-Hans', 'ja'])
    expect(items().map((e) => e.getAttribute('role'))).toEqual(Array(4).fill('menuitemradio'))
    expect(items().map((e) => e.getAttribute('aria-checked'))).toEqual(['false', 'true', 'false', 'false'])
    expect(items().map((e) => !!e.querySelector('.lc-check'))).toEqual([false, true, false, false])
  })

  it('focus opens on the current option', async () => {
    make()
    gear().click()
    await flushPromises()
    const list = menuEl()!.querySelector('[role="menu"]')!
    expect(document.activeElement).toBe(list)
    expect(list.getAttribute('aria-activedescendant')).toBe(items()[1].id)
  })

  it('picking a language switches the panel words and the page language at once, remembers it, closes and returns focus to the gear', async () => {
    const w = make()
    gear().click()
    await flushPromises()
    items()[3].querySelector<HTMLElement>('[data-pc-section="itemcontent"]')!.click()
    await flushPromises()
    expect(i18n.global.locale.value).toBe('ja')
    expect(document.documentElement.lang).toBe('ja')
    expect(JSON.parse(localStorage.getItem('plm.locale')!)).toBe('ja')
    expect(visible(w)).toBe(false)
    expect(gear().getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(gear())
  })

  it('↓ then Enter picks the next language; focus returns to the gear', async () => {
    make()
    gear().focus()
    key(gear(), 'ArrowDown')
    await flushPromises()
    const list = menuEl()!.querySelector('[role="menu"]')!
    key(list, 'ArrowDown')
    await flushPromises()
    expect(list.getAttribute('aria-activedescendant')).toBe(items()[2].id)
    key(list, 'End')
    await flushPromises()
    expect(list.getAttribute('aria-activedescendant')).toBe(items()[3].id)
    key(list, 'Home')
    await flushPromises()
    expect(list.getAttribute('aria-activedescendant')).toBe(items()[0].id)
    key(list, 'Enter')
    await flushPromises()
    expect(i18n.global.locale.value).toBe('en')
    expect(document.activeElement).toBe(gear())
  })

  it('Esc closes without changing the language, focus back on the gear; it is a popover layer', async () => {
    const w = make()
    gear().click()
    await flushPromises()
    key(menuEl()!.querySelector('[role="menu"]')!, 'Escape')
    await flushPromises()
    expect(visible(w)).toBe(false)
    expect(document.activeElement).toBe(gear())
    expect(i18n.global.locale.value).toBe('zh-TW')
    expect(localStorage.getItem('plm.locale')).toBeNull()

    gear().click()
    await flushPromises()
    expect(visible(w)).toBe(true)
    expect(handleEscape()).toBe(true)
    await flushPromises()
    expect(visible(w)).toBe(false)
    expect(gear().getAttribute('aria-expanded')).toBe('false')
    expect(handleEscape()).toBe(false)
  })

  it('the gear again closes it without a change', async () => {
    const w = make()
    gear().click()
    await flushPromises()
    gear().click()
    await flushPromises()
    expect(visible(w)).toBe(false)
    expect(i18n.global.locale.value).toBe('zh-TW')
  })
})
