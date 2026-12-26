import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import { api, ApiError } from '../api/client'
import type { Target, UiRun } from '../api/contract'
import { i18n } from '../i18n'
import { useConnection } from '../stores/connection'
import { useRun } from '../stores/run'
import { useRunStart } from '../stores/runStart'
import { useToasts } from '../stores/toasts'
import RunStartPopover from './RunStartPopover.vue'

const TABS: Target[] = [
  { id: 'T1', title: 'Example', url: 'https://app.example.test/' },
  { id: 'T2', title: 'Other', url: 'https://other.example.test/x' },
]

const mounted: { unmount(): void }[] = []
/** a daemon that uses `port` and has a debug Chrome on `live` only */
async function make(opts: { port?: number; live?: number[]; remembered?: boolean } = {}) {
  const live = opts.live ?? [9333]
  const state = { port: opts.port ?? 59997, remembered: opts.remembered ?? false }
  const pinia = createPinia()
  setActivePinia(pinia)
  useRun().doc = structuredClone(toy) as unknown as UiRun
  useConnection().state = 'online'
  vi.spyOn(api, 'targets').mockImplementation(async () => {
    if (!live.includes(state.port)) throw new ApiError(503, `no Chrome on debug port ${state.port}`)
    return TABS
  })
  vi.spyOn(api, 'chromePort').mockImplementation(async () => ({ ...state }))
  const set = vi.spyOn(api, 'setChromePort').mockImplementation(async (p) => {
    if (!live.includes(p)) throw new ApiError(503, `no Chrome on debug port ${p}`)
    state.port = p
    state.remembered = true
    return { ...state, targets: TABS }
  })
  const rs = useRunStart()
  rs.open()
  rs.openedAt = 0
  const w = mount(RunStartPopover, { attachTo: document.body, global: { plugins: [pinia, i18n, PrimeVue] } })
  mounted.push(w)
  await flushPromises()
  return { w, rs, set, toasts: useToasts() }
}
type W = Awaited<ReturnType<typeof make>>['w']
const field = (w: W) => w.find<HTMLInputElement>('[data-port-input]')
/** what the box's one error place says now ('' while it is folded away) */
const msg = (w: W) => ({
  text: () => (w.find('.rsp-errw').classes().includes('on') ? w.find('.rsp-err').text() : ''),
  classes: () => (w.find('.rsp-errw').classes().includes('on') ? ['bad'] : []),
})
const line = (w: W) => w.find('[data-port-line]').find('.v').text()
const type = async (w: W, v: string) => {
  await field(w).setValue(v)
}
const press = async (w: W, key: string, init: KeyboardEventInit = {}) => {
  const ev = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
  field(w).element.dispatchEvent(ev)
  await flushPromises()
  return ev
}

