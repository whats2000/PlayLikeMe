import { createTestingPinia } from '@pinia/testing'
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { computed, defineComponent, h, ref } from 'vue'
import toy from '../api/__fixtures__/toy-run.json'
import { api } from '../api/client'
import type { UiRule, UiRun } from '../api/contract'
import { useConnection } from '../stores/connection'
import { useRun } from '../stores/run'
import { useRecordedFrames, useStepRules } from './useInspect'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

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

describe('useStepRules on a live run', () => {
  async function make() {
    const answers: ((r: UiRule[] | null) => void)[] = []
    vi.spyOn(api, 'step').mockImplementation(() => new Promise((r) => answers.push(r)) as never)
    const key = ref('a')
    let out!: ReturnType<typeof useStepRules>
    const seen: string[] = []
    const w = mount(
      defineComponent({
        setup() {
          const run = useRun()
          out = useStepRules(computed(() => (run.doc?.run ? run.index : -1)), () => key.value)
          return () => {
            seen.push(`${out.at.value}:${out.pending.value ? '…' : out.rules.value?.[0]?.event_id}`)
            return h('div')
          }
        },
      }),
      { global: { plugins: [createTestingPinia({ createSpy: vi.fn, stubActions: false })] } },
    )
    const run = useRun()
    const doc = JSON.parse(JSON.stringify(toy)) as UiRun
    for (const s of doc.run!.steps) s.rules = null
    doc.run!.steps[0].rules = [{ event_id: 'first' } as UiRule]
    run.doc = doc
    run.index = 0
    await flushPromises()
    seen.length = 0
    return { run, out, key, answers, seen, w }
  }

  it('the step, its rules and pending change together: never a moment of "…" between two steps', async () => {
    const { run, out, answers, seen, w } = await make()
    run.index = 1
    await flushPromises()
    expect([out.at.value, out.pending.value, out.rules.value?.[0].event_id]).toEqual([0, false, 'first'])
    answers[0]([{ event_id: 'second' } as UiRule])
    await flushPromises()
    expect([out.at.value, out.pending.value, out.rules.value?.[0].event_id]).toEqual([1, false, 'second'])
    expect(seen).toEqual(['1:second'])
    w.unmount()
  })

  it('what belonged to another state is not kept', async () => {
    const { run, out, key, w } = await make()
    key.value = 'b'
    run.index = 1
    await flushPromises()
    expect([out.at.value, out.pending.value]).toEqual([1, true])
    w.unmount()
  })
})
