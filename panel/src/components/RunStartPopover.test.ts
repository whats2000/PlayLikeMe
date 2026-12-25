import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import { api } from '../api/client'
import type { Target, UiRun } from '../api/contract'
import { i18n } from '../i18n'
import { useConnection } from '../stores/connection'
import { useRun } from '../stores/run'
import { useRunStart } from '../stores/runStart'
import RunStartPopover from './RunStartPopover.vue'

const TABS: Target[] = [
  { id: 'T1', title: 'Example', url: 'https://app.example.test/' },
  { id: 'T2', title: 'Other', url: 'https://other.example.test/x' },
]

const mounted: { unmount(): void }[] = []
async function make(tabs: Target[] | null = TABS) {
  const pinia = createPinia()
  setActivePinia(pinia)
  useRun().doc = structuredClone(toy) as unknown as UiRun
  useConnection().state = 'online'
  if (tabs) vi.spyOn(api, 'targets').mockResolvedValue(tabs)
  else vi.spyOn(api, 'targets').mockRejectedValue(new Error('no debug Chrome'))
  const rs = useRunStart()
  rs.open()
  // the key that opened the popover is long gone
  rs.openedAt = 0
  const start = vi.spyOn(rs, 'start').mockResolvedValue()
  const w = mount(RunStartPopover, { attachTo: document.body, global: { plugins: [pinia, i18n, PrimeVue] } })
  mounted.push(w)
  await flushPromises()
  return { w, rs, start }
}
const go = (w: Awaited<ReturnType<typeof make>>['w']) => w.find('[data-a="go"]')
const modeBtn = (w: Awaited<ReturnType<typeof make>>['w'], m: string) => w.find(`[data-mode="${m}"]`)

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

