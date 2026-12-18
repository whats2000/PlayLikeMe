import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import PrimeVue from 'primevue/config'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import { api } from '../api/client'
import type { Incident, UiRun } from '../api/contract'
import { handleEscape } from '../domain/escStack'
import { i18n } from '../i18n'
import { useInspector } from '../stores/inspector'
import { useLayout } from '../stores/layout'
import { useReview } from '../stores/review'
import { useRun } from '../stores/run'
import { useSelection } from '../stores/selection'
import IncidentFlyout from './IncidentFlyout.vue'

// the toy run: steps 0..5 menu, list, result, menu, unknown, unknown; step 6 pauses on an unknown
// screen (the incident, seq 6) and step 7 is the stop marker with the same seq
const INC = 'toy-000006-unknown_state'
const BUNDLE = {
  id: INC, kind: 'unknown_state', reason: 'The game showed a screen this scenario does not know.', state: 'menu', expected: 'menu',
  frames: [], frames_after: [], evidence: [], version: 1, scenario_version: '21616915668c', nodes: {}, feedback: [], mode: 'observe',
  trace: [
    { t_ms: 100, seq: 0, state: 'menu', kind: 'would_fire', detail: { event: 'start' } },
    { t_ms: 500, seq: 4, state: null, kind: 'unknown', detail: { why: 'pause.unknown_state' } },
  ],
} as unknown as Incident

const mounted: { unmount(): void }[] = []
async function make(opts: { index?: number; areaW?: number; basis?: number; dock?: 'left' | 'right' | 'bottom'; open?: boolean; bundle?: Incident | Error } = {}) {
  const pinia = createPinia()
  setActivePinia(pinia)
  const run = useRun()
  run.doc = structuredClone(toy) as unknown as UiRun
  run.index = opts.index ?? 6
  const layout = useLayout()
  layout.inspectorOpen = true
  layout.preferredDock = opts.dock ?? 'right'
  layout.width = 1400
  const b = opts.bundle ?? BUNDLE
  const ask = vi.spyOn(api, 'incident').mockImplementation(() => (b instanceof Error ? Promise.reject(b) : Promise.resolve(b)))
  const w = mount(IncidentFlyout, {
    props: { basis: opts.basis ?? 380, areaW: opts.areaW ?? 1000 },
    attachTo: document.body,
    global: { plugins: [pinia, i18n, PrimeVue] },
  })
  mounted.push(w)
  const ins = useInspector()
  if (opts.open) ins.flyOpen = true
  await flushPromises()
  return { w, run, ins, layout, sel: useSelection(), review: useReview(), ask }
}
const rows = (w: Awaited<ReturnType<typeof make>>['w']) => w.findAll('button.kf')

