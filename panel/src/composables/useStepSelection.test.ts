import { createTestingPinia } from '@pinia/testing'
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import toy from '../api/__fixtures__/toy-run.json'
import type { UiRun } from '../api/contract'
import { useCanvas } from '../stores/canvas'
import { useRun } from '../stores/run'
import { refKey, useSelection } from '../stores/selection'
import { useStepSelection } from './useStepSelection'

const mounted: { unmount(): void }[] = []
afterEach(() => mounted.splice(0).forEach((w) => w.unmount()))

async function make() {
  const C = defineComponent({
    setup() {
      useStepSelection()
      return () => h('div')
    },
  })
  const w = mount(C, { global: { plugins: [createTestingPinia({ createSpy: vi.fn, stubActions: false })] } })
  mounted.push(w)
  const run = useRun()
  run.doc = JSON.parse(JSON.stringify(toy)) as UiRun
  run.index = 7
  await flushPromises()
  return { run, sel: useSelection(), canvas: useCanvas() }
}
const keys = (sel: ReturnType<typeof useSelection>) => sel.items.map(refKey)

describe('useStepSelection', () => {
  it("scrubbing moves the selection to the step's state", async () => {
    const { run, sel } = await make()
    expect(keys(sel)).toEqual([])
    run.select(1)
    await flushPromises()
    expect(keys(sel)).toEqual(['state:list'])
    run.select(2)
    await flushPromises()
    expect(keys(sel)).toEqual(['state:result'])
    // a step on an unknown screen: nothing is selected (the inspector shows the step)
    run.select(5)
    await flushPromises()
    expect(keys(sel)).toEqual([])
  })

  it('keeps an incident, and the selection inside a state (level 2)', async () => {
    const { run, sel, canvas } = await make()
    sel.set([{ kind: 'incident', id: 'x' }])
    run.select(1)
    await flushPromises()
    expect(keys(sel)).toEqual(['incident:x'])
    canvas.level = { kind: 'state', id: 'menu' }
    sel.set([{ kind: 'node', state: 'menu', event: 'start', list: 'conditions', index: 0 }])
    run.select(2)
    await flushPromises()
    expect(keys(sel)).toEqual(['node:menu:start:conditions:0'])
  })

  it('level 2: a scrub keeps the selection (its ring) but the inspector shows the step', async () => {
    const { run, sel, canvas } = await make()
    canvas.level = { kind: 'state', id: 'menu' }
    sel.set([{ kind: 'node', state: 'menu', event: 'start', list: 'conditions', index: 0 }])
    expect(sel.showStep).toBe(false)
    run.select(2)
    await flushPromises()
    expect(keys(sel)).toEqual(['node:menu:start:conditions:0'])
    expect(sel.showStep).toBe(true)
    // an incident stays shown
    sel.set([{ kind: 'incident', id: 'x' }])
    run.select(1)
    await flushPromises()
    expect(sel.showStep).toBe(false)
  })

  it('a live step arriving does not move the selection', async () => {
    const { run, sel } = await make()
    sel.set([{ kind: 'state', id: 'menu' }])
    run.end()
    run.stepItem({ type: 'step', run: run.doc!.run!.id, seq: 7, state: 'list', status: 'running' } as never)
    await flushPromises()
    expect(keys(sel)).toEqual(['state:menu'])
  })
})
