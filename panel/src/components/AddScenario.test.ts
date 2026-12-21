// Adding a scenario, as the title bar, the start popover and the canvas show it.
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import PrimeVue from 'primevue/config'
import Popover from 'primevue/popover'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Component } from 'vue'
import toy from '../api/__fixtures__/toy-run.json'
import { api, ApiError } from '../api/client'
import type { UiRun } from '../api/contract'
import CanvasEmpty from '../canvas/CanvasEmpty.vue'
import { i18n } from '../i18n'
import { useAddScenario } from '../stores/addScenario'
import { useAgent } from '../stores/agent'
import { useConnection } from '../stores/connection'
import { useRun } from '../stores/run'
import { useRunStart } from '../stores/runStart'
import { useToasts } from '../stores/toasts'
import RunControls from './RunControls.vue'
import RunPicker from './RunPicker.vue'
import RunStartPopover from './RunStartPopover.vue'

const mounted: { unmount(): void }[] = []
function setup(status: Record<string, unknown> = {}) {
  const pinia = createPinia()
  setActivePinia(pinia)
  const run = useRun()
  run.doc = structuredClone(toy) as unknown as UiRun
  const conn = useConnection()
  conn.state = 'online'
  conn.status = [{ id: 'toy', run: null, run_status: null, ...status } as never]
  return {
    run,
    conn,
    show(c: Component, props = {}) {
      const w = mount(c, { props, attachTo: document.body, global: { plugins: [pinia, i18n, PrimeVue] } })
      mounted.push(w)
      return w
    },
  }
}
const $ = <T extends HTMLElement>(q: string) => document.querySelector<T>(q)
async function type(text: string): Promise<void> {
  const el = $<HTMLInputElement>('.ads-form input')!
  el.value = text
  el.dispatchEvent(new Event('input', { bubbles: true }))
  await flushPromises()
}
async function click(q: string): Promise<void> {
  $(q)!.click()
  await flushPromises()
}
async function send(): Promise<void> {
  $('.ads-form')!.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }))
  await flushPromises()
}

