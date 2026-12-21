import { flushPromises, mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import Menu from 'primevue/menu'
import Popover from 'primevue/popover'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../api/client'
import { DEFAULTS, useFrameKeep } from '../stores/frameKeep'
import { handleEscape } from '../domain/escStack'
import { initTheme, theme } from '../composables/useTheme'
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
const menuEl = () => document.querySelector<HTMLElement>('.sm-menu')
const rows = () => [...document.querySelectorAll<HTMLElement>('.sm-menu li[data-pc-section="item"]')]
const seg = () => document.querySelector<HTMLElement>('.sm-menu [role="group"]')!
const segBtns = () => [...seg().querySelectorAll<HTMLButtonElement>('button')]
const items = () => [...document.querySelectorAll<HTMLElement>('.sm-menu li[role="menuitemradio"]')]
const visible = (w: ReturnType<typeof make>) => (w.findComponent(Menu).vm as unknown as { overlayVisible: boolean }).overlayVisible
const key = (el: Element, k: string, code = k) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, code, bubbles: true, cancelable: true }))

let offTheme: () => void
beforeEach(() => {
  setActivePinia(createPinia())
  vi.spyOn(api, 'frameSettings').mockResolvedValue({ ...DEFAULTS })
  vi.spyOn(api, 'frameUsage').mockResolvedValue({ used: 0, protected: 0, free: 1, total: 2, rate: 0 })
  localStorage.clear()
  setLocale('zh-TW', false)
  document.documentElement.classList.remove('dark')
  offTheme = initTheme()
})
afterEach(() => {
  offTheme()
  vi.restoreAllMocks()
  document.documentElement.classList.remove('dark')
  mounted.splice(0).forEach((w) => w.unmount())
  document.body.innerHTML = ''
  localStorage.clear()
  i18n.global.locale.value = 'en'
})

