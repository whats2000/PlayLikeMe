import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, reactive, ref } from 'vue'
import { useLiveFrame } from './useLiveFrame'

let answers: ((r: { status: number }) => void)[] = []
const asked = vi.fn()
const revoked = vi.fn()
let n = 0
beforeEach(() => {
  answers = []
  n = 0
  asked.mockClear()
  revoked.mockClear()
  vi.stubGlobal('fetch', (u: string) => {
    asked(u)
    return new Promise((res) => answers.push((r) => res({ ...r, blob: async () => new Blob(['x']) })))
  })
  URL.createObjectURL = () => `blob:${++n}`
  URL.revokeObjectURL = revoked
})
enableAutoUnmount(afterEach)
afterEach(() => vi.unstubAllGlobals())

function make(id: string | null = 'r1') {
  const p = reactive({ id, stay: false, tick: 0, max: 300 })
  const src = ref<string | null>(null)
  const w = mount(defineComponent({
    setup() {
      useLiveFrame(src, () => p.id, () => p.stay, () => p.tick, () => p.max)
      return () => h('div')
    },
  }))
  return { p, src, w }
}
const answer = async (status = 200) => {
  answers.shift()!({ status })
  await flushPromises()
}

describe('useLiveFrame', () => {
  it('asks once per step and one at a time: steps during a slow answer make one more request', async () => {
    const { p, src } = make()
    expect(asked.mock.calls).toEqual([['/frames/live/r1?max=300']])
    for (let i = 1; i <= 3; i++) {
      p.tick = i
      await flushPromises()
    }
    expect(asked).toHaveBeenCalledTimes(1)
    await answer()
    expect(src.value).toBe('blob:1')
    expect(asked).toHaveBeenCalledTimes(2)
    await answer()
    expect(src.value).toBe('blob:2')
    expect(asked).toHaveBeenCalledTimes(2)
  })

  it('asks nothing without a run, nor while the page is hidden; shown again it asks at once', async () => {
    const { p } = make(null)
    p.tick = 1
    await flushPromises()
    expect(asked).not.toHaveBeenCalled()
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    p.id = 'r1'
    await flushPromises()
    expect(asked).not.toHaveBeenCalled()
    hidden.mockRestore()
    document.dispatchEvent(new Event('visibilitychange'))
    expect(asked).toHaveBeenCalledTimes(1)
  })

  it('the last picture stays while told to, and goes with the run otherwise', async () => {
    const { p, src } = make()
    await answer()
    p.stay = true
    p.id = null
    await flushPromises()
    expect(src.value).toBe('blob:1')
    p.stay = false
    await flushPromises()
    expect(src.value).toBeNull()
    expect(revoked).toHaveBeenCalledWith('blob:1')
  })

  it('a run the engine has no picture of is not asked again; no answer keeps the last one', async () => {
    const { p, src } = make()
    await answer()
    p.tick = 1
    await flushPromises()
    await answer(500)
    expect(src.value).toBe('blob:1')
    p.tick = 2
    await flushPromises()
    await answer(404)
    expect(src.value).toBeNull()
    p.tick = 3
    await flushPromises()
    expect(asked).toHaveBeenCalledTimes(3)
  })

  it('gone with its view: the picture is let go and a late answer makes none', async () => {
    const { p, w } = make()
    await answer()
    p.tick = 1
    await flushPromises()
    w.unmount()
    await answer()
    expect(revoked).toHaveBeenCalledWith('blob:1')
    expect(n).toBe(1)
  })
})
