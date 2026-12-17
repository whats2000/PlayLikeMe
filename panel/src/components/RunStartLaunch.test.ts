import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import { api, ApiError } from '../api/client'
import type { LaunchPlan, Target, UiRun } from '../api/contract'
import { i18n } from '../i18n'
import { useConnection } from '../stores/connection'
import { useRun } from '../stores/run'
import { READY_GUARD_MS, useRunStart } from '../stores/runStart'
import RunStartPopover from './RunStartPopover.vue'

const GAME: Target = { id: 'T1', title: 'Toy game', url: 'https://example.test/game' }
const BLANK: Target = { id: 'B1', title: 'New tab', url: 'about:blank' }
const PLAN: LaunchPlan = { kind: 'chrome', url: 'https://example.test/game', window: [540, 830], default: { url: 'https://example.test/game', window: [540, 830] } }

const mounted: { unmount(): void }[] = []
/** a daemon with no debug Chrome until a launch succeeds, whose launch `fn` may be replaced */
async function make(opts: { tab?: Target; plan?: LaunchPlan } = {}) {
  const tab = opts.tab ?? GAME
  const state = { open: false, tab }
  const pinia = createPinia()
  setActivePinia(pinia)
  useRun().doc = structuredClone(toy) as unknown as UiRun
  useConnection().state = 'online'
  vi.spyOn(api, 'targets').mockImplementation(async () => {
    if (!state.open) throw new ApiError(503, 'no Chrome on debug port 59997')
    return [state.tab]
  })
  vi.spyOn(api, 'chromePort').mockResolvedValue({ port: 59997, remembered: false })
  vi.spyOn(api, 'launchPlan').mockResolvedValue(opts.plan ?? PLAN)
  const launch = vi.spyOn(api, 'launch').mockImplementation(async (_s, port) => {
    state.open = true
    return { port, remembered: true, targets: [state.tab], tab: state.tab.id }
  })
  const rs = useRunStart()
  rs.open()
  rs.openedAt = 0
  const start = vi.spyOn(rs, 'start').mockResolvedValue()
  const w = mount(RunStartPopover, { attachTo: document.body, global: { plugins: [pinia, i18n, PrimeVue] } })
  mounted.push(w)
  await flushPromises()
  return { w, rs, launch, start, state }
}
type W = Awaited<ReturnType<typeof make>>['w']
const go = (w: W) => w.find('[data-a="go"]')
const field = (w: W) => w.find<HTMLInputElement>('[data-port-input]')
const said = (w: W) => (w.find('.rsp-errw').classes().includes('on') ? w.find('.rsp-err').text() : '')