describe('RunStartPopover', () => {
  it('lists the tabs with their title and host; the preselected one is checked', async () => {
    const { w } = await make()
    const rows = w.findAll('[data-tab]')
    expect(rows.map((r) => r.text())).toEqual(['Exampleapp.example.test', 'Otherother.example.test'])
    expect(rows[0].attributes('aria-checked')).toBe('true')
    expect(rows[1].attributes('aria-checked')).toBe('false')
  })

  it('with no debug tab it says so in one plain line and offers to open Chrome, with no how-to', async () => {
    const { w, rs } = await make(null)
    rs.port = 59997
    await flushPromises()
    expect(w.find('[data-empty]').text()).toBe('No debug Chrome on port 59997')
    expect(w.text()).not.toMatch(/remote-debugging|playlikeme chrome|debug mode/i)
    expect(go(w).text()).toBe('Open Chrome')
    expect(go(w).attributes('data-kind')).toBe('launch')
    rs.mode = 'observe'
    await flushPromises()
    expect(go(w).attributes('disabled')).toBeUndefined() // it opens Chrome: no tab or mode is needed
  })

  it('the header ⟳ is hidden where no tab is found: only the one beside Port stays', async () => {
    const none = await make(null)
    expect(none.w.find('[data-a="refresh"]').classes()).toContain('rsp-off')
    expect(none.w.find('[data-a="port-find"]').exists()).toBe(true)
    none.w.unmount()
    const some = await make()
    expect(some.w.find('[data-a="refresh"]').classes()).not.toContain('rsp-off')
  })

  it('the rows say what a launch opens (page, size) and the port, one shape each', async () => {
    const { w, rs } = await make(null)
    rs.plan = { kind: 'chrome', url: 'https://example.test/game', window: [540, 830], default: { url: null, window: [640, 360] } }
    await flushPromises()
    const rows = w.findAll('.rsp-row')
    expect(rows.map((r) => r.find('.l').text())).toEqual(['Page', 'Size', 'Port'])
    expect(rows.slice(0, 2).map((r) => r.find('input').element.value)).toEqual(['https://example.test/game', '540 × 830'])
    for (const r of rows) {
      expect(r.findAll('input.rsp-pf')).toHaveLength(1)
      expect(r.findAll('button.rsp-pgo')).toHaveLength(1)
    }
  })

  it('a scenario that declares no page opens a blank tab, and the rows do not guess before they know', async () => {
    const { w, rs } = await make(null)
    expect(w.find('[data-plan="page"] input').attributes('placeholder')).toBe('—')
    expect(w.find('[data-plan="window"] input').attributes('placeholder')).toBe('—')
    rs.plan = { kind: 'chrome', url: null, window: [640, 360], default: { url: null, window: [640, 360] } }
    await flushPromises()
    expect(w.find('[data-plan="page"] input').attributes('placeholder')).toBe('Blank tab')
  })

  it('while the tabs are being listed it says so, not that there are none', async () => {
    const { w, rs } = await make(null)
    rs.listing = 'loading'
    await flushPromises()
    expect(w.find('[data-empty]').exists()).toBe(false)
    expect(w.find('[data-listing]').exists()).toBe(true)
  })

  it('first use has observe selected and start enabled', async () => {
    const { w } = await make()
    expect(w.findAll('[data-mode]').map((b) => b.attributes('aria-checked'))).toEqual(['true', 'false', 'false'])
    expect(go(w).attributes('disabled')).toBeUndefined()
    expect(w.findAll('.rsp-note').map((n) => n.text()).join(' ')).not.toMatch(/mode/i)
  })

  it('a sliding thumb sits under the chosen mode and follows it', async () => {
    const { w } = await make()
    const thumb = () => w.find('[data-thumb]')
    expect(thumb().attributes('data-index')).toBe('0')
    await modeBtn(w, 'live').trigger('click')
    expect(thumb().attributes('data-index')).toBe('2')
    expect(thumb().classes()).toContain('danger')
  })

  it('enter on a mode does not start', async () => {
    const { w, rs, start } = await make()
    rs.mode = 'observe'
    await flushPromises()
    await modeBtn(w, 'observe').trigger('keydown', { key: 'Enter' })
    await w.find('[data-tab]').trigger('keydown', { key: 'Enter' })
    expect(start).not.toHaveBeenCalled()
  })

  it('a click on start, Enter on start or Ctrl+Enter anywhere starts', async () => {
    const { w, rs, start } = await make()
    rs.mode = 'observe'
    await flushPromises()
    await go(w).trigger('click')
    expect(start).toHaveBeenCalledTimes(1)
    await go(w).trigger('keydown', { key: 'Enter' })
    expect(start).toHaveBeenCalledTimes(2)
    await w.find('[data-tab]').trigger('keydown', { key: 'Enter', ctrlKey: true })
    expect(start).toHaveBeenCalledTimes(3)
  })

  it('a key repeat or the key that opened the popover never starts', async () => {
    const { w, rs, start } = await make()
    rs.mode = 'observe'
    await flushPromises()
    await go(w).trigger('keydown', { key: 'Enter', repeat: true })
    await w.find('[data-tab]').trigger('keydown', { key: 'Enter', ctrlKey: true, repeat: true })
    rs.openedAt = Date.now()
    await go(w).trigger('keydown', { key: 'Enter' })
    await w.find('[data-tab]').trigger('keydown', { key: 'Enter', ctrlKey: true })
    expect(start).not.toHaveBeenCalled()
  })

  it('← → move between the modes, stop at the ends and never wrap onto live', async () => {
    const { w, rs } = await make()
    await modeBtn(w, 'observe').trigger('keydown', { key: 'ArrowLeft' })
    expect(rs.mode).toBe('observe')
    await modeBtn(w, 'observe').trigger('keydown', { key: 'ArrowRight' })
    expect(rs.mode).toBe('safe')
    await modeBtn(w, 'safe').trigger('keydown', { key: 'ArrowRight' })
    expect(rs.mode).toBe('live')
    await modeBtn(w, 'live').trigger('keydown', { key: 'ArrowRight' })
    expect(rs.mode).toBe('live')
  })

  it('↑ ↓ move between the tabs', async () => {
    const { w, rs } = await make()
    await w.findAll('[data-tab]')[0].trigger('keydown', { key: 'ArrowDown' })
    expect(rs.target).toBe('T2')
    await w.findAll('[data-tab]')[1].trigger('keydown', { key: 'ArrowUp' })
    expect(rs.target).toBe('T1')
  })

  it('each mode says in its tooltip whether input is sent', async () => {
    const { w } = await make()
    const labels = w.findAll('[data-mode]').map((b) => b.attributes('aria-description'))
    expect(labels[0]).toMatch(/no input/i)
    expect(labels[1]).toMatch(/irreversible/i)
    expect(labels[2]).toMatch(/every/i)
  })

  it('an open popover says why start is off while the daemon is disconnected', async () => {
    const { w, rs } = await make()
    rs.mode = 'observe'
    useConnection().state = 'offline'
    await flushPromises()
    expect(go(w).attributes('disabled')).toBeDefined()
    expect(w.find('[data-offline]').text()).toMatch(/Disconnected/)
    useConnection().state = 'online'
    await flushPromises()
    expect(w.find('[data-offline]').exists()).toBe(false)
  })

  it('an error is shown in the popover with focus on it', async () => {
    const { w, rs } = await make()
    rs.phase = 'error'
    rs.error = { key: 'start.err.elsewhere', args: { s: 'toy' } }
    await flushPromises()
    const err = w.find('[role="alert"]')
    expect(err.exists()).toBe(true)
    expect(document.activeElement).toBe(err.element)
  })

  it('while starting the keys lock and start reads 開始中…', async () => {
    i18n.global.locale.value = 'zh-TW'
    const { w, rs } = await make()
    rs.mode = 'observe'
    rs.phase = 'starting'
    await flushPromises()
    expect(go(w).text()).toBe('開始中…')
    expect(go(w).attributes('disabled')).toBeDefined()
    for (const b of w.findAll('[data-mode], [data-tab]')) expect(b.attributes('disabled')).toBeDefined()
  })
})
