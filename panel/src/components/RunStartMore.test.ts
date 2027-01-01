import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import { api, ApiError } from '../api/client'
import type { RunSettings, RunSettingsPlan, UiRun } from '../api/contract'
import { i18n } from '../i18n'
import { useConnection } from '../stores/connection'
import { useRun } from '../stores/run'
import { useRunSettings } from '../stores/runSettings'
import { useRunStart } from '../stores/runStart'
import RunStartPopover from './RunStartPopover.vue'

const OWN: RunSettings = { resume_after_idle_ms: 60000, frame_stall_ms: 5000, unknown_grace_ms: 3000 }
const mounted: { unmount(): void }[] = []

/** the start box with one tab chosen, on an engine that keeps what is set */
async function make(here: Partial<RunSettings> = {}, own: RunSettings = OWN, unread?: Error) {
  const pinia = createPinia()
  setActivePinia(pinia)
  useRun().doc = structuredClone(toy) as unknown as UiRun
  useConnection().state = 'online'
  let plan: RunSettingsPlan = { ...own, ...here, default: own }
  vi.spyOn(api, 'targets').mockResolvedValue([{ id: 'T1', title: 'Example', url: 'https://example.test/game', type: 'page' }] as never)
  vi.spyOn(api, 'chromePort').mockResolvedValue({ port: 59997, remembered: false })
  vi.spyOn(api, 'launchPlan').mockRejectedValue(new ApiError(500, 'x'))
  vi.spyOn(api, 'runSettings').mockImplementation(async () => {
    if (unread) throw unread
    return plan
  })
  const save = vi.spyOn(api, 'setRunSettings').mockImplementation(async (_id, body) => {
    const set = Object.fromEntries(Object.entries(body).map(([k, v]) => [k, v ?? own[k as keyof RunSettings]]))
    return (plan = { ...plan, ...set })
  })
  const start = vi.spyOn(api, 'startRun').mockReturnValue(new Promise(() => {}))
  const rs = useRunStart()
  const w = mount(RunStartPopover, { attachTo: document.body, global: { plugins: [pinia, i18n, PrimeVue] } })
  mounted.push(w)
  rs.open()
  rs.openedAt = 0
  await flushPromises()
  const head = () => w.find('[data-a="more"]')
  const unfold = async () => void (await head().trigger('click'))
  const row = (x: string) => w.find(`[data-setting="${x}"]`)
  const number = (x: string) => row(x).find<HTMLInputElement>('.un input')
  const type = async (x: string, text: string) => {
    const f = number(x)
    f.element.focus()
    f.element.value = ''
    for (const ch of text) await f.trigger('keypress', { key: ch, code: `Digit${ch}` })
    return f
  }
  const said = () => (w.find('.rsp-errw').classes().includes('on') ? w.find('.rsp-err').text() : '')
  const go = async () => {
    await w.find('[data-a="go"]').trigger('click')
    await flushPromises()
  }
  return { w, rs, save, start, head, unfold, row, number, type, said, go, settings: useRunSettings() }
}
type Box = Awaited<ReturnType<typeof make>>
const unfolded = (b: Box) => b.head().attributes('aria-expanded') === 'true' && b.w.find('[data-more-fold]').attributes('inert') === undefined
const enter = async (f: ReturnType<Box['number']>, o: object = {}) => {
  await f.trigger('keydown', { key: 'Enter', code: 'Enter', ...o })
  await flushPromises()
}