beforeEach(() => {
  i18n.global.locale.value = 'en'
  localStorage.clear()
  vi.spyOn(api, 'health').mockResolvedValue({ version: '1', disk_version: '1' })
  vi.spyOn(api, 'targets').mockResolvedValue([{ id: 'T1', title: 'Example', url: 'https://app.example.test/' }])
})
afterEach(() => {
  for (const w of mounted.splice(0)) w.unmount()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('adding a scenario from the list', () => {
  async function list(status = {}) {
    const s = setup(status)
    const pick = vi.spyOn(s.run, 'pickScenario').mockResolvedValue(undefined as never)
    const w = s.show(RunPicker)
    await w.find('button.scn').trigger('click')
    w.findComponent(Popover).vm.$emit('show') // told from the enter transition, which jsdom does not run
    await flushPromises()
    return { ...s, w, pick }
  }

  it('a row turns into its field with the keyboard in it, and Esc gives the row back', async () => {
    await list()
    await click('[data-add="new"]')
    const input = $<HTMLInputElement>('[data-form="new"] input')!
    expect(document.activeElement).toBe(input)
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await flushPromises()
    expect($('.ads-form')).toBeNull()
    expect(document.activeElement).toBe($('[data-add="new"]'))
  })

  it('what was made opens at once while the list is open', async () => {
    const { pick } = await list()
    vi.spyOn(api, 'createScenario').mockResolvedValue({ id: 'coins' })
    await click('[data-add="new"]')
    await type('coins')
    await send()
    expect(pick).toHaveBeenCalledWith('coins')
    expect(useToasts().items).toHaveLength(0)
  })

  it('with the list closed meanwhile, a toast offers it instead of changing what is viewed', async () => {
    const { w, pick } = await list()
    let ok!: (r: { id: string }) => void
    vi.spyOn(api, 'installScenario').mockReturnValue(new Promise((y) => (ok = y)))
    await click('[data-add="install"]')
    await type('https://example.test/coins.git')
    await send()
    expect($('[data-a="cancel"]')).not.toBeNull()
    w.findComponent(Popover).vm.$emit('hide')
    await flushPromises()
    ok({ id: 'coins' })
    await flushPromises()
    expect(pick).not.toHaveBeenCalled()
    expect(useToasts().items).toHaveLength(1)
  })

  it('a refusal shows under the field, which stays', async () => {
    await list()
    vi.spyOn(api, 'installScenario').mockRejectedValue(new ApiError(404, 'x', 'not_found'))
    await click('[data-add="install"]')
    await type('https://example.test/none.git')
    await send()
    expect($('.ads-errw')!.classList.contains('on')).toBe(true)
    expect($('#ads-err')!.textContent).toBe(i18n.global.t('runs.add.err.not_found'))
    expect($<HTMLInputElement>('.ads-form input')!.value).toBe('https://example.test/none.git')
  })

  it('only a scenario not allowed to act is tagged', async () => {
    await list({ trusted: false })
    expect($('[data-scenario="toy"]')!.textContent).toContain(i18n.global.t('runs.untrusted'))
    for (const w of mounted.splice(0)) w.unmount()
    document.body.innerHTML = ''
    await list({ trusted: true })
    expect($('[data-scenario="toy"]')!.textContent).not.toContain(i18n.global.t('runs.untrusted'))
  })
})

describe('starting an installed scenario', () => {
  async function box(status: Record<string, unknown>) {
    const s = setup(status)
    const rs = useRunStart()
    rs.open()
    rs.openedAt = 0
    const w = s.show(RunStartPopover)
    await flushPromises()
    return { ...s, rs, w }
  }
  const SRC = 'https://example.test/toy.git'

  it('only observes until allowed, whatever mode was used last, and the memory of that mode stays', async () => {
    localStorage.setItem('plm.runStart.mode', JSON.stringify('safe'))
    const kept = { ...localStorage }
    const { rs, w } = await box({ source: SRC, trusted: false })
    expect(rs.mode).toBe('observe')
    await w.find('[data-mode="live"]').trigger('click')
    expect(rs.mode).toBe('observe')
    expect(w.find('[data-mode="live"]').attributes('aria-disabled')).toBe('true')
    expect(w.find('[data-mode="observe"]').attributes('aria-disabled')).toBeUndefined()
    expect({ ...localStorage }).toEqual(kept)
  })

  it('its row allows it, and takes that back', async () => {
    const trust = vi.spyOn(api, 'trust').mockResolvedValue({ ok: true })
    const { conn, rs, w } = await box({ source: SRC, trusted: false })
    expect(w.find('[data-source]').text()).toContain('example.test/toy.git')
    await w.find('[data-a="trust"]').trigger('click')
    expect(trust).toHaveBeenLastCalledWith('toy', true)
    conn.status = [{ ...conn.status[0], trusted: true }]
    await flushPromises()
    await w.find('[data-mode="live"]').trigger('click')
    expect(rs.mode).toBe('live')
    await w.find('[data-a="trust"]').trigger('click')
    expect(trust).toHaveBeenLastCalledWith('toy', false)
    conn.status = [{ ...conn.status[0], trusted: false }]
    await flushPromises()
    expect(rs.mode).toBe('observe') // taken back with the box open
  })

  it('says so when that was refused', async () => {
    vi.spyOn(api, 'trust').mockRejectedValue(new ApiError(409, 'a run is acting', 'running'))
    const { w } = await box({ source: SRC, trusted: true })
    await w.find('[data-a="trust"]').trigger('click')
    await flushPromises()
    expect(useToasts().items).toHaveLength(1)
  })

  it('a scenario made here has no such row and every mode', async () => {
    for (const status of [{ source: null, trusted: true }, {}]) {
      const { w } = await box(status)
      expect(w.find('[data-source]').exists()).toBe(false)
      expect(w.findAll('[data-mode][aria-disabled]')).toHaveLength(0)
      w.unmount()
      mounted.length = 0
    }
  })
})

describe('a scenario with nothing in it yet', () => {
  function empty() {
    const s = setup()
    s.run.doc = { ...s.run.doc!, run: null, scenario: { ...s.run.doc!.scenario, states: [] } } as UiRun
    return s
  }

  it('▶ can be pressed: it opens the start box', async () => {
    const w = empty().show(RunControls)
    const b = w.find('[data-a="start"]')
    expect(b.attributes('aria-disabled')).toBeUndefined()
    expect(b.attributes('aria-label')).toBe(i18n.global.t('ctl.start'))
    await b.trigger('click')
    expect(w.emitted('open-run-start')).toHaveLength(1)
  })

  it('with no scenario at all, ▶ says so and opens nothing', async () => {
    const s = setup()
    s.run.doc = null
    vi.spyOn(api, 'status').mockResolvedValue([])
    await s.run.start('')
    expect(s.run.none).toBe(true)
    const w = s.show(RunControls)
    const b = w.find('[data-a="start"]')
    expect(b.attributes('aria-disabled')).toBe('true')
    expect(b.attributes('aria-label')).toBe(i18n.global.t('ctl.nothing'))
    await b.trigger('click')
    expect(w.emitted('open-run-start')).toBeUndefined()
  })

  it('the start box offers only observe, whatever mode was used last, and says why', async () => {
    localStorage.setItem('plm.runStart.mode', JSON.stringify('safe'))
    const s = empty()
    const rs = useRunStart()
    rs.open()
    rs.openedAt = 0
    const w = s.show(RunStartPopover)
    await flushPromises()
    expect(rs.empty).toBe(true)
    expect(rs.mode).toBe('observe')
    for (const m of ['safe', 'live']) {
      const b = w.find(`[data-mode="${m}"]`)
      expect(b.attributes('aria-disabled')).toBe('true')
      expect(b.attributes('aria-description')).toBe(i18n.global.t('start.barredEmpty'))
      await b.trigger('click')
      expect(rs.mode).toBe('observe')
    }
    expect(w.find('[data-mode="observe"]').attributes('aria-disabled')).toBeUndefined()
    expect(JSON.parse(localStorage.getItem('plm.runStart.mode')!)).toBe('safe')
  })

  it('once it has a state, every mode can be picked again', async () => {
    const s = empty()
    const rs = useRunStart()
    rs.open()
    rs.mode = 'observe'
    expect(rs.barred('safe')).toBe(true)
    s.run.doc = structuredClone(toy) as unknown as UiRun
    await flushPromises()
    expect(rs.barred('safe')).toBe(false)
    rs.pickMode('safe')
    expect(rs.mode).toBe('safe')
  })

  it('the canvas hands it to the agent with the request begun, and keeps words already there', async () => {
    const w = setup().show(CanvasEmpty, { scenario: 'coins' })
    const agent = useAgent()
    await w.find('[data-a="build"]').trigger('click')
    expect([agent.open, agent.text]).toEqual([true, i18n.global.t('canvas.buildPrompt', { s: 'coins' })])
    agent.text = 'mine'
    await w.find('[data-a="build"]').trigger('click')
    expect(agent.text).toBe('mine')
  })

  it('with no scenario at all, the canvas says so and asks for a new or an installed one, at the list', async () => {
    const { run } = setup()
    run.doc = null
    const w = setup().show(CanvasEmpty, { scenario: null })
    expect(w.text()).toContain('No scenarios yet')
    expect(w.find('[data-a="build"]').exists()).toBe(false)
    const add = useAddScenario()
    await w.find('[data-a="first-install"]').trigger('click')
    expect(add.kind).toBe('install')
    expect(add.asked?.from).toBe(w.find('[data-a="first-install"]').element)
    await w.find('[data-a="first-new"]').trigger('click')
    expect(add.kind).toBe('new')
  })
})
