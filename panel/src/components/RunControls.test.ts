import { createTestingPinia } from '@pinia/testing'
import { flushPromises, mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import { api, ApiError } from '../api/client'
import type { RunStatus, UiRun } from '../api/contract'
import { i18n } from '../i18n'
import { useConnection } from '../stores/connection'
import { useRun } from '../stores/run'
import { useToasts } from '../stores/toasts'
import RunControls from './RunControls.vue'

const mounted: { unmount(): void }[] = []

function docWith(status: RunStatus | null, kind: 'live' | 'replay' | null = 'live'): UiRun {
  const d = structuredClone(toy) as unknown as UiRun
  d.run!.status = status
  d.run!.kind = kind
  return d
}

function make(doc: UiRun | null, conn: Record<string, unknown> = { state: 'online' }) {
  const w = mount(RunControls, {
    attachTo: document.body,
    global: {
      plugins: [createTestingPinia({ createSpy: vi.fn, stubActions: false, initialState: { run: { doc }, connection: conn } }), i18n, PrimeVue],
    },
  })
  mounted.push(w)
  return { w, r: useRun() }
}
const labels = (w: ReturnType<typeof make>['w']) => w.findAll('button').map((b) => b.attributes('data-a'))

beforeEach(() => {
  i18n.global.locale.value = 'en'
  vi.spyOn(api, 'health').mockResolvedValue({ version: '1', disk_version: '1' })
  vi.spyOn(api, 'hold').mockResolvedValue({ ok: true })
  vi.spyOn(api, 'resume').mockResolvedValue({ ok: true })
  vi.spyOn(api, 'stop').mockResolvedValue({ ok: true })
})
afterEach(() => {
  for (const w of mounted.splice(0)) w.unmount()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('RunControls', () => {
  it('controls show play alone without a run', () => {
    const { w } = make(null)
    expect(labels(w)).toEqual(['start'])
  })

  it('the lone play button says it opens the start dialog, where a tab and a mode are picked', () => {
    const { w } = make(null)
    const b = w.find('[data-a="start"]')
    expect(b.attributes('aria-haspopup')).toBe('dialog')
    expect(b.attributes('aria-label')).toBe('Start a run… pick the tab and the mode')
  })

  it('a finished run shows play alone too', () => {
    expect(labels(make(docWith('stopped')).w)).toEqual(['start'])
  })

  it('a running run shows stop on the left and pause on the right', async () => {
    const { w } = make(docWith('running'))
    expect(labels(w)).toEqual(['stop', 'hold'])
    await w.find('[data-a="hold"]').trigger('click')
    expect(api.hold).toHaveBeenCalledWith('toy-0001')
  })

  it('a held run shows resume where pause was', async () => {
    const { w } = make(docWith('held'))
    expect(labels(w)).toEqual(['stop', 'resume'])
    await w.find('[data-a="resume"]').trigger('click')
    expect(api.resume).toHaveBeenCalledWith('toy-0001')
  })

  it('stop calls api.stop', async () => {
    const { w } = make(docWith('running'))
    await w.find('[data-a="stop"]').trigger('click')
    expect(api.stop).toHaveBeenCalledWith('toy-0001')
  })

  it('play emits open-run-start and calls nothing', async () => {
    const { w } = make(null)
    await w.find('[data-a="start"]').trigger('click')
    expect(w.emitted('open-run-start')).toHaveLength(1)
    expect(api.hold).not.toHaveBeenCalled()
  })

  it('viewing a stopped run while another is hosted: no play; pause and stop act on the hosted run', async () => {
    const { w } = make(docWith('stopped'), { state: 'online', status: [{ id: 'toy', run: 'toy-0003', run_status: 'running' }] })
    expect(labels(w)).toEqual(['stop', 'hold'])
    await w.find('[data-a="hold"]').trigger('click')
    expect(api.hold).toHaveBeenCalledWith('toy-0003')
  })

  it('offline disables all of them and says why', () => {
    for (const doc of [docWith('running'), null]) {
      const { w } = make(doc, { state: 'offline' })
      const bs = w.findAll('button')
      expect(bs.length).toBeGreaterThan(0)
      for (const b of bs) {
        expect(b.attributes('disabled')).toBeDefined()
        expect(b.attributes('aria-label')).toMatch(/Disconnected/)
      }
    }
  })

  it('a click locks both buttons until the run answers, and a failure puts them back', async () => {
    let fail!: (e: Error) => void
    vi.spyOn(api, 'hold').mockImplementation(() => new Promise((_, rej) => { fail = rej }))
    const { w } = make(docWith('running'))
    const hold = w.find('[data-a="hold"]')
    await hold.trigger('click')
    expect(w.find('[data-a="stop"]').attributes('aria-disabled')).toBe('true')
    expect(hold.attributes('aria-busy')).toBe('true')
    expect(hold.find('[role="status"] .ls-ring').exists()).toBe(true) // the spinner stands in the icon's place at once
    await w.find('[data-a="stop"]').trigger('click')
    expect(api.stop).not.toHaveBeenCalled()
    fail(new Error('x'))
    await flushPromises()
    expect(hold.attributes('aria-busy')).toBeUndefined()
  })

  it('a refused command says the daemon sentence in a toast', async () => {
    vi.spyOn(api, 'hold').mockRejectedValue(new ApiError(409, 'the run is not running'))
    const { w } = make(docWith('running'))
    await w.find('[data-a="hold"]').trigger('click')
    await flushPromises()
    expect(useToasts().latest?.text).toBe('Could not pause the run: the run is not running')
    vi.spyOn(api, 'stop').mockRejectedValue(new ApiError(404, 'no such run'))
    await w.find('[data-a="stop"]').trigger('click')
    await flushPromises()
    expect(useToasts().latest?.text).toBe('Could not stop the run: no such run')
  })

  it('a command lost to a dropped connection says it may have been done', async () => {
    vi.spyOn(api, 'resume').mockRejectedValue(new TypeError('Failed to fetch'))
    const { w } = make(docWith('held'))
    await w.find('[data-a="resume"]').trigger('click')
    await flushPromises()
    expect(useToasts().latest?.text).toBe("No answer from the service: the run's status will show whether it took effect")
  })

  it('the lock lifts after 5 s if no run item follows an ok answer', async () => {
    vi.useFakeTimers()
    try {
      const { w } = make(docWith('running'))
      await w.find('[data-a="hold"]').trigger('click')
      await flushPromises()
      expect(w.find('[data-a="hold"]').attributes('aria-busy')).toBe('true')
      await vi.advanceTimersByTimeAsync(4900)
      expect(w.find('[data-a="hold"]').attributes('aria-busy')).toBe('true')
      await vi.advanceTimersByTimeAsync(200)
      expect(w.find('[data-a="hold"]').attributes('aria-busy')).toBeUndefined()
    } finally {
      vi.useRealTimers()
    }
  })

  it('a fresh snapshot lifts the lock', async () => {
    const { w } = make(docWith('running'))
    await w.find('[data-a="hold"]').trigger('click')
    await flushPromises()
    useConnection().receive({ type: 'snapshot', status: [{ id: 'toy' }], live: {}, pending: 0 })
    await flushPromises()
    expect(w.find('[data-a="hold"]').attributes('aria-busy')).toBeUndefined()
  })

  it('after a stop the focus stays in the same slot: the right button becomes play', async () => {
    const { w, r } = make(docWith('running'))
    const hold = w.find<HTMLButtonElement>('[data-a="hold"]')
    hold.element.focus()
    expect(document.activeElement).toBe(hold.element)
    r.doc = { ...r.doc!, run: { ...r.doc!.run!, status: 'stopped' } }
    await flushPromises()
    expect(labels(w)).toEqual(['start'])
    expect(document.activeElement).toBe(w.find('[data-a="start"]').element)
  })

  it('pause and resume swap in place: the same button keeps focus', async () => {
    const { w, r } = make(docWith('running'))
    const hold = w.find<HTMLButtonElement>('[data-a="hold"]')
    hold.element.focus()
    r.doc = { ...r.doc!, run: { ...r.doc!.run!, status: 'held' } }
    await flushPromises()
    const resume = w.find<HTMLButtonElement>('[data-a="resume"]')
    expect(resume.element).toBe(hold.element)
    expect(document.activeElement).toBe(resume.element)
  })

  it('with no scenario at all there is nothing to run: play is disabled', async () => {
    const { w } = make(null)
    vi.spyOn(api, 'status').mockResolvedValue([])
    await useRun().start('')
    await flushPromises()
    const b = w.find('[data-a="start"]')
    expect(b.attributes('aria-disabled')).toBe('true')
    await b.trigger('click')
    expect(w.emitted('open-run-start')).toBeUndefined()
  })
})