describe('SettingsMenu', () => {
  it('is an icon-only gear named in the panel language alone', async () => {
    make()
    expect(gear().textContent!.trim()).toBe('')
    expect(gear().getAttribute('aria-label')).toBe('設定')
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
    expect([...menuEl()!.querySelectorAll('.sm-head')].map((e) => e.textContent!.trim())).toEqual(['主題', '語言 · Language'])
    expect(items().map((e) => e.textContent!.replace('✓', '').trim())).toEqual(['English', '繁體中文', '简体中文', '日本語', '한국어'])
    expect(items().map((e) => e.getAttribute('lang'))).toEqual(['en', 'zh-Hant', 'zh-Hans', 'ja', 'ko'])
    expect(items().map((e) => e.getAttribute('role'))).toEqual(Array(5).fill('menuitemradio'))
    expect(items().map((e) => e.getAttribute('aria-checked'))).toEqual(['false', 'true', 'false', 'false', 'false'])
    expect(items().map((e) => !!e.querySelector('.sm-check'))).toEqual([false, true, false, false, false])
  })

  it('focus opens on the current option', async () => {
    make()
    gear().click()
    await flushPromises()
    const list = menuEl()!.querySelector('[role="menu"]')!
    expect(document.activeElement).toBe(list)
    expect(list.getAttribute('aria-activedescendant')).toBe(items()[1].id)
  })

  it('the menu is named 設定, whatever its groups', async () => {
    make()
    gear().click()
    await flushPromises()
    expect(menuEl()!.querySelector('[role="menu"]')!.getAttribute('aria-label')).toBe('設定')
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
    // 進階… comes last
    expect(list.getAttribute('aria-activedescendant')).toBe(document.querySelector('.sm-menu li[aria-haspopup="dialog"]')!.id)
    key(list, 'ArrowUp')
    await flushPromises()
    expect(list.getAttribute('aria-activedescendant')).toBe(items()[4].id)
    key(list, 'Home')
    await flushPromises()
    // the theme row comes first
    expect(list.getAttribute('aria-activedescendant')).toBe(rows()[0].id)
    key(list, 'ArrowDown')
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

  describe('theme group', () => {
    const open = async () => {
      const w = make()
      gear().click()
      await flushPromises()
      return w
    }
    const pressed = () => segBtns().map((b) => b.getAttribute('aria-pressed'))

    it('sits above the languages: a labelled group of three real buttons, 系統 pressed by default', async () => {
      await open()
      expect(rows()[0]).toBe(seg().closest('li'))
      expect(rows().length).toBe(7)   // the theme, five languages, 進階…
      expect(seg().getAttribute('aria-label')).toBe('主題')
      expect(segBtns().map((b) => b.tagName + b.type)).toEqual(Array(3).fill('BUTTONbutton'))
      expect(segBtns().map((b) => b.textContent!.trim())).toEqual(['系統', '淺色', '深色'])
      expect(segBtns().every((b) => !!b.querySelector('svg[aria-hidden="true"]'))).toBe(true)
      expect(pressed()).toEqual(['true', 'false', 'false'])
    })

    it('has all four locales', async () => {
      await open()
      for (const [l, head, names] of [
        ['en', 'Theme', ['System', 'Light', 'Dark']],
        ['zh-CN', '主题', ['系统', '浅色', '深色']],
        ['ja', 'テーマ', ['システム', 'ライト', 'ダーク']],
      ] as const) {
        setLocale(l, false)
        await flushPromises()
        expect(seg().getAttribute('aria-label')).toBe(head)
        expect(segBtns().map((b) => b.textContent!.trim())).toEqual(names)
      }
    })

    it('picking 深色 applies it live, remembers it, presses it - and the menu stays open', async () => {
      const w = await open()
      segBtns()[2].click()
      await flushPromises()
      expect(document.documentElement.classList.contains('dark')).toBe(true)
      expect(theme.value).toBe('dark')
      expect(JSON.parse(localStorage.getItem('plm.theme')!)).toBe('dark')
      expect(pressed()).toEqual(['false', 'false', 'true'])
      expect(visible(w)).toBe(true)
      expect(gear().getAttribute('aria-expanded')).toBe('true')
      expect(i18n.global.locale.value).toBe('zh-TW')
      segBtns()[1].click()
      await flushPromises()
      expect(document.documentElement.classList.contains('dark')).toBe(false)
      expect(pressed()).toEqual(['false', 'true', 'false'])
      expect(visible(w)).toBe(true)
    })

    it('one thumb slides to the picked theme instead of each button repainting', async () => {
      await open()
      const thumb = () => document.querySelector<HTMLElement>('.sm-seg [data-thumb]')!
      expect(document.querySelectorAll('.sm-seg [data-thumb]')).toHaveLength(1)
      const at = thumb().getAttribute('data-index')
      segBtns()[2].click()
      await flushPromises()
      expect(thumb().getAttribute('data-index')).toBe('2')
      expect(at).not.toBe('2')
    })

    it('a click on the track between the buttons does not close it either', async () => {
      const w = await open()
      seg().click()
      await flushPromises()
      expect(visible(w)).toBe(true)
    })

    it('a language pick still closes it and leaves the theme alone', async () => {
      const w = await open()
      segBtns()[2].click()
      items()[0].querySelector<HTMLElement>('[data-pc-section="itemcontent"]')!.click()
      await flushPromises()
      expect(i18n.global.locale.value).toBe('en')
      expect(visible(w)).toBe(false)
      expect(theme.value).toBe('dark')
    })

    it('focus still opens on the current language, not on the theme row', async () => {
      await open()
      const list = menuEl()!.querySelector('[role="menu"]')!
      expect(list.getAttribute('aria-activedescendant')).toBe(items()[1].id)
      expect(rows().map((r) => r.id)).toContain(list.getAttribute('aria-activedescendant'))
    })

    it('with the theme row active, ← → move the choice (not past either end); Enter changes nothing and the menu stays', async () => {
      const w = await open()
      const list = menuEl()!.querySelector('[role="menu"]')!
      key(list, 'Home')
      await flushPromises()
      expect(list.getAttribute('aria-activedescendant')).toBe(rows()[0].id)
      key(list, 'ArrowLeft')
      await flushPromises()
      expect(pressed()).toEqual(['true', 'false', 'false'])
      key(list, 'ArrowRight')
      key(list, 'ArrowRight')
      key(list, 'ArrowRight')
      await flushPromises()
      expect(pressed()).toEqual(['false', 'false', 'true'])
      expect(document.documentElement.classList.contains('dark')).toBe(true)
      key(list, 'ArrowLeft')
      await flushPromises()
      expect(pressed()).toEqual(['false', 'true', 'false'])
      key(list, 'Enter')
      await flushPromises()
      expect(visible(w)).toBe(true)
      expect(document.activeElement).toBe(list)
      expect(pressed()).toEqual(['false', 'true', 'false'])
    })

    it('← → on a language row do nothing', async () => {
      await open()
      const list = menuEl()!.querySelector('[role="menu"]')!
      key(list, 'ArrowRight')
      await flushPromises()
      expect(pressed()).toEqual(['true', 'false', 'false'])
    })

    it('Esc closes it with the theme as it was picked', async () => {
      const w = await open()
      segBtns()[2].click()
      await flushPromises()
      key(menuEl()!.querySelector('[role="menu"]')!, 'Escape')
      await flushPromises()
      expect(visible(w)).toBe(false)
      expect(document.documentElement.classList.contains('dark')).toBe(true)
    })
  })
})

describe('SettingsMenu > 進階…', () => {
  // the popover watches its content's size; jsdom has no ResizeObserver
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  })
  afterEach(() => vi.unstubAllGlobals())
  const advEl = () => document.querySelector<HTMLElement>('.sm-adv')
  const advOpen = (w: ReturnType<typeof make>) => (w.findComponent(Popover).vm as unknown as { visible: boolean }).visible
  const advRow = () => document.querySelector<HTMLElement>('.sm-menu li[aria-haspopup="dialog"]')!
  async function wait() {
    for (let i = 0; i < 3; i++) {
      await flushPromises()
      await new Promise((r) => setTimeout(r, 10))
    }
  }

  it('ends the menu, after a line, with 進階… that opens a panel of its own', async () => {
    make()
    gear().click()
    await flushPromises()
    expect(advRow().textContent!.trim()).toBe('進階…')
    expect(advRow().getAttribute('role')).toBe('menuitem')
    expect(advRow().previousElementSibling!.getAttribute('data-pc-section')).toBe('separator')
    expect(advRow().querySelector('.sm-go')).not.toBeNull()
  })

  it('進階… opens Advanced in place of the menu, from the gear', async () => {
    const w = make()
    gear().click()
    await flushPromises()
    advRow().querySelector<HTMLElement>('a')!.click()
    await wait()
    expect(visible(w)).toBe(false)
    expect(advEl()!.querySelector('[data-a="advanced"]')).not.toBeNull()
  })

  it('the gear while Advanced is open closes it and opens the menu in its place', async () => {
    const w = make()
    gear().click()
    await flushPromises()
    advRow().querySelector<HTMLElement>('a')!.click()
    await wait()
    gear().click()
    await wait()
    expect(advOpen(w)).toBe(false)
    expect(visible(w)).toBe(true)
  })

  it('Esc closes Advanced and gives the gear the focus', async () => {
    const w = make()
    gear().click()
    await flushPromises()
    advRow().querySelector<HTMLElement>('a')!.click()
    await wait()
    expect(advOpen(w)).toBe(true)
    expect(handleEscape()).toBe(true)
    await wait()
    expect(advOpen(w)).toBe(false)
    expect(document.activeElement).toBe(gear())
  })

  it('another part of the panel can ask for it (整理 on the disk row)', async () => {
    make()
    useFrameKeep().openAsked++
    await wait()
    expect(advEl()!.querySelector('[data-a="advanced"]')).not.toBeNull()
  })
})
