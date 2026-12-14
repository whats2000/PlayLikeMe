import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import { api } from '../api/client'
import type { UiRun } from '../api/contract'
import { i18n } from '../i18n'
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
  conn.status = [{ id: 'toy', run: 'toy-0003', run_status: 'running', mode: 'safe' } as never]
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

  it('picking a run loads it', async () => {
    const { w, load } = await make()
    await w.find('button.scn').trigger('click')
    await flushPromises()
    rows()[1].click()
    await flushPromises()
    expect(load).toHaveBeenCalledWith('toy', 'toy-0002')
  })
})
