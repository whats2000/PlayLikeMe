import { createTestingPinia } from '@pinia/testing'
import { flushPromises, mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import type { Op } from '../domain/ops'
import { i18n } from '../i18n'
import { useInspector } from '../stores/inspector'
import { useRun } from '../stores/run'
import FrameViewer from './FrameViewer.vue'

const op = (index: number, kind: Op['kind'], n: number): Op => ({
  key: `e:${index}`, event: 'e', index, n, kind, at: kind === 'key' ? null : [100, 100], to: null, notches: 3, press: 'Enter', how: 'done',
})
const THREE = [op(0, 'click', 1), op(1, 'key', 2), op(2, 'wheel', 3)]
const mounted: { unmount(): void }[] = []
let motion = '180ms'

async function make(ops: Op[], idle = false) {
  const w = mount(FrameViewer, {
    attachTo: document.body,
    props: { frameRef: 'run/r/abc', frameState: 'kept' as const, viewport: [640, 360] as [number, number], ops, idle },
    global: { plugins: [createTestingPinia({ createSpy: vi.fn, stubActions: false }), i18n, PrimeVue], stubs: { transition: false } },
  })
  mounted.push(w)
  await nextTick()
  return { w, ins: useInspector(), run: useRun() }
}
type W = Awaited<ReturnType<typeof make>>['w']
/** each mark: B bright, d faint; * moves */
const look = (w: W) =>
  THREE.map((o) => {
    const e = w.find(`[data-op="${o.key}"]`)
    const faint = w.find(o.kind === 'key' ? '.op-keys' : '.ops').classes('picked') && !e.classes('lit')
    return (faint ? 'd' : 'B') + (e.classes('play') ? '*' : '')
  }).join(' ')
const says = (w: W) => (w.find('.op-says').exists() ? w.get('.op-says').attributes('data-says') : null)
const press = (w: W, a: string) => w.get(`[data-a=op-${a}]`).trigger('click')

beforeEach(() => {
  vi.useFakeTimers()
  motion = '180ms'
  i18n.global.locale.value = 'en'
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(300)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(240)
  const real = getComputedStyle
  vi.stubGlobal('getComputedStyle', (e: Element, p?: string) => {
    const s = real(e, p)
    return new Proxy(s, { get: (o, k) => (k === 'getPropertyValue' ? (n: string) => (n === '--motion' ? motion : o.getPropertyValue(n)) : Reflect.get(o, k, o)) })
  })
})
afterEach(() => {
  mounted.splice(0).forEach((w) => w.unmount())
  document.body.innerHTML = ''
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})
const pass = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms)
  await nextTick()
}

describe('what a step did, on its frame', () => {
  it('after a rest each moves once, alone, in order; then all show', async () => {
    const { w } = await make(THREE)
    expect(look(w)).toBe('d d d')
    await pass(310)
    expect(look(w)).toBe('B* d d')
    await pass(540)
    expect(look(w)).toBe('d B* d')
    await pass(540)
    expect(look(w)).toBe('d d B*')
    await pass(540)
    expect(look(w)).toBe('B B B')
    await pass(5000)
    expect(look(w)).toBe('B B B')
  })

  it('one action alone is never faint', async () => {
    const { w } = await make([op(0, 'click', 0)])
    expect(w.get('.ops').classes('picked')).toBe(false)
    await pass(310)
    expect(w.get('.op').classes('play')).toBe(true)
    expect(w.get('.ops').classes('picked')).toBe(false)
  })

  it('hidden marks say so and stay hidden on the next step, without playing', async () => {
    const { w, ins, run } = await make(THREE)
    await press(w, 'toggle')
    expect(ins.opsOn).toBe(false)
    expect(w.get('.ops').classes('hid')).toBe(true)
    expect(says(w)).toBe('hidden')
    run.index = 3
    await w.setProps({ frameRef: 'run/r/def' })
    await pass(900)
    expect(says(w)).toBe('hidden')
    expect(w.find('.play').exists()).toBe(false)
  })

  it('turning them on plays the step; so does a replay, which turns them on', async () => {
    for (const how of ['toggle', 'replay']) {
      const { w, ins } = await make(THREE)
      await pass(5000)
      await press(w, 'toggle')
      await pass(300)
      await press(w, how)
      await pass(30)
      expect(ins.opsOn).toBe(true)
      expect(look(w)).toBe('B* d d')
      await pass(5000)
      expect(look(w)).toBe('B B B')
      expect(says(w)).toBe(null)
    }
  })

  it('an action pointed at in the list lights alone, also while the marks are hidden', async () => {
    const { w, ins } = await make(THREE)
    await pass(5000)
    await press(w, 'toggle')
    ins.opHot = 'e:2'
    await pass(30)
    expect(w.get('.ops').classes('hid')).toBe(false)
    expect(look(w)).toBe('d d B*')
    ins.opHot = null
    await pass(5000)
    expect(says(w)).toBe('hidden')
  })

  it('a step that did nothing says so and has no tools of its own', async () => {
    const { w } = await make([], true)
    expect(says(w)).toBe('none')
    expect(w.find('[data-a=op-replay]').exists()).toBe(false)
    expect(w.find('.fv-zoom').exists()).toBe(true)
    expect(says((await make([])).w)).toBe(null)      // not known: nothing said
    await w.setProps({ faint: true })                // another step's frame stands in
    await flushPromises()
    await pass(300)
    expect(says(w)).toBe(null)
  })

  it('an action whose place is not known says so', async () => {
    const { w } = await make([])
    await w.setProps({ lost: true })
    expect(says(w)).toBe('lost')
    expect(w.find('[data-a=op-replay]').exists()).toBe(false)
  })

  it("a stand-in picture shows its own step's marks when they are given as such, and they play once", async () => {
    const { w, run } = await make([])
    await w.setProps({ ops: THREE, faint: true, step: 4 })
    expect(w.find('.op').exists()).toBe(false)
    await w.setProps({ pictured: true })
    await pass(320)
    expect(look(w)).toBe('B* d d')
    await pass(5000)
    run.index = run.index + 1                        // the run moves on elsewhere: the same picture and step
    await pass(320)
    expect(look(w)).toBe('B B B')
  })

  it('reduced motion: nothing by itself; a replay lights each in turn instead of moving it', async () => {
    motion = '0ms'
    const { w } = await make(THREE)
    await pass(900)
    expect(look(w)).toBe('B B B')
    await press(w, 'replay')
    await pass(30)
    expect(look(w)).toBe('B d d')
    await pass(540)
    expect(look(w)).toBe('d B d')
  })

  it('following a live run that acts, nothing plays; an Observe run followed plays its new suggestions', async () => {
    for (const [mode, plays] of [['live', false], ['observe', true]] as const) {
      const { w, run } = await make([])
      run.doc = { run: { mode, status: 'running', steps: [] }, scenario: {} } as never
      run.follow = true
      await nextTick()
      await w.setProps({ ops: [op(0, 'click', 0)] })
      await pass(310)
      expect(w.find('.play').exists(), mode).toBe(plays)
    }
  })
})