beforeEach(() => {
  i18n.global.locale.value = 'en'
  localStorage.clear()
})
afterEach(() => {
  for (const w of mounted.splice(0)) w.unmount()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('the port field where no tab is found', () => {
  it('is a row under the not-found line, with the port in use, a ⟳ and no host', async () => {
    const { w } = await make()
    const row = w.find('[data-port]')
    expect(row.classes()).toContain('rsp-row')
    expect(row.find('[data-port-input]').exists()).toBe(true)
    expect(field(w).element.value).toBe('59997')
    expect(field(w).attributes('inputmode')).toBe('numeric')
    expect(row.find('[data-a="port-find"]').exists()).toBe(true)
    expect(row.findAll('input')).toHaveLength(1)
    expect(w.text().toLowerCase()).not.toContain('host')
    expect(w.find('[data-empty]').text()).toBe('No debug Chrome on port 59997')
    expect(w.find('[data-empty]').find('input').exists()).toBe(false)
  })

  it('is labelled, and the box\'s error is what describes it once there is one; nothing is invalid yet', async () => {
    const { w } = await make()
    const f = field(w)
    expect(w.find(`label[for="${f.attributes('id')}"]`).text()).toBe('Port')
    expect(f.attributes('aria-invalid')).toBeUndefined()
    expect(f.attributes('aria-describedby')).toBeUndefined()
    await type(w, '80')
    await press(w, 'Enter')
    expect(f.attributes('aria-describedby')).toBe(w.find('.rsp-err').attributes('id'))
    expect(w.find('.rsp-err').attributes('role')).toBe('alert')
  })

  it('is absent while tabs are found: a line says which port, and that it is remembered', async () => {
    const { w } = await make({ port: 9333, remembered: true })
    expect(w.find('[data-port-input]').exists()).toBe(false)
    const row = w.find('[data-port-line]')
    expect(row.classes()).toContain('rsp-row') // the shape of every row: label, value, a 28 px action
    expect([row.find('.l').text(), row.find('.v').text(), row.find('[data-a="port-edit"]').text()]).toEqual(['Port', '9333 · remembered', 'change'])
  })

  it('says only the port when the workspace does not remember it', async () => {
    const { w } = await make({ port: 9333, remembered: false })
    expect(line(w)).toBe('9333')
  })

  it('has no line before the daemon has said its port', async () => {
    const { w, rs } = await make({ port: 9333 })
    rs.port = null
    await flushPromises()
    expect(w.find('[data-port-line]').exists()).toBe(false)
  })

  it('Enter looks on the port typed', async () => {
    const { w, rs, set, toasts } = await make()
    await type(w, '9333')
    await press(w, 'Enter')
    expect(set).toHaveBeenCalledWith(9333)
    expect(w.findAll('[data-tab]')).toHaveLength(2)
    expect(w.find('[data-port-input]').exists()).toBe(false)
    expect(line(w)).toBe('9333 · remembered')
    expect(rs.port).toBe(9333)
    expect(toasts.latest?.text).toBe('Now using port 9333. It is remembered for next time')
  })

  it('the field ⟳ and the header ⟳ both look on the port typed, not the one in use', async () => {
    const a = await make()
    await type(a.w, '9333')
    await a.w.find('[data-a="port-find"]').trigger('click')
    await flushPromises()
    expect(a.set).toHaveBeenCalledWith(9333)
    a.w.unmount()
    document.body.innerHTML = ''
    vi.restoreAllMocks()

    const b = await make()
    await type(b.w, '9333')
    await b.w.find('[data-a="refresh"]').trigger('click')
    await flushPromises()
    expect(b.set).toHaveBeenCalledWith(9333)
    expect(b.w.findAll('[data-tab]')).toHaveLength(2)
  })

  it('while it looks the field cannot be edited, only its ⟳ spins, and it is marked busy', async () => {
    const { w, rs } = await make()
    let release!: () => void
    const held = new Promise<void>((r) => (release = r))
    vi.spyOn(api, 'setChromePort').mockImplementation(async () => {
      await held
      throw new ApiError(503, 'x')
    })
    await type(w, '12345')
    void press(w, 'Enter')
    await flushPromises()
    expect(rs.finding).toBe(true)
    expect(field(w).attributes('disabled')).toBeDefined()
    expect(w.find('[data-a="port-find"]').classes()).toContain('p-button-loading')
    // one spinner says it: the one on the field's own ⟳
    expect(w.find('[data-a="refresh"]').classes()).not.toContain('p-button-loading')
    expect(w.find('.p-progressspinner').exists()).toBe(false)
    expect(field(w).attributes('aria-busy')).toBe('true')
    release()
    await flushPromises()
    expect(field(w).attributes('disabled')).toBeUndefined()
    expect(w.find('[data-a="port-find"]').classes()).not.toContain('p-button-loading')
  })

  it('a port with no debug Chrome changes the not-found line only: no second sentence, the field keeps what was typed and the focus', async () => {
    const { w, rs, toasts } = await make()
    await type(w, '12345')
    await press(w, 'Enter')
    expect(w.find('[data-empty]').text()).toBe('No debug Chrome on port 12345')
    expect(msg(w).text()).toBe('')
    expect(field(w).element.value).toBe('12345')
    expect(document.activeElement).toBe(field(w).element)
    expect(rs.port).toBe(59997)
    expect(toasts.latest).toBeNull()
    expect(document.querySelector('[role="dialog"] [role="dialog"], [role="alertdialog"]')).toBeNull()
  })

  it.each(['80', 'abc', '65536', '12.5', ''])('%j is refused in the box\'s error place without asking the daemon, and the keyboard is on the field', async (v) => {
    const { w, set } = await make()
    await type(w, v)
    await press(w, 'Enter')
    expect(set).not.toHaveBeenCalled()
    expect(msg(w).text()).toBe('Enter a port from 1024 to 65535')
    expect(field(w).attributes('aria-invalid')).toBe('true')
    expect(document.activeElement).toBe(field(w).element)
    expect(w.findAll('.rsp-err')).toHaveLength(1) // one place, not one under the field too
  })

  it('typing clears the red', async () => {
    const { w } = await make()
    await type(w, '80')
    await press(w, 'Enter')
    expect(field(w).attributes('aria-invalid')).toBe('true')
    await type(w, '800')
    expect(field(w).attributes('aria-invalid')).toBeUndefined()
    expect(msg(w).text()).toBe('')
    expect(w.find('.rsp-errw').classes()).not.toContain('on')
  })

  it('Esc puts the port in use back, clears the red, and does not close the box', async () => {
    const { w, rs } = await make()
    await type(w, '80')
    await press(w, 'Enter')
    const ev = await press(w, 'Escape')
    expect(ev.defaultPrevented).toBe(true)
    expect(field(w).element.value).toBe('59997')
    expect(field(w).attributes('aria-invalid')).toBeUndefined()
    expect(msg(w).text()).toBe('')
    expect(rs.isOpen).toBe(true)
  })

  it('Esc on a typed but unsent port also puts it back, and the box stays', async () => {
    const { w, rs } = await make()
    await type(w, '4000')
    const outer = vi.fn()
    document.body.addEventListener('keydown', outer)
    await press(w, 'Escape')
    document.body.removeEventListener('keydown', outer)
    expect(field(w).element.value).toBe('59997')
    expect(rs.isOpen).toBe(true)
    expect(outer).not.toHaveBeenCalled() // the key stops at the field
  })

  it('Esc on a field that holds the port in use already closes the box', async () => {
    const { w, rs } = await make()
    await press(w, 'Escape')
    expect(rs.isOpen).toBe(false)
  })

  it('Ctrl+Enter in the field is the box\'s start key, not a search', async () => {
    const { w, set } = await make()
    await type(w, '9333')
    await press(w, 'Enter', { ctrlKey: true })
    expect(set).not.toHaveBeenCalled()
  })
})

describe('改: the field beside the tabs', () => {
  it('opens focused and selected, keeps the tabs, and takes no start away', async () => {
    const { w, rs } = await make({ port: 9333, remembered: true })
    rs.pickMode('observe')
    await w.find('[data-a="port-edit"]').trigger('click')
    await flushPromises()
    const f = field(w)
    expect(w.findAll('[data-tab]')).toHaveLength(2)
    expect(w.find('[data-port-line]').exists()).toBe(false)
    expect(f.element.value).toBe('9333')
    expect(document.activeElement).toBe(f.element)
    expect([f.element.selectionStart, f.element.selectionEnd]).toEqual([0, 4])
    expect(w.find('[data-a="go"]').attributes('disabled')).toBeUndefined()
  })

  it('a port with no Chrome is said in the error place and the tabs of the port in use stay', async () => {
    const { w } = await make({ port: 9333, remembered: true })
    await w.find('[data-a="port-edit"]').trigger('click')
    await type(w, '12345')
    await press(w, 'Enter')
    expect(msg(w).text()).toBe('No debug Chrome on port 12345')
    expect(document.activeElement).toBe(field(w).element)
    expect(w.findAll('[data-tab]')).toHaveLength(2)
    expect(w.find('[data-empty]').exists()).toBe(false)
  })

  it('Esc restores, then Esc leaves the field and the line returns with the keyboard in the box', async () => {
    const { w, rs } = await make({ port: 9333, remembered: true })
    await w.find('[data-a="port-edit"]').trigger('click')
    await type(w, '12345')
    await press(w, 'Escape')
    expect(field(w).element.value).toBe('9333')
    expect(rs.isOpen).toBe(true)
    await press(w, 'Escape')
    expect(w.find('[data-port-input]').exists()).toBe(false)
    expect(line(w)).toBe('9333 · remembered')
    expect(rs.isOpen).toBe(true)
    expect(document.activeElement?.closest('.rsp')).not.toBeNull()
  })

  it('a found port closes the field, shows the line, and toasts', async () => {
    const { w, toasts } = await make({ port: 9333, live: [9333, 9444], remembered: true })
    await w.find('[data-a="port-edit"]').trigger('click')
    await type(w, '9444')
    await press(w, 'Enter')
    expect(w.find('[data-port-input]').exists()).toBe(false)
    expect(line(w)).toBe('9444 · remembered')
    expect(toasts.latest?.text).toBe('Now using port 9444. It is remembered for next time')
  })

  it('the header ⟳ with the field closed lists the port in use again', async () => {
    const { w, set } = await make({ port: 9333, remembered: true })
    const targets = vi.mocked(api.targets)
    targets.mockClear()
    await w.find('[data-a="refresh"]').trigger('click')
    await flushPromises()
    expect(targets).toHaveBeenCalledTimes(1)
    expect(set).not.toHaveBeenCalled()
  })
})
