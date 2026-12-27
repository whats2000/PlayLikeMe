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

  it('nothing selected before a scrub: back to live selects nothing again', async () => {
    const { run, sel } = await make()
    run.select(1)
    await flushPromises()
    run.select(2)
    await flushPromises()
    expect(keys(sel)).toEqual(['state:result'])
    run.goLive()
    await flushPromises()
    expect(run.follow).toBe(true)
    expect(keys(sel)).toEqual([])
  })

  it('cleared by the author while looking back: back to live selects nothing', async () => {
    const { run, sel } = await make()
    run.doc = { ...run.doc!, run: { ...run.doc!.run!, steps: run.steps.slice(0, 4) } }
    run.index = 3
    await flushPromises()
    sel.set([{ kind: 'state', id: 'result' }])
    run.select(1)
    await flushPromises()
    expect(keys(sel)).toEqual(['state:list'])
    sel.clear()
    run.goLive()
    await flushPromises()
    expect(keys(sel)).toEqual([])
  })

  it('something picked meanwhile: back to live selects the state the run is on, as ever', async () => {
    const { run, sel } = await make()
    run.doc = { ...run.doc!, run: { ...run.doc!.run!, steps: run.steps.slice(0, 4) } }
    run.index = 3
    await flushPromises()
    run.select(1)
    await flushPromises()
    sel.set([{ kind: 'state', id: 'result' }])
    run.goLive()
    await flushPromises()
    expect(keys(sel)).toEqual(['state:menu'])
  })

  it('going to the step a picture is of keeps the selection, once', async () => {
    const { run, sel } = await make()
    sel.set([{ kind: 'state', id: 'menu' }])
    sel.stay = true
    run.select(1)
    await flushPromises()
    expect(keys(sel)).toEqual(['state:menu'])
    expect(sel.stay).toBe(false)
    run.select(2)
    await flushPromises()
    expect(keys(sel)).toEqual(['state:result'])
  })

  it('keeps a change, and the selection inside a state (level 2)', async () => {
    const { run, sel, canvas } = await make()
    sel.set([{ kind: 'change', n: 1 }])
    run.select(1)
    await flushPromises()
    expect(keys(sel)).toEqual(['change:1'])
    canvas.level = { kind: 'state', id: 'menu' }
    sel.set([{ kind: 'node', state: 'menu', event: 'start', list: 'conditions', index: 0 }])
    run.select(2)
    await flushPromises()
    expect(keys(sel)).toEqual(['node:menu:start:conditions:0'])
  })

  it("after an incident's jump nothing is selected though the step is on a screen the run knows; the next scrub selects again", async () => {
    const { run, sel } = await make()
    // what the jump does: it clears, then moves the timeline
    sel.clear()
    sel.bare = true
    run.select(1)
    await flushPromises()
    expect(keys(sel)).toEqual([])
    expect(sel.bare).toBe(false)
    run.select(2)
    await flushPromises()
    expect(keys(sel)).toEqual(['state:result'])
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
    // a change stays shown
    sel.set([{ kind: 'change', n: 1 }])
    run.select(1)
    await flushPromises()
    expect(sel.showStep).toBe(false)
  })

  describe('a live run', () => {
    /** the run followed at its newest step, and `arrive` adds a step as the socket does */
    async function live() {
      const m = await make()
      m.run.end()
      await flushPromises()
      const arrive = async (...states: (string | null)[]) => {
        for (const state of states) m.run.stepItem({ type: 'step', run: m.run.doc!.run!.id, seq: m.run.steps.length, state, status: 'running' } as never)
        await flushPromises()
      }
      await arrive('menu')
      return { ...m, arrive }
    }

    it('the selection on the current state goes on with the run', async () => {
      const { sel, arrive } = await live()
      sel.set([{ kind: 'state', id: 'menu' }])
      await arrive('list')
      expect(keys(sel)).toEqual(['state:list'])
      await arrive('list', 'result') // two in one go
      expect(keys(sel)).toEqual(['state:result'])
    })

    it('another state the author picked stays; picking the current one goes on with the run again', async () => {
      const { sel, arrive } = await live()
      sel.set([{ kind: 'state', id: 'result' }])
      await arrive('list')
      expect(keys(sel)).toEqual(['state:result'])
      sel.set([{ kind: 'state', id: 'list' }])
      await arrive('menu')
      expect(keys(sel)).toEqual(['state:menu'])
    })

    it('an unknown screen on the way does not end it', async () => {
      const { sel, arrive } = await live()
      sel.set([{ kind: 'state', id: 'menu' }])
      await arrive(null)
      expect(keys(sel)).toEqual([])
      await arrive('list')
      expect(keys(sel)).toEqual(['state:list'])
    })

    it('nothing selected stays so (the inspector shows the step already), cleared on the way too', async () => {
      const { sel, arrive } = await live()
      await arrive('list')
      expect(keys(sel)).toEqual([])
      sel.set([{ kind: 'state', id: 'list' }])
      await arrive('menu')
      sel.clear()
      await arrive('list')
      expect(keys(sel)).toEqual([])
    })

    it('several selected, an event, a change and a selection inside a state stay', async () => {
      const { sel, canvas, arrive } = await live()
      sel.set([{ kind: 'state', id: 'list' }, { kind: 'state', id: 'menu' }])
      await arrive('list')
      expect(keys(sel)).toEqual(['state:list', 'state:menu'])
      sel.set([{ kind: 'change', n: 1 }])
      await arrive('menu')
      expect(keys(sel)).toEqual(['change:1'])
      canvas.level = { kind: 'state', id: 'menu' }
      sel.set([{ kind: 'event', state: 'menu', id: 'start' }])
      await arrive('list')
      expect(keys(sel)).toEqual(['event:menu:start'])
      expect(sel.showStep).toBe(false)
    })

    it('opening a finished run leaves the selection where it was', async () => {
      const { run, sel } = await live()
      sel.set([{ kind: 'state', id: 'result' }])
      const old = JSON.parse(JSON.stringify(toy)) as UiRun
      old.run!.id = 'toy-0002'
      old.run!.status = 'stopped'
      run.doc = old
      run.index = 0
      await flushPromises()
      expect(keys(sel)).toEqual(['state:result'])
    })

    it('a new run takes along the state selected before it, from its first step', async () => {
      const { run, sel, arrive } = await live()
      sel.set([{ kind: 'state', id: 'result' }])
      const next = JSON.parse(JSON.stringify(toy)) as UiRun
      next.run!.id = 'toy-0009'
      next.run!.status = 'running'
      next.run!.steps = []
      next.run!.frame_ranges = []
      run.doc = next
      run.index = 0
      await flushPromises()
      expect(keys(sel)).toEqual(['state:result'])
      await arrive('menu')
      expect(keys(sel)).toEqual(['state:menu'])
      await arrive('list')
      expect(keys(sel)).toEqual(['state:list'])
    })

    it('looking back at an earlier step, the run goes on without the selection', async () => {
      const { run, sel, arrive } = await live()
      run.select(1)
      await flushPromises()
      expect(keys(sel)).toEqual(['state:list'])
      await arrive('result')
      expect(keys(sel)).toEqual(['state:list'])
    })
  })
})
