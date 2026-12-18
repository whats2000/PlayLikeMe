import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import { api } from '../api/client'
import type { Incident, UiRun } from '../api/contract'
import { i18n } from '../i18n'
import { useAgent } from '../stores/agent'
import { useRun } from '../stores/run'
import InspectorIncident from './InspectorIncident.vue'

const INC: Incident = {
  id: 'toy-000006-unknown_state', kind: 'unknown_state', reason: 'The screen is not one this scenario knows.', state: null, expected: null,
  frames: [], frames_after: [], mode: 'observe', version: 1,
} as unknown as Incident

const mounted: { unmount(): void }[] = []
async function make(inc: Incident = INC) {
  const pinia = createPinia()
  setActivePinia(pinia)
  useRun().doc = structuredClone(toy) as unknown as UiRun
  vi.spyOn(api, 'incident').mockResolvedValue(inc)
  const w = mount(InspectorIncident, { props: { id: INC.id }, attachTo: document.body, global: { plugins: [pinia, i18n, PrimeVue] } })
  mounted.push(w)
  await flushPromises()
  return w
}

beforeEach(() => {
  i18n.global.locale.value = 'en'
})
afterEach(() => {
  for (const w of mounted.splice(0)) w.unmount()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('InspectorIncident', () => {
  it('while the incident loads it shows the spinner and the word Loading after 300 ms, not a bare …', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    useRun().doc = structuredClone(toy) as unknown as UiRun
    let answer: (i: Incident) => void = () => {}
    vi.spyOn(api, 'incident').mockImplementation(() => new Promise<Incident>((r) => (answer = r)))
    const w = mount(InspectorIncident, { props: { id: INC.id }, attachTo: document.body, global: { plugins: [pinia, i18n, PrimeVue] } })
    mounted.push(w)
    await flushPromises()
    expect(w.find('.note [role="status"]').exists()).toBe(false) // a quick load flashes nothing
    await new Promise((r) => setTimeout(r, 350))
    const s = w.find('.note [role="status"]')
    expect(s.exists()).toBe(true)
    expect(s.text()).toBe('Loading')
    expect(s.find('.ls-ring').exists()).toBe(true)
    expect(w.find('.note').text()).toBe('Loading')
    i18n.global.locale.value = 'zh-TW'
    await flushPromises()
    expect(w.find('.note').text()).toBe('載入中')
    answer(INC)
    await flushPromises()
    expect(w.find('.note').exists()).toBe(false)
  })

  it('heads the inspector with the step and the kind in panel words; the bundle id only in the tip', async () => {
    i18n.global.locale.value = 'zh-TW'
    await make()
    const { useInspector } = await import('../stores/inspector')
    const head = useInspector().head
    expect(head.sub).toBe('#6 · 認不出畫面')
    expect(head.sub).not.toContain(INC.id)
    expect(head.tip).toBe(INC.id)
  })

  it('offers Debug with agent: the composer opens with the incident attached and its reason', async () => {
    const w = await make()
    const b = w.find('button[data-a="debug"]')
    expect(b.text()).toBe('Debug with agent')
    await b.trigger('click')
    const agent = useAgent()
    expect(agent.open).toBe(true)
    expect(agent.incident).toBe(INC.id)
    expect(agent.text).toContain(INC.reason)
  })

  it('says why in the panel\'s words, the English sentence in the tip, the button under it inside the alert', async () => {
    i18n.global.locale.value = 'zh-TW'
    const w = await make()
    const alert = w.find('.alert')
    expect(alert.find('.alert-t').text()).toBe('認不出畫面')
    expect(alert.find('.alert-t').text()).not.toMatch(/[A-Za-z]{3,}/)
    expect(alert.find('button[data-a="debug"]').exists()).toBe(true)
    // the composer says it in the panel's words too, the mark first
    await alert.find('button[data-a="debug"]').trigger('click')
    expect(useAgent().text).toMatch(/^@圖片1 第 #\d+ 步卡住：認不出畫面。請找出原因並提出修正。$/)
  })

  it('lists every plain field of the incident, and opens on its first frame', async () => {
    const w = await make({ ...INC, frames: ['run/r/a', 'run/r/b'], frames_after: ['run/r/c'], seq: 6, recovered: false } as unknown as Incident)
    const keys = w.findAll('.kv > span:nth-child(odd)').map((x) => x.text())
    for (const k of ['id', 'kind', 'reason', 'mode', 'version', 'seq', 'recovered']) expect(keys).toContain(k)
    // objects and nulls are not plain fields
    expect(keys).not.toContain('frames')
    expect(keys).not.toContain('state')
    expect(w.find('.thumb.on img').attributes('src')).toContain('run/r/a')
  })
})