beforeEach(() => {
  i18n.global.locale.value = 'en'
  localStorage.clear()
})
afterEach(() => {
  for (const w of mounted.splice(0)) w.unmount()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('other run settings, the last line of the start box', () => {
  it('stands under 開始, folded, and says nothing when nothing differs', async () => {
    const b = await make()
    expect(b.w.find('.rsp').element.lastElementChild).toBe(b.w.find('[data-more]').element)
    expect(unfolded(b)).toBe(false)
    expect(b.w.find('[data-more-fold]').attributes('inert')).toBeDefined()
    expect(b.w.find('[data-more-changed]').exists()).toBe(false)
    await b.unfold()
    expect(unfolded(b)).toBe(true)
    expect(['pause', 'stall', 'grace'].map((x) => b.number(x).element.value)).toEqual(['60', '5', '3'])
    expect(b.w.findAll('[data-a="setting-reset"]')).toHaveLength(0)
  })

  it('folded, it says how many differ; each of those has the button back to the default, which goes once used', async () => {
    const b = await make({ resume_after_idle_ms: 0, unknown_grace_ms: 9000 })
    expect(b.w.find('[data-more-changed]').text()).toBe('2 changed')
    await b.unfold()
    expect(b.row('stall').find('[data-a="setting-reset"]').exists()).toBe(false)
    const back = b.row('grace').find('[data-a="setting-reset"]')
    expect(back.attributes('aria-label')).toBe('Back to the default: 3 s')
    await back.trigger('click')
    await flushPromises()
    expect(b.save).toHaveBeenCalledExactlyOnceWith('toy', { unknown_grace_ms: null })
    expect(b.number('grace').element.value).toBe('3')
    expect(b.settings.differing).toEqual(['resume_after_idle_ms'])
  })

  it('a number is saved on Enter, in ms, and its row says so; the default typed is forgotten', async () => {
    const b = await make()
    await b.unfold()
    await enter(await b.type('stall', '20'))
    expect(b.save).toHaveBeenLastCalledWith('toy', { frame_stall_ms: 20000 })
    expect(b.row('stall').find('[data-note="saved"]').exists()).toBe(true)
    await enter(await b.type('stall', '5'))
    expect(b.save).toHaveBeenLastCalledWith('toy', { frame_stall_ms: null })
    expect(b.start).not.toHaveBeenCalled()
  })

  it('the switch turns the pause off, and on again with the seconds it had', async () => {
    const b = await make({ resume_after_idle_ms: 20000 })
    await b.unfold()
    const sw = b.row('pause').find('[data-a="setting-on"] input')
    await sw.setValue(false)
    await flushPromises()
    expect(b.save).toHaveBeenLastCalledWith('toy', { resume_after_idle_ms: 0 })
    expect(b.row('pause').find('.rsm-fold').attributes('inert')).toBeDefined()
    await sw.setValue(true)
    await flushPromises()
    expect(b.save).toHaveBeenLastCalledWith('toy', { resume_after_idle_ms: 20000 })
  })

  it('a scenario\'s own odd value is shown as it is, and looking at it changes nothing', async () => {
    const b = await make({}, { resume_after_idle_ms: 86_400_000, frame_stall_ms: 1500, unknown_grace_ms: 3000 })
    await b.unfold()
    expect([b.number('pause').element.value, b.number('stall').element.value]).toEqual(['86400', '1.5'])
    for (const x of ['pause', 'stall']) {
      b.number(x).element.focus()
      await enter(b.number(x))
      await b.number(x).trigger('blur')
    }
    await flushPromises()
    expect(b.save).not.toHaveBeenCalled()
    expect(b.number('pause').element.value).toBe('86400')
    await enter(await b.type('pause', '999'))
    expect(b.save).toHaveBeenLastCalledWith('toy', { resume_after_idle_ms: 120_000 })
    await b.row('pause').find('[data-a="setting-reset"]').trigger('click')
    await flushPromises()
    expect(b.save).toHaveBeenLastCalledWith('toy', { resume_after_idle_ms: null })
  })

  it('a start waits for what is typed and for its save: Ctrl+Enter in the field saves, then starts', async () => {
    const b = await make()
    await b.unfold()
    let kept!: () => void
    b.save.mockImplementationOnce(() => new Promise((r) => (kept = () => r({ ...OWN, frame_stall_ms: 20000, default: OWN }))))
    await enter(await b.type('stall', '20'), { ctrlKey: true })
    expect(b.save).toHaveBeenCalledTimes(1)
    expect(b.start).not.toHaveBeenCalled()
    kept()
    await flushPromises()
    expect(b.start).toHaveBeenCalledTimes(1)
  })

  it('the box closed while it waits: nothing starts', async () => {
    const b = await make()
    await b.unfold()
    let kept!: () => void
    b.save.mockImplementationOnce(() => new Promise((r) => (kept = () => r({ ...OWN, default: OWN }))))
    const f = await b.type('stall', '999')
    await enter(f, { ctrlKey: true }) // out of range: nothing was told while typing
    expect(b.save).toHaveBeenCalledExactlyOnceWith('toy', { frame_stall_ms: 60000 })
    b.rs.close()
    kept()
    await flushPromises()
    expect(b.start).not.toHaveBeenCalled()
  })

  it('one that could not be saved: said in the one error place, the group unfolds, nothing starts, and the value is the engine\'s again', async () => {
    const b = await make()
    await b.unfold()
    b.save.mockRejectedValueOnce(new ApiError(500, 'workspace.json is not a JSON object'))
    await b.type('grace', '8')
    await b.unfold() // folded again with it typed
    expect(unfolded(b)).toBe(false)
    await b.go()
    expect(b.start).not.toHaveBeenCalled()
    expect(b.said()).toBe('Could not save: workspace.json is not a JSON object')
    expect(unfolded(b)).toBe(true)
    expect(b.number('grace').element.value).toBe('3')
    await b.go() // what is on screen is what runs
    expect(b.start).toHaveBeenCalledTimes(1)
    expect(b.said()).toBe('')
  })

  it('an engine that cannot say them: the line cannot be opened, and a start still works', async () => {
    const b = await make({}, OWN, new ApiError(404, 'x'))
    expect(b.head().attributes('disabled')).toBeDefined()
    await b.go()
    expect(b.start).toHaveBeenCalledTimes(1)
  })

  it('has its words in every language', () => {
    for (const l of i18n.global.availableLocales) {
      const words = (i18n.global.getLocaleMessage(l) as never as { start: { more: Record<string, unknown> } }).start.more
      expect([l, Object.keys(words).sort()]).toEqual([l, ['changed', 'grace', 'is', 'off', 'pause', 'secs', 'stall', 'title']])
    }
  })
})
