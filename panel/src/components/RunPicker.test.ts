import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import Popover from 'primevue/popover'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import { api, ApiError } from '../api/client'
import type { UiRun } from '../api/contract'
import { handleEscape } from '../domain/escStack'
import { i18n } from '../i18n'
import { useAddScenario } from '../stores/addScenario'
import { useConnection } from '../stores/connection'
import { useRun } from '../stores/run'
import RunPicker from './RunPicker.vue'

const mounted: { unmount(): void }[] = []
async function make() {
  const pinia = createPinia()
  setActivePinia(pinia)
  const run = useRun()
  const d = structuredClone(toy) as unknown as UiRun
  d.runs = ['toy-0001', 'toy-0002', 'toy-0003']
  run.doc = d
  const conn = useConnection()
  conn.state = 'online'
  conn.status = [{ id: 'toy', run: 'toy-0003', run_status: 'running', mode: 'safe' } as never, { id: 'other', run: null, run_status: null } as never]
  const load = vi.spyOn(run, 'load').mockResolvedValue()
  const w = mount(RunPicker, { attachTo: document.body, global: { plugins: [pinia, i18n, PrimeVue] } })
  mounted.push(w)
  await flushPromises()
  return { w, run, load }
}
const rows = () => [...document.querySelectorAll<HTMLElement>('[data-run]')]

