import { createTestingPinia } from '@pinia/testing'
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import toy from '../api/__fixtures__/toy-run.json'
import type { UiRun } from '../api/contract'
import { useConnection } from '../stores/connection'
import { useRun } from '../stores/run'
import { useRecordedFrames } from './useInspect'

afterEach(() => vi.unstubAllGlobals())

describe('useRecordedFrames', () => {
  it('a failed load is not asked again on every step, only on the next snapshot', async () => {
    const fetch = vi.fn(async (_url: RequestInfo | URL) => new Response('{}', { status: 503 }))
    vi.stubGlobal('fetch', fetch)
    const asks = () => fetch.mock.calls.filter((c) => String(c[0]).includes('state-frames')).length
    const w = mount(
      defineComponent({
        setup() {
          useRecordedFrames()
          return () => h('div')
        },
      }),
      { global: { plugins: [createTestingPinia({ createSpy: vi.fn, stubActions: false })] } },
    )
    const run = useRun()
    run.doc = JSON.parse(JSON.stringify(toy)) as UiRun
    run.index = 0
    await flushPromises()
    expect(asks()).toBe(1)
    for (const i of [1, 2, 3, 4]) {
      run.index = i
      await flushPromises()
    }
    expect(asks()).toBe(1)
    useConnection().receive({ type: 'snapshot' })
    await flushPromises()
    expect(asks()).toBe(2)
    w.unmount()
  })
})
