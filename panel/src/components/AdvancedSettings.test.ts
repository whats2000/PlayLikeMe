import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import PrimeVue from 'primevue/config'
import Slider from 'primevue/slider'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../api/client'
import type { FrameSettings, FrameUsage } from '../api/contract'
import { takenHere } from '../domain/takenHere'
import { i18n, setLocale } from '../i18n'
import { DEFAULTS, GB, useFrameKeep } from '../stores/frameKeep'
import { useToasts } from '../stores/toasts'
import AdvancedSettings from './AdvancedSettings.vue'
import UnitNumber from './UnitNumber.vue'

const usage = (u: Partial<FrameUsage> = {}): FrameUsage => ({ used: 48.2 * GB, protected: 16.7 * GB, free: 45 * GB, total: 500 * GB, rate: 1.1, ...u })
let put: ReturnType<typeof vi.fn>

function make() {
  return mount(AdvancedSettings, { attachTo: document.body, global: { plugins: [i18n, PrimeVue], stubs: { transition: false } } })
}
const $ = (w: ReturnType<typeof make>, a: string) => w.find(`[data-a="${a}"]`)

beforeEach(() => {
  setActivePinia(createPinia())
  setLocale('zh-TW', false)
  vi.spyOn(api, 'frameSettings').mockResolvedValue({ ...DEFAULTS })
  vi.spyOn(api, 'frameUsage').mockResolvedValue(usage())
  put = vi.fn(async (c: Partial<FrameSettings>) => ({ ...useFrameKeep().settings, ...c }) as FrameSettings)
  vi.spyOn(api, 'setFrameSettings').mockImplementation(put as never)
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
  i18n.global.locale.value = 'en'
})

/** the clear row's cross-fade is done */
async function swapped() {
  for (let i = 0; i < 3; i++) {
    await flushPromises()
    await new Promise((r) => setTimeout(r, 150))
  }
}

const settle = flushPromises
/** drag slider `i` to `v` and let go */
async function drag(w: ReturnType<typeof make>, i: number, v: number) {
  const s = w.findAllComponents(Slider)[i]
  s.vm.$emit('update:modelValue', v)
  s.vm.$emit('slideend', { value: v })
  await settle()
}
const boxOf = (w: ReturnType<typeof make>, i: number) => w.findAll('.un input')[i]
async function type(w: ReturnType<typeof make>, i: number, text: string) {
  ;(boxOf(w, i).element as HTMLInputElement).value = ''
  for (const ch of text) await boxOf(w, i).trigger('keypress', { key: ch, code: `Digit${ch}` })
}
const note = (w: ReturnType<typeof make>, row: string) => w.find(`[data-row="${row}"]`).text()

