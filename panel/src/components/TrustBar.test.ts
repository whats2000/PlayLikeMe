import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import PrimeVue from 'primevue/config'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import { api, ApiError } from '../api/client'
import type { ScenarioStatus, UiRun } from '../api/contract'
import { i18n } from '../i18n'
import { useAgent } from '../stores/agent'
import { useCode } from '../stores/code'
import { useConnection } from '../stores/connection'
import { useRun } from '../stores/run'
import { READY_GUARD_MS } from '../stores/runStart'
import { useToasts } from '../stores/toasts'
import TrustBar from './TrustBar.vue'

const t = i18n.global.t as unknown as (k: string, a?: Record<string, unknown>) => string
const entry = (x: Partial<ScenarioStatus> = {}) =>
  ({ id: 'toy', run: null, run_status: null, source: 'https://example.test/someone/toy.git', trusted: false, code: true, ...x }) as ScenarioStatus

const mounted: { unmount(): void }[] = []
async function make(x: Partial<ScenarioStatus> = {}) {
  const pinia = createPinia()
  setActivePinia(pinia)
  const run = useRun()
  run.doc = structuredClone(toy) as unknown as UiRun
  const conn = useConnection()
  conn.state = 'online'
  document.body.innerHTML = '<div data-region="titlebar"><button class="scn"></button><button data-a="start"></button></div>'
  const w = mount(TrustBar, { attachTo: document.body, global: { plugins: [pinia, i18n, PrimeVue] } })
  mounted.push(w)
  conn.status = [entry(x)]
  await flushPromises()
  vi.setSystemTime(Date.now() + READY_GUARD_MS)
  const btn = (a: string) => w.find(`[data-a="${a}"]`)
  const press = async (a: string) => {
    await btn(a).trigger('click')
    await flushPromises()
  }
  return { w, run, conn, btn, press, acts: () => w.findAll('.trb-r [data-a]').map((b) => b.attributes('data-a')) }
}
const noPackage = () => new ApiError(502, 'x', 'packages', null, { why: { kind: 'not_found', package: 'grid-tools>=9' }, output: ['No match'] })

