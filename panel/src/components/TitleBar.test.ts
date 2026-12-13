import { createTestingPinia } from '@pinia/testing'
import { mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import type { RunStatus, UiRun, UiStep } from '../api/contract'
import { i18n } from '../i18n'
import TitleBar from './TitleBar.vue'

const mounted: { unmount(): void }[] = []

function doc(status: RunStatus | null, steps?: Partial<UiStep>[], kind: 'live' | 'replay' = 'live'): UiRun {
  const d = structuredClone(toy) as unknown as UiRun
  Object.assign(d.run!, { status, kind, reason: null })
  if (steps) d.run!.steps = steps.map((s, i) => ({ ...d.run!.steps[0]!, seq: i, t_ms: i * 100, ...s }))
  return d
}
function make(d: UiRun | null, conn: Record<string, unknown> = { state: 'online', lastStepAt: Date.now() }) {
  const w = mount(TitleBar, {
    attachTo: document.body,
    global: { plugins: [createTestingPinia({ createSpy: vi.fn, stubActions: false, initialState: { run: { doc: d }, connection: conn } }), i18n, PrimeVue] },
  })
  mounted.push(w)
  return w
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-01-01T12:00:00'))
  i18n.global.locale.value = 'en'
})
afterEach(() => {
  for (const w of mounted.splice(0)) w.unmount()
  document.body.innerHTML = ''
  vi.useRealTimers()
})

const waiting = () => doc('running', [{ status: 'running' }, { status: 'expecting', fired: ['start'], state: 'menu' }])

describe('TitleBar', () => {
  it('holds the scenario, the status, the run controls and the inspector toggle, in that order', () => {
    const w = make(waiting())
    expect(w.find('.scn-name').text()).toContain('toy')
    const kids = ['.scn', '.st', '.rc', 'button.tb-insp'].map((s) => [...w.element.children].findIndex((c) => c.matches(s)))
    expect(kids).toEqual([0, 1, 3, 4])
  })

  it('the waiting seconds tick to 0.1 s on their own', async () => {
    const w = make(waiting())
    expect(w.find('.st-why').text()).toBe('· 0.0s / 2s')
    await vi.advanceTimersByTimeAsync(1000)
    expect(w.find('.st-why').text()).toBe('· 1.0s / 2s')
  })

  it('a wait left to run past its limit turns failed', async () => {
    const w = make(waiting())
    await vi.advanceTimersByTimeAsync(2500)
    expect(w.find('.st').attributes('data-k')).toBe('failed')
  })

  it('a recorded run does not tick', async () => {
    const w = make(doc('running', [{ status: 'expecting', fired: ['start'] }, { status: 'expecting' }], 'replay'))
    const before = w.find('.st-why').text()
    await vi.advanceTimersByTimeAsync(1000)
    expect(w.find('.st-why').text()).toBe(before)
  })

  it('the scenario dot takes the status colour', () => {
    expect(make(waiting()).find('.scn').attributes('data-k')).toBe('waiting')
    expect(make(doc('stopped')).find('.scn').attributes('data-k')).toBe('stopped')
    expect(make(null).find('.scn').attributes('data-k')).toBe('idle')
  })

  it('emits open-run-start from the lone play button', async () => {
    const w = make(null)
    await w.find('[data-a="start"]').trigger('click')
    expect(w.emitted('open-run-start')).toHaveLength(1)
  })

  it('offline disables the controls', () => {
    const w = make(waiting(), { state: 'offline' })
    for (const b of w.findAll('.rc button')) expect(b.attributes('disabled')).toBeDefined()
  })
})