beforeEach(() => {
  i18n.global.locale.value = 'en'
  localStorage.clear()
})
afterEach(() => {
  vi.useRealTimers()
  for (const w of mounted.splice(0)) w.unmount()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('the one main button', () => {
  it('opens Chrome with the port in the field, then reads Open Chrome → Opening… → Start', async () => {
    const { w, rs, launch } = await make()
    expect(go(w).text()).toBe('Open Chrome')
    await field(w).setValue('9444')
    let release!: () => void
    const held = new Promise<void>((r) => (release = r))
    launch.mockImplementationOnce(async (_s, port) => {
      await held
      return { port, remembered: true, targets: [GAME], tab: 'T1' }
    })
    await go(w).trigger('click')
    expect(launch).toHaveBeenCalledWith('toy', 9444)
    expect(go(w).text()).toBe('Opening…')
    expect(go(w).attributes('disabled')).toBeDefined()
    expect(go(w).attributes('data-kind')).toBe('busy')
    expect(w.findAll('button[data-a="go"]')).toHaveLength(1) // the same button, not a second one
    release()
    await flushPromises()
    expect(go(w).text()).toBe('Start')
    expect(go(w).attributes('data-kind')).toBe('go')
    expect(rs.target).toBe('T1')
  })

  it('has the only spinner of the box, on the button pressed', async () => {
    const { w, launch } = await make()
    launch.mockImplementationOnce(() => new Promise(() => {}))
    await go(w).trigger('click')
    expect(w.findAll('.rsp-spin')).toHaveLength(1)
    expect(go(w).find('.rsp-spin').exists()).toBe(true)
    expect(w.find('.p-progressspinner').exists()).toBe(false)
    expect(w.find('[data-a="port-find"]').classes()).not.toContain('p-button-loading')
    expect(field(w).attributes('disabled')).toBeDefined() // the port cannot change under a launch
  })

  it('is the box\'s one start key: Enter on it and Ctrl+Enter anywhere open Chrome, a repeat or the key that opened it do not', async () => {
    const { w, rs, launch } = await make()
    await go(w).trigger('keydown', { key: 'Enter', repeat: true })
    rs.openedAt = Date.now()
    await go(w).trigger('keydown', { key: 'Enter' })
    expect(launch).not.toHaveBeenCalled()
    rs.openedAt = 0
    await w.find('[data-mode="observe"]').trigger('keydown', { key: 'Enter' })
    expect(launch).not.toHaveBeenCalled() // Enter on a mode picks it
    await w.find('[data-mode="observe"]').trigger('keydown', { key: 'Enter', ctrlKey: true })
    expect(launch).toHaveBeenCalledTimes(1)
  })

  it('Enter in the port field looks at the port; it does not open Chrome', async () => {
    const { w, launch } = await make()
    vi.spyOn(api, 'setChromePort').mockRejectedValue(new ApiError(503, 'none'))
    await field(w).setValue('9444')
    await field(w).trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(api.setChromePort).toHaveBeenCalledWith(9444)
    expect(launch).not.toHaveBeenCalled()
  })

  it('a press in the 0.6 s after it turned into Start does not start; one after does', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(1_000_000)
    const { w, rs, start } = await make()
    rs.mode = 'observe'
    await go(w).trigger('click') // Open Chrome
    await flushPromises()
    expect(go(w).text()).toBe('Start')
    await go(w).trigger('click')
    await go(w).trigger('keydown', { key: 'Enter' })
    await w.find('[data-tab]').trigger('keydown', { key: 'Enter', ctrlKey: true })
    expect(start).not.toHaveBeenCalled()
    vi.setSystemTime(1_000_000 + READY_GUARD_MS + 1)
    await go(w).trigger('click')
    expect(start).toHaveBeenCalledTimes(1)
  })

  it('a tab found by a port that has Chrome arms the same guard', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(2_000_000)
    const { w, rs, start, state } = await make()
    rs.mode = 'observe'
    state.open = true
    vi.spyOn(api, 'setChromePort').mockResolvedValue({ port: 9333, remembered: true, targets: [GAME] })
    await w.find('[data-a="port-find"]').trigger('click')
    await flushPromises()
    expect(go(w).text()).toBe('Start')
    await go(w).trigger('click')
    expect(start).not.toHaveBeenCalled()
  })

  it('where Chrome is already there the box shows Start at once, and a press right then is the opening key\'s business, not this guard', async () => {
    const { w, rs, state, start } = await make()
    state.open = true
    await rs.refreshTargets()
    rs.mode = 'observe'
    await flushPromises()
    expect(go(w).text()).toBe('Start')
    // none -> Start by a listing is the same turn as by a launch: it is guarded too
    await go(w).trigger('click')
    expect(start).not.toHaveBeenCalled()
  })
})

describe('what goes wrong is said in one place above the button', () => {
  it.each([
    ['no_chrome', 503, 'Chrome is not installed on this computer', 'go'],
    ['timeout', 504, 'Chrome did not answer on port 9444', 'go'],
    ['profile_open', 409, "PlayLikeMe's Chrome is already open without a debug port. Close it, then open again.", 'go'],
    ['port_busy', 409, 'Port 9444 is used by another program', 'field'],
  ])('%s: the words, and the keyboard on the %s', async (code, status, words, focus) => {
    const { w, launch } = await make()
    await field(w).setValue('9444')
    launch.mockRejectedValue(new ApiError(status, 'English from the daemon', code))
    await go(w).trigger('click')
    await flushPromises()
    expect(said(w)).toBe(words)
    expect(w.findAll('.rsp-err')).toHaveLength(1)
    expect(w.text()).not.toContain('English from the daemon')
    expect(document.activeElement).toBe((focus === 'go' ? go(w) : field(w)).element)
    expect(go(w).text()).toBe('Open Chrome') // pressing again is all it takes
    expect(go(w).attributes('disabled')).toBeUndefined()
  })

  it('a port out of range is said there too, with the keyboard on the field', async () => {
    const { w, launch } = await make()
    await field(w).setValue('80')
    await go(w).trigger('click')
    await flushPromises()
    expect(launch).not.toHaveBeenCalled()
    expect(said(w)).toBe('Enter a port from 1024 to 65535')
    expect(document.activeElement).toBe(field(w).element)
    expect(field(w).attributes('aria-invalid')).toBe('true')
    expect(field(w).attributes('aria-describedby')).toBe(w.find('.rsp-err').attributes('id'))
  })

  it('typing in the field takes the sentence away', async () => {
    const { w, launch } = await make()
    launch.mockRejectedValue(new ApiError(503, 'x', 'no_chrome'))
    await go(w).trigger('click')
    await flushPromises()
    expect(said(w)).not.toBe('')
    await field(w).setValue('9445')
    expect(said(w)).toBe('')
  })

  it('the same words in every language', async () => {
    for (const [loc, words] of [['zh-TW', '這台電腦找不到 Chrome'], ['zh-CN', '这台电脑找不到 Chrome'], ['ja', 'このコンピューターに Chrome が見つかりません']] as const) {
      i18n.global.locale.value = loc
      const { w, launch } = await make()
      launch.mockRejectedValue(new ApiError(503, 'x', 'no_chrome'))
      await go(w).trigger('click')
      await flushPromises()
      expect(said(w)).toBe(words)
      w.unmount()
      vi.restoreAllMocks()
    }
  })
})

