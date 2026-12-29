import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import PrimeVue from 'primevue/config'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import { api } from '../api/client'
import type { Incident, UiRun } from '../api/contract'
import { handleEscape } from '../domain/escStack'
import { addSurface, boxTarget, hitTest, rectOf, seenOf, targetKey } from '../domain/markTarget'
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
async function make(opts: { index?: number; areaW?: number; areaH?: number; basis?: number; dock?: 'left' | 'right' | 'bottom'; open?: boolean; bundle?: Incident | Error } = {}) {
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
    props: { basis: opts.basis ?? 380, areaW: opts.areaW ?? 1000, areaH: opts.areaH ?? 700 },
    attachTo: document.body,
    global: { plugins: [pinia, i18n, PrimeVue] },
  })
  mounted.push(w)
  const ins = useInspector()
  if (opts.open) ins.flyOpen = true
  await flushPromises()
  return { w, run, ins, layout, sel: useSelection(), review: useReview(), ask }
}
const thumbs = (w: Awaited<ReturnType<typeof make>>['w']) => w.findAll('button.rep-t')
const picked = (w: Awaited<ReturnType<typeof make>>['w']) => w.findAll('button.rep-t').filter((b) => b.attributes('aria-selected') === 'true')

beforeEach(() => {
  i18n.global.locale.value = 'en'
  localStorage.clear()
})
afterEach(() => {
  mounted.splice(0).forEach((w) => w.unmount())
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('IncidentFlyout', () => {
  it('stays mounted and shut: nothing to reach, nothing asked, no picture loaded', async () => {
    const { w, ask } = await make()
    const el = w.find('#incident-flyout')
    expect(el.exists()).toBe(true)
    expect(el.classes()).not.toContain('on')
    expect(el.attributes('inert')).toBeDefined()
    expect(ask).not.toHaveBeenCalled()
    expect(w.findAll('img')).toHaveLength(0)
  })

  it('opens as an album: the incident\'s own picture big with its caption, the whole story in the strip, then the fields', async () => {
    const { w } = await make({ open: true })
    const el = w.find('#incident-flyout')
    expect(el.classes()).toContain('on')
    expect(el.attributes('inert')).toBeUndefined()
    expect(w.find('.fly-t').text()).toBe('Incident #6')
    expect(w.find('.fly-s').text()).toBe('· cannot tell the screen')
    // the big picture is the incident's, its caption red
    expect(w.find('.rep-big img').attributes('src')).toMatch(/^\/frames\/run\/toy-0001\//)
    expect(w.find('.rep-cap').text()).toBe('#6 · gave up · cannot tell the screen')
    expect(w.find('.rep-cap').classes()).toContain('bad')
    // the strip: start (the last screen it knew), the unknown steps grouped by what was tried, the end
    expect(w.findAll('.rep-gh').map((g) => g.text())).toEqual(['Start', 'No action ×2', 'End'])
    expect(thumbs(w).map((b) => b.find('.rep-n').text())).toEqual(['3', '4', '5', '6'])
    expect(thumbs(w).map((b) => b.classes().filter((c) => ['ok', 'lost', 'bad'].includes(c))[0])).toEqual(['ok', 'lost', 'lost', 'bad'])
    expect(thumbs(w).map((b) => b.attributes('aria-label'))).toEqual([
      '#3 · menu · last recognised',
      '#4 · not recognised · No action',
      '#5 · not recognised · No action',
      '#6 · gave up · cannot tell the screen',
    ])
    expect(picked(w).map((b) => b.find('.rep-n').text())).toEqual(['6'])
    // one Tab stop: the picked picture
    expect(thumbs(w).map((b) => b.attributes('tabindex'))).toEqual(['-1', '-1', '-1', '0'])
    expect(w.find('[role="listbox"]').attributes('aria-label')).toBe('Screens of the incident: Left and Right keys move between them')
    expect(w.find('p.note').text()).toBe('Nothing recorded after it')
    const kv = w.findAll('.kv > span').map((s) => s.text())
    expect(kv).toEqual(['Kind', 'cannot tell the screen', 'Expected screen', 'menu', 'Status', 'stuck', 'Time', '0.6s since start', 'Scenario version', 'v1'])
    // the old list of decisions is the strip now
    expect(w.findAll('.row').length).toBe(0)
  })

  it("tells the incident's whole story from the daemon's, when the part of the run held starts in the middle of it", async () => {
    const f = (n: number) => `run/toy-0001/s${n}`
    const told = (seq: number, state: string | null, action: string | null = null) =>
      ({ seq, state, closest: null, action, click: action ? [10, 20] : null, changed: null, frame: f(seq) })
    const bundle = { ...BUNDLE, story: [told(3, 'menu'), told(4, null, 'tap'), told(5, null), told(6, null)] } as unknown as Incident
    const d = structuredClone(toy) as unknown as UiRun
    // a drawn span: only #5, the incident and its stop marker are held
    d.run!.steps = d.run!.steps.slice(5)
    d.run!.frame_ranges = []
    const { w, run } = await make({ open: true, bundle })
    run.doc = d
    run.index = 1
    await flushPromises()
    expect(w.findAll('.rep-gh').map((g) => g.text())).toEqual(['Start', 'tap ×1', 'No action ×1', 'End'])
    expect(thumbs(w).map((b) => b.find('.rep-n').text())).toEqual(['3', '4', '5', '6'])
    expect(w.findAll('.rep-t img').map((i) => i.attributes('src'))).toEqual([3, 4, 5, 6].map((n) => expect.stringContaining(`/frames/${f(n)}`)))
    // a step the run does not hold is still shown big, with the click the story says it made
    await thumbs(w)[1].trigger('click')
    expect(w.find('.rep-big img').attributes('src')).toContain(`/frames/${f(4)}`)
    expect(w.find('.rep-cap').text()).toBe('#4 · not recognised · tap 1/1')
  })

  it('a lost stretch is grouped by what each step tried in a row, counted; the trace names what an observing run would have tried', async () => {
    const d = structuredClone(toy) as unknown as UiRun
    d.run!.steps[4].fired = ['dismiss_unknown']
    const bundle = { ...BUNDLE, trace: [...(BUNDLE.trace as object[]), { seq: 5, kind: 'would_fire', detail: { event: 'dismiss_unknown' } }] } as unknown as Incident
    const { w, run } = await make({ open: true, bundle })
    run.doc = d
    await flushPromises()
    expect(w.findAll('.rep-gh').map((g) => g.text())).toEqual(['Start', 'dismiss_unknown ×2', 'End'])
    expect(thumbs(w).map((b) => b.attributes('aria-label')).slice(1, 3)).toEqual(['#4 · not recognised · dismiss_unknown 1/2', '#5 · not recognised · dismiss_unknown 2/2'])
  })

  it('the step after the incident ends the strip: green where the run knew it again, else still stuck', async () => {
    const { w, run } = await make({ open: true })
    const d = structuredClone(toy) as unknown as UiRun
    d.run!.steps.splice(7, 0, { ...d.run!.steps[1], seq: 7, status: 'running' })
    run.doc = d
    await flushPromises()
    const last = thumbs(w).at(-1)!
    expect(last.attributes('aria-label')).toBe('#7 · list')
    expect(last.classes()).toContain('ok')
    expect(w.find('p.note').exists()).toBe(false)
    d.run!.steps[7] = { ...d.run!.steps[5], seq: 7, status: 'held' }
    run.doc = structuredClone(d)
    await flushPromises()
    expect(thumbs(w).at(-1)!.attributes('aria-label')).toBe('#7 · still stuck')
    expect(thumbs(w).at(-1)!.classes()).toContain('lost')
  })

  it('every word is the panel language\'s', async () => {
    i18n.global.locale.value = 'zh-TW'
    const { w } = await make({ open: true })
    expect(w.find('.fly-t').text()).toBe('事故 #6')
    expect(w.findAll('.rep-gh').map((g) => g.text())).toEqual(['起點', '沒有動作 ×2', '終點'])
    expect(w.find('.rep-cap').text()).toBe('#6 · 放棄 · 認不出畫面')
    expect(thumbs(w)[0].attributes('aria-label')).toBe('#3 · menu · 最後一次認得')
    expect(w.findAll('.kv > span').map((s) => s.text()).slice(0, 4)).toEqual(['種類', '認不出畫面', '預期的畫面', 'menu'])
    expect(w.find('p.note').text()).toBe('之後沒有紀錄')
    expect(w.find('#incident-flyout').attributes('aria-label')).toBe('事故報告')
  })

  it('a click on a picture makes it the big one and moves nothing else; ← → Home End walk the strip', async () => {
    const { w, run, ins } = await make({ open: true })
    await thumbs(w)[0].trigger('click')
    expect(w.find('.rep-cap').text()).toBe('#3 · menu · last recognised')
    expect(w.find('.rep-cap').classes()).toContain('ok')
    expect(picked(w).map((b) => b.find('.rep-n').text())).toEqual(['3'])
    expect(run.index).toBe(6)
    expect(ins.flyOpen).toBe(true)
    const strip = w.find('[role="listbox"]')
    ;(thumbs(w)[0].element as HTMLElement).focus()
    await strip.trigger('keydown', { key: 'ArrowRight' })
    await flushPromises()
    expect(w.find('.rep-cap').text()).toBe('#4 · not recognised · No action')
    expect(document.activeElement).toBe(thumbs(w)[1].element)
    await strip.trigger('keydown', { key: 'End' })
    await flushPromises()
    expect(picked(w)[0].find('.rep-n').text()).toBe('6')
    expect(document.activeElement).toBe(thumbs(w)[3].element)
    // at the end it stays at the end
    await strip.trigger('keydown', { key: 'ArrowRight' })
    expect(picked(w)[0].find('.rep-n').text()).toBe('6')
    await strip.trigger('keydown', { key: 'Home' })
    await flushPromises()
    expect(picked(w)[0].find('.rep-n').text()).toBe('3')
    await strip.trigger('keydown', { key: 'ArrowLeft' })
    expect(picked(w)[0].find('.rep-n').text()).toBe('3')
    // the strip's keys never reach the timeline
    expect(run.index).toBe(6)
  })

  it('opening again starts on the incident\'s own picture', async () => {
    const { w, ins } = await make({ open: true })
    await thumbs(w)[0].trigger('click')
    ins.flyOpen = false
    await flushPromises()
    ins.flyOpen = true
    await flushPromises()
    expect(picked(w)[0].find('.rep-n').text()).toBe('6')
  })

  describe('it shuts on', () => {
    it('✕', async () => {
      const { w, ins } = await make({ open: true })
      await w.find('.fly-x').trigger('click')
      expect(ins.flyOpen).toBe(false)
      expect(w.find('#incident-flyout').classes()).not.toContain('on')
    })

    it('Esc, ahead of the selection and the inspector, and the focus goes back to 報告', async () => {
      const { ins, layout, sel } = await make({ open: true })
      const tg = document.createElement('button')
      tg.className = 'inc-rep'
      const host = document.createElement('div')
      host.dataset.region = 'inspector'
      host.append(tg)
      document.body.append(host)
      expect(handleEscape()).toBe(true)
      expect(ins.flyOpen).toBe(false)
      await flushPromises()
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
      // and coming back to the incident's step does not open it again
      run.select(6)
      await flushPromises()
      expect(ins.flyOpen).toBe(false)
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
    await thumbs(w)[0].trigger('click')
    await w.find('.kv').trigger('pointerdown')
    expect(ins.flyOpen).toBe(true)
  })

  it('stays out, its pictures too, when another part of the run is held round the same step (read again after a reconnect)', async () => {
    const { w, ins, run } = await make({ open: true })
    const seq = run.steps[run.index].seq
    const d = structuredClone(toy) as unknown as UiRun
    d.run!.steps = d.run!.steps.slice(2)
    run.doc = d
    run.index = 4
    await flushPromises()
    expect(run.steps[run.index].seq).toBe(seq)
    expect(ins.flyOpen).toBe(true)
    await new Promise((r) => setTimeout(r, 60)) // (shut, its pictures go a moment later)
    expect(w.findAll('.rep-t img').length).toBeGreaterThan(0)
    // the run's stop marker repeats the step's seq, and is another step
    run.select(5)
    await flushPromises()
    expect(run.steps[run.index]).toMatchObject({ seq, status: 'stopped' })
    expect(ins.flyOpen).toBe(false)
  })

  describe('where it goes', () => {
    it('beside the inspector while the canvas keeps room next to it', async () => {
      const { w } = await make({ areaW: 1000, basis: 380 })
      expect(w.find('#incident-flyout').attributes('data-fit')).toBe('beside')
      expect(w.find('#incident-flyout').attributes('data-dock')).toBe('right')
    })

    it('over the inspector where it does not (a narrow window, a maximised inspector)', async () => {
      expect((await make({ areaW: 750, basis: 380 })).w.find('#incident-flyout').attributes('data-fit')).toBe('cover')
      expect((await make({ areaW: 1000, basis: 1000 })).w.find('#incident-flyout').attributes('data-fit')).toBe('cover')
    })

    it('docked at the bottom: above the inspector while the height allows it, else over it', async () => {
      const at = async (areaH: number) => (await make({ dock: 'bottom', basis: 290, areaH })).w.find('#incident-flyout').attributes()
      expect(await at(670)).toMatchObject({ 'data-dock': 'bottom', 'data-fit': 'beside' })
      expect(await at(669)).toMatchObject({ 'data-dock': 'bottom', 'data-fit': 'cover' })
    })

    it("the room it needs is its own width and the canvas's least: 280 + 120 beside the inspector", async () => {
      expect((await make({ areaW: 780, basis: 380 })).w.find('#incident-flyout').attributes('data-fit')).toBe('beside')
      expect((await make({ areaW: 779, basis: 380 })).w.find('#incident-flyout').attributes('data-fit')).toBe('cover')
    })
  })

  describe('its own size next to the inspector', () => {
    const sash = (w: Awaited<ReturnType<typeof make>>['w']) => w.find('#incident-flyout [role="separator"]')

    it('beside the inspector its outer edge is a sash, labelled, between 240 and what leaves the canvas 200', async () => {
      const { w } = await make({ areaW: 1200, basis: 380, open: true })
      const s = sash(w)
      expect(s.exists()).toBe(true)
      expect(s.attributes('aria-label')).toBe('Incident report size')
      expect(s.attributes('aria-orientation')).toBe('vertical')
      expect(s.attributes('aria-valuenow')).toBe('280')
      expect(s.attributes('aria-valuemin')).toBe('240')
      expect(s.attributes('aria-valuemax')).toBe(String(1200 - 380 - 200))
      expect((w.find('#incident-flyout').element as HTMLElement).style.getPropertyValue('--fly-size')).toBe('280px')
    })

    it('its keys set the width the layout keeps; on the right it grows as the edge goes left, on the left as it goes right', async () => {
      const { w, layout } = await make({ areaW: 1200, basis: 380, open: true })
      await sash(w).trigger('keydown', { key: 'ArrowLeft' })
      expect(layout.sizes.report).toBe(290)
      expect((w.find('#incident-flyout').element as HTMLElement).style.getPropertyValue('--fly-size')).toBe('290px')
      layout.preferredDock = 'left'
      await flushPromises()
      await sash(w).trigger('keydown', { key: 'ArrowLeft', shiftKey: true })
      expect(layout.sizes.report).toBe(240)
      // Home glides back to the default
      await sash(w).trigger('keydown', { key: 'Home' })
      await new Promise((r) => setTimeout(r, 400))
      expect(layout.sizes.report).toBe(280)
    })

    it('a width too large for the room is shown clamped; the kept width is not lost', async () => {
      const { w, layout } = await make({ areaW: 1000, basis: 380, open: true })
      layout.sizes.report = 1000
      await flushPromises()
      // with that width there is no room beside the inspector: it covers it, the width stays kept
      expect(w.find('#incident-flyout').attributes('data-fit')).toBe('cover')
      expect(layout.sizes.report).toBe(1000)
      layout.sizes.report = 400
      await flushPromises()
      expect(w.find('#incident-flyout').attributes('data-fit')).toBe('beside')
      expect((w.find('#incident-flyout').element as HTMLElement).style.getPropertyValue('--fly-size')).toBe('400px')
    })

    it('above a bottom inspector its top edge is the sash: it sets the height, the width stays', async () => {
      const { w, layout } = await make({ dock: 'bottom', basis: 290, areaH: 800, open: true })
      const s = sash(w)
      expect(s.attributes()).toMatchObject({ 'aria-orientation': 'horizontal', 'aria-valuenow': '260', 'aria-valuemin': '200', 'aria-valuemax': String(800 - 290 - 120) })
      await s.trigger('keydown', { key: 'ArrowUp' })
      expect(layout.sizes.reportBottom).toBe(270)
      expect(layout.sizes.report).toBe(280)
    })

    it('no sash of its own where it covers the inspector: it follows the inspector', async () => {
      expect(sash((await make({ areaW: 750, basis: 380, open: true })).w).exists()).toBe(false)
      expect(sash((await make({ dock: 'bottom', basis: 290, areaH: 600, open: true })).w).exists()).toBe(false)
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
      // the pictures do not wait for it
      expect(thumbs(w)).toHaveLength(4)
    })

    it('a version the daemon did not say is a dash, not a bare v', async () => {
      const { w } = await make({ open: true, bundle: { ...BUNDLE, version: null, expected: null } as Incident })
      const kv = w.findAll('.kv > span').map((s) => s.text())
      expect(kv.slice(2, 4)).toEqual(['Expected screen', '—'])
      expect(kv.at(-1)).toBe('—')
    })

    it('a mark on a picture of the strip is the whole frame of its step, outlined on that picture', async () => {
      const { w, run, ins } = await make({ open: true })
      const at = (el: Element | null) => (document.elementFromPoint = () => el)
      const bs = thumbs(w).map((b) => b.element as HTMLElement)
      bs.forEach((b, i) => (b.getBoundingClientRect = () => new DOMRect(10 + 100 * i, 20, 90, 50)))
      const frames = run.steps.filter((_, i) => i >= 3 && i <= 6).map((s) => s.frame)
      // the frame viewer may show the same frame: the outline goes where the pointer is
      const off = addSurface('frame', { hit: () => null, rect: () => ({ x: 500, y: 500, width: 9, height: 9 }) })
      at(bs[0].querySelector('.rep-n'))
      const a = hitTest(20, 30)!
      expect(a).toEqual({ kind: 'frame', frame: frames[0], box: [0, 0, 640, 360], whole: true, step: 3 })
      expect(rectOf(a)).toEqual({ x: 10, y: 20, width: 90, height: 50 })
      expect(seenOf(a)!.r).toEqual({ x: 10, y: 20, width: 90, height: 50 })
      at(bs[1])
      const b = hitTest(120, 30)!
      expect(b).toMatchObject({ whole: true, step: 4 })
      expect(targetKey(b)).not.toBe(targetKey({ ...b, step: 5 } as typeof b))
      // a box drawn round one picture is that picture; round two it is not
      expect(boxTarget({ x: 4, y: 12, width: 102, height: 64 })).toMatchObject({ kind: 'frame', whole: true, step: 3 })
      expect(boxTarget({ x: 4, y: 12, width: 202, height: 64 })).not.toMatchObject({ kind: 'frame' })
      // shut, it shows nothing: another surface does
      ins.flyOpen = false
      await flushPromises()
      expect(rectOf(a)).toEqual({ x: 500, y: 500, width: 9, height: 9 })
      off()
    })

    it('⤢ or a double-click on the header maximises it; Esc restores it, then closes it; it opens again at its own size', async () => {
      const { w, ins } = await make({ open: true })
      const max = () => w.find('button.fly-max')
      expect(max().attributes('aria-pressed')).toBe('false')
      await max().trigger('click')
      expect(w.find('#incident-flyout').classes()).toContain('max')
      expect(max().attributes('aria-pressed')).toBe('true')
      // its own sash is for its own width only
      expect(w.find('.fly-sash').exists()).toBe(false)
      handleEscape()
      await flushPromises()
      expect([ins.flyOpen, ins.flyMax]).toEqual([true, false])
      await w.find('.fly-h').trigger('dblclick')
      expect(ins.flyMax).toBe(true)
      // two quick clicks on a button are that button's
      await max().trigger('dblclick')
      expect(ins.flyMax).toBe(true)
      await w.find('.fly-x').trigger('click')
      await flushPromises()
      ins.flyOpen = true
      await flushPromises()
      expect(ins.flyMax).toBe(false)
      handleEscape()
      await flushPromises()
      expect(ins.flyOpen).toBe(false)
    })

    it('over a maximised inspector it is already maximised; restoring restores both', async () => {
      const { w, layout } = await make({ open: true, basis: 1000 })
      layout.maximised = true
      await flushPromises()
      expect(w.find('button.fly-max').attributes('aria-pressed')).toBe('true')
      await w.find('button.fly-max').trigger('click')
      expect(layout.maximised).toBe(false)
      expect(w.find('#incident-flyout').classes()).not.toContain('max')
    })

    it('pictures are asked only once it has been opened', async () => {
      const { w, ins } = await make()
      expect(w.findAll('img')).toHaveLength(0)
      ins.flyOpen = true
      await flushPromises()
      expect(w.findAll('.rep-t img').length).toBe(4)
      expect(w.find('.rep-t img').attributes('src')).toMatch(/^\/frames\/run\//)
    })
  })
})