describe('Settings > Advanced', () => {
  it('two groups under small headers: 保留 and 磁碟空間', async () => {
    const w = make()
    await flushPromises()
    expect(w.findAll('.adv-h').map((h) => h.text())).toEqual(['保留', '磁碟空間'])
    expect($(w, 'used').text()).toBe('48.2 GB')
  })

  it('the unit switch keeps both values, and the box and slider follow it', async () => {
    const w = make()
    await flushPromises()
    await $(w, 'unit-count').trigger('click')
    await settle()
    expect(put).toHaveBeenCalledWith({ keep_by: 'count' })
    const box = w.find('.un input').element as HTMLInputElement
    expect(box.value).toBe('300')
    expect(w.findComponent(Slider).props('max')).toBe(5000)
    expect(w.find('.un-u').text()).toBe('張')
    expect($(w, 'approx').classes()).toContain('on')
    expect($(w, 'approx').text()).toBe('照最近的速度，約 5 分鐘')
    await $(w, 'unit-time').trigger('click')
    await flushPromises()
    expect((w.find('.un input').element as HTMLInputElement).value).toBe('5')
    expect(useFrameKeep().settings.keep_count).toBe(300)
  })

  it('each control writes its own key', async () => {
    const w = make()
    await flushPromises()
    await drag(w, 0, 12)
    expect(put).toHaveBeenLastCalledWith({ keep_minutes: 12 })
    await drag(w, 1, 30)
    expect(put).toHaveBeenLastCalledWith({ per_screen: 30 })
    await drag(w, 2, 6)
    expect(put).toHaveBeenLastCalledWith({ runs_keep: 6 })
    await drag(w, 3, 30)
    expect(put).toHaveBeenLastCalledWith({ inbox_keep_days: 30 })
    await $(w, 'limit-on').find('input').trigger('change')
    await settle()
    expect(put).toHaveBeenLastCalledWith({ limit_gb: 100 })
    await drag(w, 4, 40)
    expect(put).toHaveBeenLastCalledWith({ limit_gb: 40 })
  })

  it('a limit under what the frames take says so', async () => {
    const w = make()
    await flushPromises()
    expect($(w, 'over').classes()).not.toContain('on')
    useFrameKeep().settings.limit_gb = 40
    await flushPromises()
    expect($(w, 'limit-fold').classes()).toContain('on')
    expect($(w, 'over').classes()).toContain('on')
    expect($(w, 'used').classes()).toContain('warn')
  })

  it('Clear now asks on its own line, then clears and says how much', async () => {
    const clear = vi.spyOn(api, 'clearFrames').mockResolvedValue({ freed: 31.5 * GB })
    const w = make()
    await flushPromises()
    await $(w, 'clear-now').trigger('click')
    await swapped()
    expect(w.find('.adv-ask').text()).toBe('清除約 31.5 GB？無法復原')
    expect(clear).not.toHaveBeenCalled()
    await $(w, 'clear-no').trigger('click')
    await swapped()
    expect($(w, 'clear-now').exists()).toBe(true)
    await $(w, 'clear-now').trigger('click')
    await swapped()
    vi.mocked(api.frameUsage).mockResolvedValue(usage({ used: 16.7 * GB }))
    await $(w, 'clear-yes').trigger('click')
    await swapped()
    expect(clear).toHaveBeenCalledTimes(1)
    expect(useToasts().items.map((x) => x.text)).toEqual(['已清除 31.5 GB'])
    expect($(w, 'used').text()).toBe('16.7 GB')
    expect($(w, 'clear-now').attributes('disabled')).toBeDefined()
  })

  it('更多 folds out the frames of each screen and the runs kept', async () => {
    const w = make()
    await flushPromises()
    expect($(w, 'more-fold').attributes('inert')).toBeDefined()
    await $(w, 'more').trigger('click')
    expect($(w, 'more-fold').classes()).toContain('on')
    expect($(w, 'more-fold').attributes('inert')).toBeUndefined()
  })

  it('更多 has how many days the inbox keeps what the agent dealt with, after the runs kept', async () => {
    const w = make()
    await flushPromises()
    expect(w.findAll('[data-a="more-fold"] .adv-l').map((l) => l.text())).toEqual(['每個畫面最近幾張', '每個腳本保留幾次執行', 'Agent 收件匣處理完的留幾天'])
    const sl = w.findAllComponents(Slider)[3]
    expect([sl.props('min'), sl.props('max'), sl.props('modelValue')]).toEqual([1, 90, 7])
    const days = w.findAllComponents(UnitNumber)[3]
    expect([days.props('min'), days.props('max'), days.props('modelValue'), days.props('unit')]).toEqual([1, 90, 7, '天'])
  })

  it('a number being typed is only shown: Enter saves it, never the 3 of a 30', async () => {
    const w = make()
    await flushPromises()
    await type(w, 3, '3')
    await new Promise((r) => setTimeout(r, 700))
    expect(w.findAllComponents(Slider)[3].props('modelValue')).toBe(3)
    expect(put).not.toHaveBeenCalled()
    await type(w, 3, '30')
    await boxOf(w, 3).trigger('keydown', { key: 'Enter', code: 'Enter' })
    await settle()
    expect(put.mock.calls).toEqual([[{ inbox_keep_days: 30 }]])
    expect(w.findAll('button').map((b) => b.text())).not.toContain('套用')
  })

  it('leaving the box saves too, once', async () => {
    const w = make()
    await flushPromises()
    await type(w, 2, '4')
    await boxOf(w, 2).trigger('blur')
    await settle()
    expect(put.mock.calls).toEqual([[{ runs_keep: 4 }]])
  })

  it('Esc puts back the value kept and is not the panel’s; with nothing to put back it is', async () => {
    const w = make()
    await flushPromises()
    const el = boxOf(w, 3).element as HTMLInputElement
    const esc = () => {
      const e = new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true })
      el.dispatchEvent(e)
      return takenHere(e)
    }
    el.focus()
    for (const text of ['3', '999']) {
      await type(w, 3, text)
      expect(esc()).toBe(true)
      await settle()
      expect(el.value).toBe('7')
      expect(document.activeElement).toBe(el)
    }
    expect(esc()).toBe(false)
    expect(document.activeElement).not.toBe(el)
    await settle()
    expect(put).not.toHaveBeenCalled()
  })

  it('a slider is saved when it is let go, not on the way', async () => {
    const w = make()
    await flushPromises()
    const s = w.findAllComponents(Slider)[3]
    for (const v of [5, 2, 1, 14]) s.vm.$emit('update:modelValue', v)
    await new Promise((r) => setTimeout(r, 700))
    expect(put).not.toHaveBeenCalled()
    s.vm.$emit('slideend', { value: 14 })
    await settle()
    expect(put.mock.calls).toEqual([[{ inbox_keep_days: 14 }]])
  })

  it('the keys on a slider save once they rest, or when Advanced closes before that', async () => {
    const w = make()
    await flushPromises()
    const handle = () => w.findAll('[role="slider"]')[3]
    for (let i = 0; i < 3; i++) await handle().trigger('keydown', { code: 'ArrowRight', key: 'ArrowRight' })
    expect(put).not.toHaveBeenCalled()
    await new Promise((r) => setTimeout(r, 700))
    expect(put.mock.calls).toEqual([[{ inbox_keep_days: 10 }]])
    await handle().trigger('keydown', { code: 'ArrowRight', key: 'ArrowRight' })
    w.unmount()
    await settle()
    expect(put).toHaveBeenLastCalledWith({ inbox_keep_days: 11 })
  })

  it('its row says saving, then saved and what it cleared, then nothing; no other row does', async () => {
    let answer = (_: number) => {}
    put.mockImplementation((ch: Partial<FrameSettings>) => new Promise((r) => (answer = (n) => r({ ...DEFAULTS, ...ch, inbox_cleared: n }))))
    const w = make()
    await flushPromises()
    vi.useFakeTimers()
    void drag(w, 3, 3)
    await vi.advanceTimersByTimeAsync(0)
    expect([note(w, 'inbox'), note(w, 'runs')]).toEqual(['儲存中…', ''])
    answer(4)
    await vi.advanceTimersByTimeAsync(300)
    expect(note(w, 'inbox')).toBe('已儲存，清掉 4 則')
    await vi.advanceTimersByTimeAsync(4300)
    expect(note(w, 'inbox')).toBe('')
    void drag(w, 2, 5)
    await vi.advanceTimersByTimeAsync(0)
    answer(0)
    await vi.advanceTimersByTimeAsync(300)
    expect(note(w, 'runs')).toBe('已儲存')
    await vi.advanceTimersByTimeAsync(2300)
    expect(note(w, 'runs')).toBe('')
    expect(useToasts().items).toEqual([])
  })

  it('one that fails says so in a toast, and the value goes back', async () => {
    put.mockRejectedValue(new Error('offline'))
    const w = make()
    await flushPromises()
    await drag(w, 3, 3)
    await settle()
    expect(useToasts().items.map((x) => x.text)).toEqual(['無法儲存設定：offline'])
    expect((boxOf(w, 3).element as HTMLInputElement).value).toBe('7')
    expect(w.find('[data-row="inbox"] [data-note="saved"]').exists()).toBe(false)
  })
})