beforeEach(() => {
  i18n.global.locale.value = 'en'
  vi.spyOn(api, 'health').mockResolvedValue({ version: '1', disk_version: '1' })
})
afterEach(() => {
  for (const w of mounted.splice(0)) w.unmount()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('RunPicker', () => {
  it('names the scenario and the viewed run with a ▾', async () => {
    const { w } = await make()
    expect(w.find('.scn-name').text()).toBe('toy #0001')
    expect(w.find('button.scn').attributes('aria-haspopup')).toBe('dialog')
  })

  it('lists the runs newest first; the running one is marked and the viewed one checked', async () => {
    const { w } = await make()
    await w.find('button.scn').trigger('click')
    await flushPromises()
    expect(rows().map((r) => r.dataset.run)).toEqual(['toy-0003', 'toy-0002', 'toy-0001'])
    expect(rows()[0].dataset.running).toBe('true')
    expect(rows()[0].textContent).toContain('Safe')
    expect(rows()[1].dataset.running).toBeUndefined()
    expect(rows()[2].getAttribute('aria-current')).toBe('true')
  })

  it('tags each run with its version; the live version that has not run is a row above them, viewed until a run is picked', async () => {
    const { w, run, load } = await make()
    useConnection().status = [{ id: 'toy', run: null, run_status: null } as never]
    const text = () => [...document.querySelectorAll<HTMLElement>('[data-live], [data-run]')].map((e) => [...e.children].map((c) => c.textContent!.trim()).filter(Boolean).join(' '))
    const at = { ...run.doc!, run_versions: { 'toy-0001': 1, 'toy-0002': null, 'toy-0003': 1 } }
    run.doc = { ...at, run: null, versions: { ...at.versions, live: 2, unrun: true } }
    await w.find('button.scn').trigger('click')
    await flushPromises()
    expect(w.find('.scn-name').text()).toBe('toy')
    expect(text()).toEqual(['Not run v2', '#0003 v1', '#0002', '#0001 v1'])
    const row = () => document.querySelector<HTMLElement>('[data-live]')
    expect(row()!.getAttribute('aria-current')).toBe('true')
    row()!.click()
    expect(load).not.toHaveBeenCalled()

    // an older run on screen: the row leads back to what is live
    run.doc = { ...run.doc!, run: at.run }
    await w.find('button.scn').trigger('click')
    await flushPromises()
    expect(row()!.getAttribute('aria-current')).toBeNull()
    row()!.click()
    expect(load).toHaveBeenLastCalledWith('toy')

    // it has run, or runs now: no row, and the newest run says so
    run.doc = { ...run.doc!, versions: { ...at.versions, live: 2, unrun: false } }
    await w.find('button.scn').trigger('click')
    await flushPromises()
    expect(row()).toBeNull()
    expect(text()[0]).toBe('#0003 v1 newest')
  })

  it('opens with the keyboard on the viewed run, or on the scenario when it has no runs', async () => {
    const { w, run } = await make()
    const shown = async () => {
      // jsdom never finishes the popover's enter transition
      w.findComponent(Popover).vm.$emit('show')
      await flushPromises()
      return (document.activeElement as HTMLElement).dataset
    }
    await w.find('button.scn').trigger('click')
    await flushPromises()
    expect((await shown()).run).toBe('toy-0001')
    run.doc = { ...run.doc!, run: null, runs: [] }
    useConnection().status = [{ id: 'toy', run: null, run_status: null } as never]
    await flushPromises()
    expect((await shown()).scenario).toBe('toy')
  })

  it('every scenario shows its own run going, also one that is not on screen', async () => {
    const { w } = await make()
    const conn = useConnection()
    const set = (toy: string | null, other: string | null) =>
      (conn.status = [{ id: 'toy', run: 'toy-0003', run_status: toy } as never, { id: 'other', run: 'other-0001', run_status: other } as never])
    const dots = () => [...document.querySelectorAll<HTMLElement>('[data-scenario]')].map((e) => [e.querySelector<HTMLElement>('.rpk-dot')!.dataset.k, e.querySelector('.rpk-st')!.textContent])
    set('stopped', 'running')
    await w.find('button.scn').trigger('click')
    await flushPromises()
    expect(dots()).toEqual([['off', ''], ['running', 'Running']])
    set('running', 'paused')
    await flushPromises()
    expect(dots()).toEqual([['running', 'Running'], ['paused', i18n.global.t('status.paused')]])
    set('running', 'error')
    await flushPromises()
    expect(dots()[1]).toEqual(['off', ''])
  })

  it('while another run loads it is the one named and checked, with a ring', async () => {
    const { w, run } = await make()
    expect(w.find('.ls-ring').exists()).toBe(false)
    run.switching = { scenario: 'toy', run: 'toy-0002' }
    await flushPromises()
    expect(w.find('.scn-name').text()).toBe('toy #0002')
    expect(w.find('.ls-ring').exists()).toBe(true)
    await w.find('button.scn').trigger('click')
    await flushPromises()
    expect(rows().filter((r) => r.getAttribute('aria-current') === 'true').map((r) => r.dataset.run)).toEqual(['toy-0002'])
  })

  it('picking a run loads it', async () => {
    const { w, load } = await make()
    await w.find('button.scn').trigger('click')
    await flushPromises()
    rows()[1].click()
    await flushPromises()
    expect(load).toHaveBeenCalledWith('toy', 'toy-0002')
  })

  it('lists every scenario, the viewed one checked; picking another loads its latest run and is remembered', async () => {
    const { w } = await make()
    const ui = vi.spyOn(api, 'uiRun').mockReturnValue(new Promise(() => {}))
    localStorage.removeItem('plm.scenario')
    await w.find('button.scn').trigger('click')
    await flushPromises()
    const scns = [...document.querySelectorAll<HTMLElement>('[data-scenario]')]
    expect(scns.map((x) => x.dataset.scenario)).toEqual(['toy', 'other'])
    expect(scns[0]!.getAttribute('aria-current')).toBe('true')
    scns[1]!.click()
    await flushPromises()
    expect(ui).toHaveBeenCalledWith('other', 'latest', 900_000)
    expect(localStorage.getItem('plm.scenario')).toBe('other')
  })

  it('the newest run is marked newest', async () => {
    const { w } = await make()
    await w.find('button.scn').trigger('click')
    await flushPromises()
    expect(rows()[0]!.textContent).toContain('newest')
    expect(rows()[1]!.textContent).not.toContain('newest')
  })

  it('before the scenario has loaded the button names the one coming, never a dash', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const run = useRun()
    vi.spyOn(api, 'uiRun').mockReturnValue(new Promise(() => {}))
    void run.load('toy', 'latest')
    const w = mount(RunPicker, { attachTo: document.body, global: { plugins: [pinia, i18n, PrimeVue] } })
    mounted.push(w)
    expect(w.find('.scn-name').text()).toBe('toy')
    expect(w.find('button.scn').attributes('aria-label')).toBe('toy, switch scenario or run')
  })

  it('with no scenario at all the button says Scenarios, and the list has no empty heading', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    vi.spyOn(api, 'status').mockResolvedValue([])
    vi.spyOn(api, 'rereadScenarios').mockResolvedValue({ ok: true })
    const conn = useConnection()
    conn.state = 'online'
    await useRun().start('')
    const w = mount(RunPicker, { attachTo: document.body, global: { plugins: [pinia, i18n, PrimeVue] } })
    mounted.push(w)
    expect(w.find('.scn-name').text()).toBe('Scenarios')
    await w.find('button.scn').trigger('click')
    await flushPromises()
    expect(document.querySelector('.rpk [data-add="new"]')).not.toBeNull()
    expect(document.querySelector('.rpk .rpk-sec[data-list]')).toBeNull()
  })

  it('a form asked for from elsewhere opens the list on it, with the keyboard in its field', async () => {
    const { w } = await make()
    vi.spyOn(api, 'rereadScenarios').mockResolvedValue({ ok: true })
    const from = document.createElement('button')
    document.body.append(from)
    useAddScenario().ask('install', from)
    await flushPromises()
    expect((w.findComponent(Popover).vm as unknown as { visible: boolean }).visible).toBe(true)
    w.findComponent(Popover).vm.$emit('show')
    await flushPromises()
    expect(document.activeElement?.closest('form')?.dataset.form).toBe('install')
    // the press that asked is the opener's own: it does not count as a click outside
    expect((w.findComponent(Popover).vm as unknown as { isTargetClicked(e: { target: Node }): boolean }).isTargetClicked({ target: from })).toBe(true)
  })

  it('asked while the list is open, the field takes the keyboard', async () => {
    const { w } = await make()
    vi.spyOn(api, 'rereadScenarios').mockResolvedValue({ ok: true })
    await w.find('button.scn').trigger('click')
    w.findComponent(Popover).vm.$emit('show')
    await flushPromises()
    useAddScenario().ask('new', document.body)
    await flushPromises()
    expect(document.activeElement?.closest('form')?.dataset.form).toBe('new')
  })
})

