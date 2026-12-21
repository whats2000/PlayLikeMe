import { createTestingPinia } from '@pinia/testing'
import { flushPromises, mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import toy from '../api/__fixtures__/toy-run.json'
import type { RunStatus, UiRun, UiStep } from '../api/contract'
import { api } from '../api/client'
import { i18n } from '../i18n'
import { useConnection } from '../stores/connection'
import { useRun } from '../stores/run'
import { useRunStart } from '../stores/runStart'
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
  it('holds the scenario, the status, the version chip, the run controls, the inspector toggle and the settings gear, in that order', () => {
    const w = make(waiting())
    expect(w.find('.scn-name').text()).toContain('toy')
    const kids = ['.scn', '.stw', '.mt', 'button.vc', '.rc', 'button.ag-btn', 'button.tb-insp', 'button.tb-set'].map((s) => [...w.element.children].findIndex((c) => c.matches(s)))
    expect(kids).toEqual([0, 1, 2, 4, 5, 6, 7, 8])
    // the gear is the last thing in the bar
    expect(w.element.lastElementChild!.matches('button.tb-set')).toBe(true)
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

  it('a finished run does not tick; a hosted replay counts like a live run', async () => {
    const steps = [{ status: 'expecting' as const, fired: ['start'] }, { status: 'expecting' as const }]
    const done = make(doc('stopped', steps, 'replay'))
    const before = done.find('.st-tx').text()
    await vi.advanceTimersByTimeAsync(1000)
    expect(done.find('.st-tx').text()).toBe(before)
    const hosted = make(doc('running', steps, 'replay'))
    await vi.advanceTimersByTimeAsync(500)
    expect(hosted.find('.st-why').text()).toBe('· 0.6s / 2s')
  })

  it('a step of some other run does not restart the count', async () => {
    const w = make(waiting())
    await vi.advanceTimersByTimeAsync(1000)
    useConnection().lastStepAt = Date.now()
    await vi.advanceTimersByTimeAsync(100)
    expect(w.find('.st-why').text()).toBe('· 1.1s / 2s')
  })

  it('time spent held is not counted into the wait', async () => {
    const w = make(waiting())
    const r = useRun()
    const as = (status: RunStatus) => { r.doc = { ...r.doc!, run: { ...r.doc!.run!, status } } }
    await vi.advanceTimersByTimeAsync(500)
    as('held')
    await vi.advanceTimersByTimeAsync(5000)
    as('running')
    await vi.advanceTimersByTimeAsync(200)
    expect(w.find('.st-why').text()).toBe('· 0.7s / 2s')
  })

  it('the scenario dot takes the status colour', () => {
    expect(make(waiting()).find('.scn').attributes('data-k')).toBe('waiting')
    expect(make(doc('stopped')).find('.scn').attributes('data-k')).toBe('stopped')
    expect(make(null).find('.scn').attributes('data-k')).toBe('loading')
  })

  it('a hosted run keeps its mode tag after the status: observe grey, safe teal, live red', () => {
    const d = waiting()
    d.run!.mode = 'safe'
    const w = make(d)
    expect(w.find('.mt').text()).toBe('Safe')
    expect(w.find('.mt').attributes('data-mode')).toBe('safe')
    expect(make(doc('stopped')).find('.mt').exists()).toBe(false)
  })

  it('viewing another run while one is hosted, the tag names the hosted run', () => {
    const w = make(doc('stopped'), { state: 'online', status: [{ id: 'toy', run: 'toy-0003', run_status: 'running', mode: 'live' }] })
    expect(w.find('.mt').text()).toBe('#0003 · Live')
    expect(w.find('.mt').attributes('data-mode')).toBe('live')
  })

  it('viewing a past run while another is hosted, the status speaks of the hosted run', async () => {
    const w = make(doc('stopped'), { state: 'online', status: [{ id: 'toy', run: 'toy-0003', run_status: 'running', state: 'menu', mode: 'safe' }] })
    expect(w.find('.st-tx').text()).toBe('Running')
    expect(w.find('.st-why').text()).toBe('· in menu')
    expect(w.find('.scn').attributes('data-k')).toBe('running')
    const held = make(doc('stopped'), { state: 'online', status: [{ id: 'toy', run: 'toy-0003', run_status: 'held', state: 'menu', mode: 'safe' }] })
    expect(held.find('.st-tx').text()).toBe('Paused')
  })

  it('while a start connects to its tab the status reads 開始中 · 連上「tab」', async () => {
    i18n.global.locale.value = 'zh-TW'
    const w = make(doc('stopped'))
    const rs = useRunStart()
    rs.targets = [{ id: 'T1', title: 'Example', url: 'https://app.example.test/' }]
    rs.target = 'T1'
    rs.phase = 'starting'
    await nextTick()
    expect(w.find('.st-tx').text()).toBe('開始中')
    expect(w.find('.st-why').text()).toBe('· 連上「Example」')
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
  it('a pressed ⏸ says 暫停中… in the status until the run answers', async () => {
    const w = make(doc('running', [{ status: 'running', state: 'menu' }]))
    await w.find('[data-a="hold"]').trigger('click')
    expect(w.find('.st-tx').text()).toBe('Pausing…')
    const r = useRun()
    r.doc = { ...r.doc!, run: { ...r.doc!.run!, status: 'held' } }
    await nextTick()
    expect(w.find('.st-tx').text()).toBe('Paused')
  })

  it('running names the state and the event its step fired', () => {
    const w = make(doc('running', [{ status: 'running', state: 'menu', fired: ['open_list'] }]))
    expect(w.find('.st-why').text()).toBe('· in menu · open_list')
  })

  it('held with no reason says by you; handed over says so', () => {
    expect(make(doc('held')).find('.st-why').text()).toBe('· paused by you')
    const y = make(doc('yielded'))
    expect(y.find('.st-tx').text()).toBe('Handed to you')
    expect(y.find('.st-why').text()).toBe('· you have control')
  })

  it('a pause names its kind; the daemon sentence is in the tip', async () => {
    const d = doc('paused', [{ status: 'paused', state: null, pause: { kind: 'unknown_state', reason: 'no state matched for 5 steps' } }])
    const w = make(d)
    expect(w.find('.st-why').text()).toBe('· cannot tell the screen')
    await w.find('.st').trigger('mouseenter')
    expect(w.find('[role="tooltip"]').text()).toContain('no state matched for 5 steps')
  })

  it('before the scenario arrives the status says loading; a scenario that cannot be read says so', async () => {
    expect(make(null).find('.st-tx').text()).toBe('Loading')
    const w = mount(TitleBar, {
      attachTo: document.body,
      global: { plugins: [createTestingPinia({ createSpy: vi.fn, stubActions: false, initialState: { run: { doc: null, error: 'Scenario file not found' }, connection: { state: 'online' } } }), i18n, PrimeVue] },
    })
    mounted.push(w)
    expect(w.find('.st-tx').text()).toBe('Cannot read')
    await w.find('.st').trigger('mouseenter')
    expect(w.find('[role="tooltip"]').text()).toContain('a handoff to the agent attaches the raw error')
  })

  it('a stopped run names itself and its steps in the tip', async () => {
    const w = make(doc('stopped'))
    await w.find('.st').trigger('mouseenter')
    expect(w.find('[role="tooltip"]').text()).toContain('toy-0001 · 8 steps')
  })

  it('with no scenario at all there is no status to tell: only the scenario button stays', async () => {
    vi.useRealTimers()
    const w = make(null)
    vi.spyOn(api, 'status').mockResolvedValue([])
    await useRun().start('')
    await flushPromises()
    expect(w.find('.scn-name').text()).toBe('Scenarios')
    expect(w.findComponent({ name: 'StatusSentence' }).exists()).toBe(false)
  })
})