beforeEach(() => {
  i18n.global.locale.value = 'en'
})
afterEach(() => {
  mounted.splice(0).forEach((w) => w.unmount())
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('IncidentFlyout', () => {
  it('stays mounted and shut: nothing to reach, nothing asked, no thumbnail loaded', async () => {
    const { w, ins, ask } = await make()
    const el = w.find('#incident-flyout')
    expect(el.exists()).toBe(true)
    expect(el.classes()).not.toContain('on')
    expect(el.attributes('inert')).toBeDefined()
    expect(ins.peek).toBeNull()
    expect(ask).not.toHaveBeenCalled()
    expect(w.findAll('.kf-img img')).toHaveLength(0)
  })

  it('opens on the incident: a header of its step and kind, the three screens with its own picked, its fields and the decisions before it', async () => {
    const { w, ins } = await make({ open: true })
    const el = w.find('#incident-flyout')
    expect(el.classes()).toContain('on')
    expect(el.attributes('inert')).toBeUndefined()
    expect(w.find('.fly-t').text()).toBe('Incident #6')
    expect(w.find('.fly-s').text()).toBe('· cannot tell the screen')
    // the last screen the run knew before it, the incident's own, and (the run ended on the pause) none after
    expect(rows(w).map((r) => r.find('.row-nm').text())).toEqual(['#3 · menu', '#6 · cannot tell the screen'])
    expect(rows(w).map((r) => r.attributes('aria-pressed'))).toEqual(['false', 'true'])
    expect(w.find('p.note').text()).toBe('Nothing recorded after it')
    expect(ins.peek).toEqual({ idx: 6, role: 'incident' })
    // the plain fields in the panel's words
    const kv = w.findAll('.kv > span').map((s) => s.text())
    expect(kv).toEqual(['Kind', 'cannot tell the screen', 'Expected screen', 'menu', 'Status', 'stuck', 'Time', '0.6s since start', 'Scenario version', 'v1'])
    // the decisions: the last six steps before it; the trace says what a run that fires nothing would have fired
    const dec = w.findAll('.row.static').map((r) => [r.find('.row-nm').text(), r.find('.row-v').text()])
    expect(dec).toEqual([
      ['#0 · menu', 'start'],
      ['#1 · list', 'No rule fired'],
      ['#2 · result', 'No rule fired'],
      ['#3 · menu', 'No rule fired'],
      ['#4 · unknown screen', 'No rule fired'],
      ['#5 · unknown screen', 'No rule fired'],
    ])
  })

  it('every word is the panel language\'s', async () => {
    i18n.global.locale.value = 'zh-TW'
    const { w } = await make({ open: true })
    expect(w.find('.fly-t').text()).toBe('事故 #6')
    expect(w.find('.sec').text()).toBe('前後關鍵畫面')
    expect(w.findAll('.kv > span').map((s) => s.text()).slice(0, 4)).toEqual(['種類', '認不出畫面', '預期的畫面', 'menu'])
    expect(w.find('p.note').text()).toBe('之後沒有紀錄')
    expect(w.find('[role="group"]').attributes('aria-label')).toBe('2 張關鍵畫面，上下鍵切換')
  })

  it('a screen after the incident the run did not know is still stuck; one it knew is a ✓ row', async () => {
    const { w, run } = await make({ open: true })
    const d = structuredClone(toy) as unknown as UiRun
    const stuck = { ...d.run!.steps[5], seq: 7, status: 'held' as const }
    d.run!.steps.splice(7, 0, stuck)
    run.doc = d
    await flushPromises()
    const after = rows(w).at(-1)!
    expect(after.find('.row-nm').text()).toBe('#7 · still stuck')
    expect(after.find('svg.kf-bad').exists()).toBe(true)
    expect(rows(w)[0].find('svg.kf-ok').exists()).toBe(true)
    expect(w.find('p.note').exists()).toBe(false)
  })

  it('picking a screen shows its frame in the inspector\'s viewer and moves nothing; ↑ ↓ move between the rows', async () => {
    const { w, ins, run } = await make({ open: true })
    await rows(w)[0].trigger('click')
    expect(ins.peek).toEqual({ idx: 3, role: 'before' })
    expect(rows(w).map((r) => r.attributes('aria-pressed'))).toEqual(['true', 'false'])
    expect(run.index).toBe(6)
    expect(w.find('#incident-flyout').classes()).toContain('on')
    // the arrows move the focus, as the picked row stays picked
    ;(rows(w)[0].element as HTMLElement).focus()
    await w.find('[role="group"]').trigger('keydown', { key: 'ArrowDown' })
    expect(document.activeElement).toBe(rows(w)[1].element)
    await w.find('[role="group"]').trigger('keydown', { key: 'ArrowDown' })
    expect(document.activeElement).toBe(rows(w)[1].element)
    await w.find('[role="group"]').trigger('keydown', { key: 'ArrowUp' })
    expect(document.activeElement).toBe(rows(w)[0].element)
    expect(ins.peek?.role).toBe('before')
  })

  describe('it shuts on', () => {
    it('✕, and the viewer is the step\'s own again', async () => {
      const { w, ins } = await make({ open: true })
      await rows(w)[0].trigger('click')
      expect(ins.peek?.role).toBe('before')
      await w.find('.fly-x').trigger('click')
      expect(ins.flyOpen).toBe(false)
      expect(ins.peek).toBeNull()
      expect(w.find('#incident-flyout').classes()).not.toContain('on')
    })

    it('Esc, ahead of the selection and the inspector, and the focus goes back to the toggle', async () => {
      const { ins, layout, sel } = await make({ open: true })
      const tg = document.createElement('button')
      tg.className = 'inc-tg'
      const host = document.createElement('div')
      host.dataset.region = 'inspector'
      host.append(tg)
      document.body.append(host)
      expect(handleEscape()).toBe(true)
      expect(ins.flyOpen).toBe(false)
      expect(document.activeElement).toBe(tg)
      // the inspector and the selection were not touched by that Esc
      expect(layout.inspectorOpen).toBe(true)
      expect(sel.items).toEqual([])
      // nothing is out: the Esc goes on to the next layer
      expect(handleEscape()).toBe(false)
    })

    it('any move of the timeline', async () => {
      const { ins, run } = await make({ open: true })
      run.select(5)
      await flushPromises()
      expect(ins.flyOpen).toBe(false)
      expect(ins.peek).toBeNull()
    })

    it('a press on the timeline and its keys, though they move nothing', async () => {
      const { ins } = await make({ open: true })
      const tl = document.createElement('div')
      tl.dataset.region = 'timeline'
      const track = document.createElement('div')
      tl.append(track)
      document.body.append(tl)
      // a key elsewhere does nothing; a letter in the timeline does nothing
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
      track.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }))
      expect(ins.flyOpen).toBe(true)
      track.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }))
      expect(ins.flyOpen).toBe(false)
      ins.flyOpen = true
      document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
      expect(ins.flyOpen).toBe(true)
      track.dispatchEvent(new Event('pointerdown', { bubbles: true }))
      expect(ins.flyOpen).toBe(false)
    })

    it('another selection', async () => {
      const { ins, sel } = await make({ open: true })
      sel.set([{ kind: 'state', id: 'menu' }])
      await flushPromises()
      expect(ins.flyOpen).toBe(false)
    })

    it('a closed inspector', async () => {
      const { ins, layout } = await make({ open: true })
      layout.close()
      await flushPromises()
      expect(ins.flyOpen).toBe(false)
    })

    it('a review taking the inspector over', async () => {
      const { ins, review } = await make({ open: true })
      review.draft = { n: 1 } as never
      await flushPromises()
      expect(ins.flyOpen).toBe(false)
    })

    it('the run changing, or the step no longer having the incident', async () => {
      const { ins, run } = await make({ open: true })
      const d = structuredClone(toy) as unknown as UiRun
      d.run!.incidents = []
      run.doc = d
      await flushPromises()
      expect(ins.flyOpen).toBe(false)
    })
  })

  it('stays out when the same run is read again (a reload), or something inside it is pressed', async () => {
    const { w, ins, run } = await make({ open: true })
    run.doc = structuredClone(toy) as unknown as UiRun
    await flushPromises()
    expect(ins.flyOpen).toBe(true)
    await rows(w)[0].trigger('click')
    await w.find('.kv').trigger('pointerdown')
    expect(ins.flyOpen).toBe(true)
  })

  describe('where it goes', () => {
    it('beside the inspector while the canvas keeps room next to it', async () => {
      const { w } = await make({ areaW: 1000, basis: 380 })
      expect(w.find('#incident-flyout').attributes('data-fit')).toBe('beside')
      expect(w.find('#incident-flyout').attributes('data-dock')).toBe('right')
    })

    it('over the inspector where it does not (a narrow window, a maximised inspector), and in the bottom dock', async () => {
      expect((await make({ areaW: 750, basis: 380 })).w.find('#incident-flyout').attributes('data-fit')).toBe('cover')
      expect((await make({ areaW: 1000, basis: 1000 })).w.find('#incident-flyout').attributes('data-fit')).toBe('cover')
      const bottom = (await make({ dock: 'bottom' })).w.find('#incident-flyout')
      expect(bottom.attributes('data-dock')).toBe('bottom')
      expect(bottom.attributes('data-fit')).toBe('cover')
    })

    it('the room it needs is its own width and the canvas\'s least: 280 + 120 beside the inspector', async () => {
      expect((await make({ areaW: 780, basis: 380 })).w.find('#incident-flyout').attributes('data-fit')).toBe('beside')
      expect((await make({ areaW: 779, basis: 380 })).w.find('#incident-flyout').attributes('data-fit')).toBe('cover')
    })
  })

  describe('what it reads', () => {
    it('the incident is asked once it is opened, and again for another one, not for the same', async () => {
      const { ins, ask } = await make()
      expect(ask).not.toHaveBeenCalled()
      ins.flyOpen = true
      await flushPromises()
      expect(ask).toHaveBeenCalledOnce()
      expect(ask).toHaveBeenCalledWith(INC)
      ins.flyOpen = false
      await flushPromises()
      ins.flyOpen = true
      await flushPromises()
      expect(ask).toHaveBeenCalledOnce()
    })

    it('while it loads the fields say Loading; a failure says why, as the offline words when offline', async () => {
      const { w } = await make({ open: true, bundle: new Error('boom') })
      expect(w.find('.kv').exists()).toBe(false)
      expect(w.find('p.note').text()).toContain('Nothing recorded after it')
      expect(w.findAll('p.note')[1].text()).toBe('Could not load: boom')
      // the screens do not wait for it
      expect(rows(w)).toHaveLength(2)
    })

    it('a version the daemon did not say is a dash, not a bare v', async () => {
      const { w } = await make({ open: true, bundle: { ...BUNDLE, version: null, expected: null } as Incident })
      const kv = w.findAll('.kv > span').map((s) => s.text())
      expect(kv.slice(2, 4)).toEqual(['Expected screen', '—'])
      expect(kv.at(-1)).toBe('—')
    })

    it('thumbnails are asked only once it has been opened', async () => {
      const { w, ins } = await make()
      expect(w.findAll('.kf-img img')).toHaveLength(0)
      ins.flyOpen = true
      await flushPromises()
      expect(w.findAll('.kf-img img').length).toBeGreaterThan(0)
      expect(w.find('.kf-img img').attributes('src')).toMatch(/^\/frames\/run\//)
    })
  })
})