describe('after a launch', () => {
  it('the tab it opened is chosen and has the keyboard', async () => {
    const { w, rs } = await make()
    ;(go(w).element as HTMLElement).focus()
    await go(w).trigger('click')
    await flushPromises()
    expect(rs.target).toBe('T1')
    expect(w.find('[data-tab="T1"]').attributes('aria-checked')).toBe('true')
    expect(document.activeElement).toBe(w.find('[data-tab="T1"]').element)
  })

  it('a page not declared leaves a blank tab, the hint, and a list that reads itself every second until a page is there', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const { w, state, rs } = await make({ tab: BLANK, plan: { kind: 'chrome', url: null, window: [640, 360], default: { url: null, window: [640, 360] } } })
    expect(w.find('[data-plan="page"] input').attributes('placeholder')).toBe('Blank tab')
    await go(w).trigger('click')
    await flushPromises()
    expect(w.find('[data-waiting]').text()).toBe('Open the page in Chrome; this list updates by itself')
    const listed = vi.mocked(api.targets)
    listed.mockClear()
    await vi.advanceTimersByTimeAsync(3100)
    expect(listed).toHaveBeenCalledTimes(3)
    expect(w.find('[data-listing]').exists()).toBe(false) // it reads quietly: no flicker
    state.tab = { id: 'B1', title: 'Toy game', url: 'https://example.test/game' }
    await vi.advanceTimersByTimeAsync(1000)
    await flushPromises()
    expect(w.find('[data-tab="B1"]').text()).toContain('Toy game')
    expect(w.find('[data-waiting]').exists()).toBe(false)
    listed.mockClear()
    await vi.advanceTimersByTimeAsync(5000)
    expect(listed).not.toHaveBeenCalled() // a page is there: it stops asking
    expect(rs.target).toBe('B1')
  })

  it('a page declared leaves no hint and no polling', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const { w } = await make()
    await go(w).trigger('click')
    await flushPromises()
    expect(w.find('[data-waiting]').exists()).toBe(false)
    const listed = vi.mocked(api.targets)
    listed.mockClear()
    await vi.advanceTimersByTimeAsync(5000)
    expect(listed).not.toHaveBeenCalled()
  })

  it('the box closing ends the polling', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const { w } = await make({ tab: BLANK })
    await go(w).trigger('click')
    await flushPromises()
    w.unmount()
    const listed = vi.mocked(api.targets)
    listed.mockClear()
    await vi.advanceTimersByTimeAsync(5000)
    expect(listed).not.toHaveBeenCalled()
  })

  it('the hint reads in zh-TW as the owner approved it', async () => {
    i18n.global.locale.value = 'zh-TW'
    const { w } = await make({ tab: BLANK })
    expect(go(w).text()).toBe('啟動 Chrome')
    await go(w).trigger('click')
    await flushPromises()
    expect(w.find('[data-waiting]').text()).toBe('在 Chrome 開好網頁，這裡會自己更新')
    expect(w.find('[data-port-line] .v').text()).toBe('59997 · 已記住')
  })
})

describe('the layout is one grid', () => {
  it('the not-found rows, the tab rows and the port row share one row shape: label 40 px, value, 28 px action', async () => {
    const { w } = await make()
    expect(w.findAll('.rsp-row').length).toBe(3)
    await go(w).trigger('click')
    await flushPromises()
    expect(w.findAll('.rsp-row[data-port-line]')).toHaveLength(1)
    expect(w.find('[data-port-line]').findAll(':scope > *').map((e) => e.element.tagName)).toEqual(['SPAN', 'SPAN', 'BUTTON'])
  })

  it('the notes (live, which version, mismatch) and the segment stay', async () => {
    const { w, rs } = await make()
    rs.mode = 'live'
    await flushPromises()
    expect(w.find('.rsp-seg').exists()).toBe(true)
    expect(w.find('.rsp-note.bad').text()).toContain('Sends every click')
    expect(w.findAll('.rsp-note').length).toBeGreaterThanOrEqual(2)
  })
})
