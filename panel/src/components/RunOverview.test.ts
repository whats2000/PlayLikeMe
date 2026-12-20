import { createTestingPinia } from '@pinia/testing'
import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { api } from '../api/client'
import { i18n } from '../i18n'
import { useRun } from '../stores/run'
import { glance, longRun } from '../testing/longRun'
import RunOverview from './RunOverview.vue'

const live = (seq: number) => ({ type: 'step', run: 'toy-0001', seq, t_ms: seq * 1000, state: 'menu', status: 'running', fired: [], acts: [{}], frame: null, swapped: false })
let total = 80
beforeEach(() => {
  localStorage.clear()
  document.documentElement.style.setProperty('--motion', '180ms')
  total = 80
  vi.spyOn(api, 'uiRun').mockImplementation(async (_s, _r, ms) => longRun(ms, total))
  vi.spyOn(api, 'uiOverview').mockImplementation(async (_s, _r, ms) => glance(ms, total))
})
afterEach(() => {
  document.documentElement.style.removeProperty('--motion')
  vi.restoreAllMocks()
})

async function open() {
  const pinia = createTestingPinia({ createSpy: vi.fn, stubActions: false })
  const r = useRun()
  await r.load('toy', 'toy-0001')
  const w = mount(RunOverview, { global: { plugins: [pinia, i18n] }, attachTo: document.body })
  const bars = () => w.findAll('.ov-bar').map((b) => (b.element as HTMLElement).style)
  return { r, w, bars }
}

describe('RunOverview', () => {
  it('when a bar comes to stand for more, the ones before run together into it', async () => {
    const { r, w, bars } = await open()
    const before = bars().length
    expect([r.bars.ms, before]).toEqual([1000, 80])
    r.stepItems([live(80), live(81), live(82)])
    expect(r.bars.ms).toBe(2000)
    // still the old pieces, every other gap closing
    await vi.waitFor(() => expect(bars().filter((b) => b.borderRightWidth === '0px').length).toBeGreaterThan(35), { interval: 5 })
    expect(bars().length).toBeGreaterThanOrEqual(before)
    await vi.waitFor(() => expect(bars().length).toBeLessThan(45))
    expect(new Set(bars().map((b) => b.borderRightWidth))).toEqual(new Set(['1px']))
    w.unmount()
  })

  it('with reduced motion the new ones are there at once', async () => {
    document.documentElement.style.setProperty('--motion', '0ms')
    const { r, w, bars } = await open()
    r.stepItems([live(80), live(81), live(82)])
    await nextTick()
    expect(bars().length).toBeLessThan(45)
    w.unmount()
  })

  it('the box moves by plain shares: a max() in one nests without end when steps come faster than it moves', async () => {
    total = 2000
    const { w } = await open()
    const { left, width } = (w.find('.ov-box').element as HTMLElement).style
    expect(left).toMatch(/^[\d.]+%$/)
    expect(width).toMatch(/^[\d.]+%$/)
    w.unmount()
  })

  it('another run is drawn at once', async () => {
    const { r, w, bars } = await open()
    total = 400
    vi.mocked(api.uiRun).mockImplementation(async (_s, _r, ms) => { const d = longRun(ms, total); d.run!.id = 'toy-0002'; return d })
    await r.load('toy', 'toy-0002')
    await nextTick()
    await nextTick()
    expect([r.bars.ms, new Set(bars().map((b) => b.borderRightWidth))]).toEqual([5000, new Set(['1px'])])
    w.unmount()
  })
})
