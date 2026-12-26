import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import { api, ApiError } from '../api/client'
import type { LaunchPlan, UiRun } from '../api/contract'
import { i18n } from '../i18n'
import { useConnection } from '../stores/connection'
import { useRun } from '../stores/run'
import { useRunStart } from '../stores/runStart'
import RunStartPopover from './RunStartPopover.vue'

const DEFAULT = { url: 'https://example.test/game', window: [540, 830] as [number, number] }
const mounted: { unmount(): void }[] = []

/** the box where no debug Chrome is found, on a daemon that keeps what is saved */
async function make() {
  const pinia = createPinia()
  setActivePinia(pinia)
  useRun().doc = structuredClone(toy) as unknown as UiRun
  useConnection().state = 'online'
  let plan: LaunchPlan = { kind: 'chrome', ...DEFAULT, default: DEFAULT }
  vi.spyOn(api, 'targets').mockRejectedValue(new ApiError(503, 'none'))
  vi.spyOn(api, 'chromePort').mockResolvedValue({ port: 59997, remembered: false })
  vi.spyOn(api, 'launchPlan').mockImplementation(async () => plan)
  const save = vi.spyOn(api, 'setLaunchPlan').mockImplementation(async (_id, body) => {
    plan = { ...plan, ...('url' in body ? { url: body.url ?? DEFAULT.url } : {}), ...('window' in body ? { window: body.window ?? DEFAULT.window } : {}) }
    return plan
  })
  const launch = vi.spyOn(api, 'launch').mockRejectedValue(new ApiError(503, 'x', 'no_chrome'))
  const rs = useRunStart()
  rs.open()
  rs.openedAt = 0
  const w = mount(RunStartPopover, { attachTo: document.body, global: { plugins: [pinia, i18n, PrimeVue] } })
  mounted.push(w)
  await flushPromises()
  const field = (part: 'page' | 'window') => w.find<HTMLInputElement>(`[data-plan="${part}"] input`)
  const reset = (part: 'page' | 'window') => w.find<HTMLButtonElement>(`[data-plan="${part}"] [data-a="plan-reset"]`)
  const type = async (part: 'page' | 'window', text: string) => {
    const f = field(part)
    f.element.focus()
    await f.setValue(text)
    return f
  }
  const said = () => (w.find('.rsp-errw').classes().includes('on') ? w.find('.rsp-err').text() : '')
  return { w, rs, save, launch, field, reset, type, said }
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

const enter = async (f: { trigger(e: string, o?: object): Promise<void> }, o: object = {}) => {
  await f.trigger('keydown', { key: 'Enter', ...o })
  await flushPromises()
}

describe('the page and the window size a launch opens, as fields like the port', () => {
  it('shows what a launch opens, whole; Enter saves what is typed and keeps the keyboard', async () => {
    const { field, type, save } = await make()
    expect(field('page').element.value).toBe('https://example.test/game')
    expect(field('window').element.value).toBe('540 × 830')
    const f = await type('page', ' https://cdn2.example.test/game ')
    await enter(f)
    expect(save).toHaveBeenCalledTimes(1)
    expect(save).toHaveBeenCalledWith('toy', { url: 'https://cdn2.example.test/game' })
    expect(f.element.value).toBe('https://cdn2.example.test/game')
    expect(document.activeElement).toBe(f.element)
  })

  it('an address typed without https:// gets it', async () => {
    const { type, save } = await make()
    const f = await type('page', 'cdn2.example.test:8443/game')
    await enter(f)
    expect(save).toHaveBeenCalledWith('toy', { url: 'https://cdn2.example.test:8443/game' })
    expect(f.element.value).toBe('https://cdn2.example.test:8443/game')
  })

  it.each(['600 × 900', '600x900', '600*900', '600 900', '600, 900'])('the size reads %j', async (text) => {
    const { type, save } = await make()
    const f = await type('window', text)
    await enter(f)
    expect(save).toHaveBeenCalledWith('toy', { window: [600, 900] })
    expect(f.element.value).toBe('600 × 900')
  })

  it('leaving the field saves it too', async () => {
    const { type, save } = await make()
    const f = await type('window', '600 × 900')
    f.element.blur()
    await flushPromises()
    expect(save).toHaveBeenCalledWith('toy', { window: [600, 900] })
  })

  it('the button at the right goes back to the default; with nothing changed there is nothing to press', async () => {
    const { field, reset, type, save } = await make()
    expect(reset('window').element.disabled).toBe(true)
    await enter(await type('window', '600 × 900'))
    expect(reset('window').element.disabled).toBe(false)
    expect(reset('page').element.disabled).toBe(true)
    await reset('window').trigger('click')
    await flushPromises()
    expect(save).toHaveBeenLastCalledWith('toy', { window: null })
    expect(field('window').element.value).toBe('540 × 830')
    expect(reset('window').element.disabled).toBe(true)
    expect(document.activeElement).toBe(field('window').element) // the pressed button can no longer hold it
  })

  it('the button also clears what is typed, right or wrong, without saving it on the way', async () => {
    const { field, reset, type, save, said } = await make()
    const f = await type('window', '600')
    await enter(f)
    expect(said()).not.toBe('')
    await f.trigger('blur', { relatedTarget: reset('window').element })
    await reset('window').trigger('click')
    await flushPromises()
    expect(field('window').element.value).toBe('540 × 830')
    expect(said()).toBe('')
    expect(save).not.toHaveBeenCalled() // it was the default all along
  })

  it('an emptied field goes back to the default, which it shows while empty', async () => {
    const { type, save } = await make()
    await enter(await type('window', '600 × 900'))
    const f = await type('window', '')
    expect(f.attributes('placeholder')).toBe('540 × 830')
    await enter(f)
    expect(save).toHaveBeenLastCalledWith('toy', { window: null })
    expect(f.element.value).toBe('540 × 830')
  })

  it.each([
    ['page', 'ftp://example.test', 'Enter a web address, such as https://example.com'],
    ['page', 'not a page', 'Enter a web address, such as https://example.com'],
    ['window', '600', 'Enter width × height, such as 540 × 830'],
    ['window', '0 × 900', 'Enter width × height, such as 540 × 830'],
    ['window', '600 × 99999', 'Enter width × height, such as 540 × 830'],
  ] as const)('%s %j is said in the one error place, sent nowhere, and the field keeps the keyboard', async (part, text, words) => {
    const { w, type, save, said } = await make()
    const f = await type(part, text)
    await enter(f)
    expect(save).not.toHaveBeenCalled()
    expect(said()).toBe(words)
    expect(f.attributes('aria-invalid')).toBe('true')
    expect(w.find('[data-port-input]').attributes('aria-invalid')).toBeUndefined() // the port is not what is wrong
    expect(document.activeElement).toBe(f.element)
    await f.setValue('6')
    expect(said()).toBe('')
  })

  it('Esc puts the value back first; on a field that holds it already it closes the box', async () => {
    const { rs, type, save } = await make()
    const f = await type('page', 'https://other.test')
    await f.trigger('keydown', { key: 'Escape' })
    expect(f.element.value).toBe('https://example.test/game')
    expect(rs.isOpen).toBe(true)
    await f.trigger('keydown', { key: 'Escape' })
    await flushPromises()
    expect(rs.isOpen).toBe(false)
    expect(save).not.toHaveBeenCalled()
  })

  it('a field left as it was sends nothing', async () => {
    const { field, save } = await make()
    field('page').element.focus()
    await enter(field('page'))
    field('page').element.blur()
    await flushPromises()
    expect(save).not.toHaveBeenCalled()
  })

  it('Open Chrome saves what is typed first, and does not open on a value that is wrong', async () => {
    const { w, type, save, launch, said } = await make()
    const f = await type('window', '600')
    await w.find('[data-a="go"]').trigger('click')
    await flushPromises()
    expect(launch).not.toHaveBeenCalled()
    expect(said()).toContain('width × height')
    await f.setValue('600 × 900')
    await enter(f, { ctrlKey: true })
    expect(save).toHaveBeenCalledWith('toy', { window: [600, 900] })
    expect(launch).toHaveBeenCalledTimes(1)
    expect(save.mock.invocationCallOrder[0]).toBeLessThan(launch.mock.invocationCallOrder[0])
  })

  it('pressing Open Chrome with the mouse leaves the field and launches: saved once, then opened', async () => {
    const { w, type, save, launch } = await make()
    const f = await type('window', '600 × 900')
    f.element.blur() // the press takes the keyboard off the field before the click
    await w.find('[data-a="go"]').trigger('click')
    await flushPromises()
    expect(save).toHaveBeenCalledTimes(1)
    expect(launch).toHaveBeenCalledTimes(1)
  })

  it('both changed at once are both saved', async () => {
    const { w, rs, type, launch } = await make()
    await type('page', 'https://cdn2.example.test/game')
    await type('window', '600 × 900') // leaves the page field, which saves it
    await w.find('[data-a="go"]').trigger('click')
    await flushPromises()
    expect(rs.plan).toMatchObject({ url: 'https://cdn2.example.test/game', window: [600, 900] })
    expect(launch).toHaveBeenCalledTimes(1)
  })

  it('a save the daemon refuses or never answers is said, and what was typed stays', async () => {
    const { type, save, said } = await make()
    const f = await type('page', 'https://other.test')
    save.mockRejectedValueOnce(new ApiError(500, 'workspace.json is not a JSON object'))
    await enter(f)
    expect(said()).toContain('workspace.json is not a JSON object')
    save.mockRejectedValueOnce(new TypeError('network'))
    await enter(f)
    expect(said()).toBe('The engine did not answer: nothing changed')
    expect(f.element.value).toBe('https://other.test')
  })

  it('where the daemon cannot say what a launch opens there is nothing to change, and a launch still works', async () => {
    const { w, rs, field, launch } = await make()
    rs.plan = null
    await flushPromises()
    expect(field('page').element.disabled).toBe(true)
    await w.find('[data-a="go"]').trigger('click')
    await flushPromises()
    expect(launch).toHaveBeenCalledTimes(1)
  })
})