describe('deleting a scenario', () => {
  async function opened() {
    const made = await make()
    useConnection().status = [
      { id: 'toy', run: 'toy-0003', run_status: 'running', mode: 'safe' } as never,
      { id: 'daily', run: null, run_status: null } as never,
      { id: 'usb', run: null, run_status: null, bin: false } as never,
    ]
    vi.spyOn(api, 'rereadScenarios').mockResolvedValue({ ok: true })
    await made.w.find('button.scn').trigger('click')
    made.w.findComponent(Popover).vm.$emit('show')
    await flushPromises()
    return made
  }
  const row = (s: string) => document.querySelector<HTMLElement>(`.rpk [data-scenario="${s}"]`)!
  const line = (s: string) => row(s).closest<HTMLElement>('.rpk-ln')!
  const trash = (s: string) => line(s).querySelector<HTMLElement>('[data-a="delete"]')!
  const ask = (s: string) => line(s).querySelector<HTMLElement>('.rpk-ask')!
  const yes = (s: string) => ask(s).querySelector<HTMLButtonElement>('[data-a="delete-yes"]')!
  const no = (s: string) => ask(s).querySelector<HTMLButtonElement>('[data-a="delete-no"]')!
  const isOpen = (s: string) => ask(s).dataset.on === 'true'

  it('on a disk with a recycle bin it deletes at once, as before, and asks nothing', async () => {
    await opened()
    const del = vi.spyOn(api, 'deleteScenario').mockResolvedValue({ ok: true, bin: true })
    trash('daily').click()
    await flushPromises()
    expect(del).toHaveBeenCalledWith('daily', false)
    expect(line('daily').querySelector('.rpk-ask')).toBeNull()
  })

  it('on a disk with no recycle bin the trash asks first, under its line, with the keyboard on Delete', async () => {
    await opened()
    const del = vi.spyOn(api, 'deleteScenario').mockResolvedValue({ ok: true, bin: false })
    expect(trash('usb').getAttribute('aria-label')).toBe(i18n.global.t('runs.keep.delNoBin'))
    expect(isOpen('usb')).toBe(false)
    expect(ask('usb').hasAttribute('inert')).toBe(true)
    trash('usb').click()
    await flushPromises()
    expect(del).not.toHaveBeenCalled()
    expect(isOpen('usb')).toBe(true)
    expect(ask('usb').hasAttribute('inert')).toBe(false)
    expect(trash('usb').getAttribute('aria-expanded')).toBe('true')
    expect(ask('usb').textContent).toContain(i18n.global.t('runs.keep.askNoBin', { s: 'usb' }))
    expect(document.activeElement).toBe(yes('usb'))
    expect(yes('usb').className).toContain('solid')
  })

  it.each(['Esc', 'Cancel', 'the trash again'])('%s folds the question and gives the keyboard back to the line', async (how) => {
    await opened()
    const del = vi.spyOn(api, 'deleteScenario')
    trash('usb').click()
    await flushPromises()
    if (how === 'Esc') expect(handleEscape()).toBe(true)
    else if (how === 'Cancel') no('usb').click()
    else trash('usb').click()
    await flushPromises()
    expect(isOpen('usb')).toBe(false)
    expect(document.activeElement).toBe(row('usb'))
    expect(document.querySelector('.rpk')).not.toBeNull() // the list stays open
    expect(del).not.toHaveBeenCalled()
  })

  it('the Delete key asks too; Delete in the question deletes it, and the keyboard goes on to the next line', async () => {
    await opened()
    const del = vi.spyOn(api, 'deleteScenario').mockResolvedValue({ ok: true, bin: false })
    row('usb').focus()
    row('usb').dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }))
    await flushPromises()
    expect(del).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(yes('usb'))
    yes('usb').click()
    await flushPromises()
    expect(del).toHaveBeenCalledWith('usb', true)
    expect(document.activeElement).toBe(row('daily'))
  })

  it('nothing says Recycle Bin where there is none', async () => {
    await opened()
    vi.spyOn(api, 'deleteScenario').mockResolvedValue({ ok: true, bin: false })
    trash('usb').click()
    await flushPromises()
    const said = [line('usb').textContent, trash('usb').getAttribute('aria-label'), i18n.global.t('runs.keep.delTipNoBin')].join(' ')
    expect(said).not.toMatch(/in the recycle bin|to the recycle bin/i)
  })

  it('a failed delete folds the question, says why and gives the keyboard back to the line', async () => {
    await opened()
    vi.spyOn(api, 'deleteScenario').mockRejectedValue(new ApiError(409, 'x', 'inUse', 'usb'))
    trash('usb').click()
    await flushPromises()
    yes('usb').click()
    await flushPromises()
    expect(isOpen('usb')).toBe(false)
    expect(document.activeElement).toBe(row('usb'))
  })
})