beforeEach(() => {
  i18n.global.locale.value = 'en'
  vi.useFakeTimers({ toFake: ['Date'] })
})
afterEach(() => {
  for (const w of mounted.splice(0)) w.unmount()
  document.body.innerHTML = ''
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('TrustBar', () => {
  it('asks about a scenario with code of its own: where it is from, and what can be done', async () => {
    const { w, acts } = await make()
    expect(w.classes()).toContain('on')
    expect(w.attributes('inert')).toBeUndefined()
    expect(w.text()).toContain(t('trust.code'))
    expect(w.text()).toContain('example.test/someone/toy.git')
    expect(acts()).toEqual(['code', 'ask', 'remove', 'trust'])
  })

  it('看程式碼 opens its code over the graph, and closes it again', async () => {
    vi.spyOn(api, 'scenarioCode').mockResolvedValue({ files: [{ path: 'nodes/next_move.py', text: 'x' }], nodes: [] })
    const { btn, press } = await make()
    expect(btn('code').text()).toBe(t('trust.see'))
    expect(btn('code').attributes('aria-pressed')).toBe('false')
    await press('code')
    expect(useCode().shown).toMatchObject({ id: 'toy', file: 'nodes/next_move.py' })
    expect(btn('code').attributes('aria-pressed')).toBe('true')
    await press('code')
    expect(useCode().shown).toBeNull()
  })

  it('one with none of its own is asked in other words, with nothing to read', async () => {
    const { w, acts } = await make({ code: false })
    expect(w.text()).toContain(t('trust.plain'))
    expect(acts()).toEqual(['remove', 'trust'])
  })

  it('is shut for any other scenario', async () => {
    for (const x of [{ trusted: true }, { trusted: undefined }]) {
      const { w } = await make(x)
      expect(w.classes()).not.toContain('on')
      expect(w.attributes('inert')).toBeDefined()
    }
  })

  it('installing: the one thing to press is Cancel; done, it slides shut still saying it', async () => {
    const { w, press, acts } = await make()
    let ok!: () => void
    vi.spyOn(api, 'trust').mockReturnValue(new Promise((y) => (ok = () => y({ ok: true }))))
    await press('trust')
    expect(w.text()).toContain(t('trust.installing'))
    expect(acts()).toEqual(['cancel'])
    ok()
    await flushPromises()
    expect(w.classes()).not.toContain('on')
    expect(w.text()).toContain(t('trust.installing')) // no other words flash by while it goes
  })

  it('Cancel brings the question back once the engine has stopped', async () => {
    const { w, press, btn } = await make()
    let no!: (e: unknown) => void
    vi.spyOn(api, 'trust').mockReturnValue(new Promise((_, n) => (no = n)))
    vi.spyOn(api, 'cancelTrust').mockResolvedValue({ ok: true })
    await press('trust')
    await press('cancel')
    expect(btn('cancel').attributes('aria-disabled')).toBe('true')
    no(new ApiError(409, 'x', 'cancelled'))
    await flushPromises()
    expect(w.text()).toContain(t('trust.code'))
  })

  it('failed: why, Debug, Remove and Try again', async () => {
    const { w, press, acts } = await make()
    const call = vi.spyOn(api, 'trust').mockRejectedValue(noPackage())
    await press('trust')
    expect(w.find('[role="alert"]').text()).toBe(t('trust.failed.not_found', { p: 'grid-tools>=9' }))
    expect(w.find('[data-mark="install:toy"]').exists()).toBe(true)
    expect(acts()).toEqual(['debug', 'remove', 'trust'])
    expect(w.find('[data-a="trust"]').text()).toBe(t('trust.retry'))
    await press('debug')
    expect(useAgent().open).toBe(true)
    expect(useAgent().preview).toContain('No match')
    await press('trust')
    expect(call).toHaveBeenCalledTimes(2)
  })

  it('Remove deletes the scenario on screen, and the toast undoes it', async () => {
    const { press } = await make()
    const del = vi.spyOn(api, 'deleteScenario').mockResolvedValue({ ok: true, bin: true })
    await press('remove')
    expect(del).toHaveBeenCalledWith('toy', false)
    expect(useToasts().latest).toMatchObject({ text: t('runs.keep.deleted', { s: 'toy' }), label: t('runs.keep.undo') })
  })

  it('on a disk with no recycle bin Remove asks first: nothing could undo it', async () => {
    const { w, press, acts } = await make({ bin: false })
    const del = vi.spyOn(api, 'deleteScenario').mockResolvedValue({ ok: true, bin: false })
    await press('remove')
    expect(del).not.toHaveBeenCalled()
    expect(w.text()).toContain(t('runs.keep.askNoBin', { s: 'toy' }))
    expect(acts()).toEqual(['keep', 'remove-yes'])
    await press('keep')
    expect(acts()).toEqual(['code', 'ask', 'remove', 'trust'])
    await press('remove')
    await press('remove-yes')
    expect(del).toHaveBeenCalledWith('toy', true)
  })

  it('a press meant for the scenario before does not trust or delete the next one', async () => {
    const { run, conn, press } = await make()
    const call = vi.spyOn(api, 'trust').mockResolvedValue({ ok: true })
    const del = vi.spyOn(api, 'deleteScenario').mockResolvedValue({ ok: true })
    conn.status = [entry({ id: 'coins' })]
    run.doc = { ...run.doc!, scenario: { ...run.doc!.scenario, id: 'coins' } }
    await flushPromises()
    await press('trust')
    await press('remove')
    expect(call).not.toHaveBeenCalled()
    expect(del).not.toHaveBeenCalled()
    vi.setSystemTime(Date.now() + READY_GUARD_MS)
    await press('trust')
    expect(call).toHaveBeenCalledWith('coins')
  })

  it('the keyboard stays in the bar as it changes, then goes to ▶', async () => {
    const { w, btn } = await make()
    let ok!: () => void
    vi.spyOn(api, 'trust').mockReturnValue(new Promise((y) => (ok = () => y({ ok: true }))))
    ;(btn('trust').element as HTMLElement).focus()
    await btn('trust').trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(w.find('[role="region"]').element)
    ok()
    await flushPromises()
    expect(document.activeElement).toBe(document.querySelector('[data-a="start"]'))
  })

  it('a removed scenario sends the keyboard to the name of the one shown now; a mouse press moves nothing', async () => {
    const { btn, conn, w } = await make()
    ;(btn('remove').element as HTMLElement).focus()
    conn.status = []
    await flushPromises()
    expect(w.classes()).not.toContain('on')
    expect(document.activeElement).toBe(document.querySelector('.scn'))
  })

  it('the list read again leaves the keyboard on its button', async () => {
    const { btn, conn } = await make()
    const b = btn('trust').element as HTMLElement
    b.focus()
    conn.status = [entry()]
    await flushPromises()
    expect(document.activeElement).toBe(b)
  })

  it('a key held down presses once', async () => {
    const { btn } = await make()
    const e = new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true })
    btn('remove').element.dispatchEvent(e)
    expect(e.defaultPrevented).toBe(true)
  })

  it('offline it can be read, and waits for the engine', async () => {
    const { conn, btn, press } = await make()
    const call = vi.spyOn(api, 'trust')
    conn.state = 'offline'
    await flushPromises()
    expect(btn('trust').attributes('aria-disabled')).toBe('true')
    expect(btn('remove').attributes('aria-disabled')).toBe('true')
    await press('trust')
    expect(call).not.toHaveBeenCalled()
  })
})
