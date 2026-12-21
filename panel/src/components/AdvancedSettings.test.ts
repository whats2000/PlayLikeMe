import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import PrimeVue from 'primevue/config'
import Slider from 'primevue/slider'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../api/client'
import type { FrameSettings, FrameUsage } from '../api/contract'
import { i18n, setLocale } from '../i18n'
import { DEFAULTS, GB, SAVE_MS, useFrameKeep } from '../stores/frameKeep'
import { useToasts } from '../stores/toasts'
import AdvancedSettings from './AdvancedSettings.vue'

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

async function settle() {
  await flushPromises()
  await new Promise((r) => setTimeout(r, SAVE_MS + 20))
  await flushPromises()
}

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
    const sliders = w.findAllComponents(Slider)
    sliders[0].vm.$emit('update:modelValue', 12)
    await settle()
    expect(put).toHaveBeenLastCalledWith({ keep_minutes: 12 })
    sliders[1].vm.$emit('update:modelValue', 30)
    await settle()
    expect(put).toHaveBeenLastCalledWith({ per_screen: 30 })
    sliders[2].vm.$emit('update:modelValue', 6)
    await settle()
    expect(put).toHaveBeenLastCalledWith({ runs_keep: 6 })
    await $(w, 'limit-on').find('input').trigger('change')
    await settle()
    expect(put).toHaveBeenLastCalledWith({ limit_gb: 100 })
    w.findAllComponents(Slider)[3].vm.$emit('update:modelValue', 40)
    await settle()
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
})
