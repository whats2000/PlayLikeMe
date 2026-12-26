import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import PrimeVue from 'primevue/config'
import { afterEach, describe, expect, it, vi } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import { api } from '../api/client'
import type { UiRun } from '../api/contract'
import { i18n } from '../i18n'
import { useInspector } from '../stores/inspector'
import { useRun } from '../stores/run'
import InspectorRun from './InspectorRun.vue'

afterEach(() => vi.restoreAllMocks())

/** the toy run just started: no step yet, followed */
function started(): UiRun {
  const d = structuredClone(toy) as unknown as UiRun
  d.run!.steps = []
  d.run!.frame_ranges = []
  d.run!.incidents = []
  d.run!.status = 'running'
  d.run!.reason = null
  return d
}

describe('the run inspector, following a run', () => {
  it('a run that started with no step shows each step the socket brings', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    vi.spyOn(api, 'step').mockResolvedValue([])
    const run = useRun()
    run.doc = started()
    run.index = 0
    run.follow = true
    const w = mount(InspectorRun, { global: { plugins: [pinia, i18n, PrimeVue], directives: { tooltip: {} } } })
    const ins = useInspector()
    await flushPromises()
    expect(ins.head.title).toBe(i18n.global.t('insp.run'))
    const item = { type: 'step', scenario: 'toy', run: 'toy-0001', status: 'running', fired: [], swapped: false }
    run.stepItem({ ...item, seq: 0, state: 'menu' })
    await flushPromises()
    expect(ins.head.title).toBe(i18n.global.t('insp.stepAt', { n: 0 }))
    run.stepItem({ ...item, seq: 1, state: 'list' })
    await flushPromises()
    expect(ins.head.title).toBe(i18n.global.t('insp.stepAt', { n: 1 }))
    w.unmount()
  })
})
