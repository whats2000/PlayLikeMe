import { createTestingPinia } from '@pinia/testing'
import { flushPromises, mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import { api } from '../api/client'
import type { ScenarioStatus, UiNode, UiRun } from '../api/contract'
import { i18n } from '../i18n'
import { useCanvas } from '../stores/canvas'
import { useCode } from '../stores/code'
import { useConnection } from '../stores/connection'
import { useInspector } from '../stores/inspector'
import { useRun } from '../stores/run'
import { useSelection } from '../stores/selection'
import { defineComponent, h } from 'vue'
import { useInspectorReset } from '../composables/useInspect'
import InspectorBody from './InspectorBody.vue'
import { formatDuration } from '../domain/timelineBands'

const mounted: { unmount(): void }[] = []
const doc = () => JSON.parse(JSON.stringify(toy)) as UiRun

async function make(index: number) {
  // the reset on a new step or selection is the pane's; mount it beside the body as the pane does
  const Host = defineComponent({
    setup() {
      useInspectorReset()
      return () => h(InspectorBody)
    },
  })
  const w = mount(Host, {
    attachTo: document.body,
    global: { plugins: [createTestingPinia({ createSpy: vi.fn, stubActions: false }), i18n, PrimeVue] },
  })
  mounted.push(w)
  const run = useRun()
  run.doc = doc()
  run.index = index
  await flushPromises()
  return { w, run, sel: useSelection(), canvas: useCanvas(), ins: useInspector() }
}
const openRule = (w: Awaited<ReturnType<typeof make>>['w']) => w.findAll('.rules .ru.open').map((x) => x.find('.ru-name').text())

beforeEach(() => {
  i18n.global.locale.value = 'en'
  // lists (the drafts, the versions, a template's marks) answer empty lists; the rest an empty object
  vi.stubGlobal('fetch', vi.fn(async (u: unknown) => new Response(/\/(drafts|versions|marks)\b/.test(String(u)) ? '[]' : '{}', { status: 200 })))
  // jsdom lays nothing out: give the frame viewer a size, so it asks a frame
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(300)
})
afterEach(() => {
  mounted.splice(0).forEach((w) => w.unmount())
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('InspectorBody', () => {
  it('rules accordion opens the fired rule on step change', async () => {
    const { w, run } = await make(1)
    expect(openRule(w)).toEqual(['pick_row_1'])
    // another rule: the open one folds, the clicked one opens (one at a time)
    const row0 = w.findAll('.rules .ru').find((x) => x.find('.ru-name').text() === 'pick_row_0')!
    await row0.find('button.rh').trigger('click')
    expect(openRule(w)).toEqual(['pick_row_0'])
    expect(row0.find('button.rh').attributes('aria-expanded')).toBe('true')
    // a new step: the rule that fired there opens again
    run.index = 0
    await flushPromises()
    expect(openRule(w)).toEqual(['start'])
    // the author opens a rule that the next step also has: the step change still goes back to
    // the one that fired there
    const close = w.findAll('.rules .ru').find((x) => x.find('.ru-name').text() === 'close_popup')!
    await close.find('button.rh').trigger('click')
    expect(openRule(w)).toEqual(['close_popup'])
    run.index = 3
    await flushPromises()
    expect(openRule(w)).toEqual(['start'])
  })

  it('a rule row and a condition row can be marked, by their path in the scenario and the step', async () => {
    const { w, run } = await make(1)
    const seq = run.steps[1].seq
    const row0 = w.findAll('.rules .ru').find((x) => x.find('.ru-name').text() === 'pick_row_0')!
    expect(row0.find('.rh').attributes('data-mark')).toBe(`rule:states.list.events.pick_row_0@${seq}`)
    expect(row0.find('.rh').attributes('data-mark-name')).toBe('pick_row_0')
    const close = w.findAll('.rules .ru').find((x) => x.find('.ru-name').text() === 'close_popup')!
    expect(close.find('.rh').attributes('data-mark')).toBe(`rule:global_events.close_popup@${seq}`)
    await row0.find('button.rh').trigger('click')
    const cd = row0.findAll('.cd')[1]
    expect(cd.attributes('data-mark')).toBe(`cond:states.list.events.pick_row_0.conditions[1]@${seq}`)
    expect(cd.attributes('data-mark-name')).toBe('pick_row_0 · condition 2')
  })

  it('a blocked rule reads "blocked at N" and a condition reads value · need', async () => {
    const { w } = await make(1)
    const row0 = w.findAll('.rules .ru').find((x) => x.find('.ru-name').text() === 'pick_row_0')!
    expect(row0.find('.ru-verdict').text()).toBe('blocked at 2')
    expect(row0.classes()).toContain('v-blocked')
    await row0.find('button.rh').trigger('click')
    expect(row0.findAll('.cd')[1].text()).toContain('12 · need >= 50')
  })

  it('with no run the header still shows the step icon, as in the demo', async () => {
    const { run, ins } = await make(0)
    const d = doc()
    d.run = null as unknown as UiRun['run']
    run.doc = d
    await flushPromises()
    expect(ins.head.icon).toBe('step')
  })

  it('a state shows its own step: header, frame and rules follow the step', async () => {
    const { w, run, sel, ins } = await make(7)
    sel.set([{ kind: 'state', id: 'list' }])
    await flushPromises()
    // list was last seen at step 1: its rules there, pick_row_1 open, its frame and boxes
    expect(openRule(w)).toEqual(['pick_row_1'])
    expect(w.find('.fv img').attributes('src')).toMatch(/^\/frames\/run\/toy-0001\/9576c1c359dac51b\?max=\d+$/)
    expect(w.findAll('.fv rect.bx')).toHaveLength(2)
    // the step it shows and when, as the demo's header says it; the dwell is its tip
    expect(ins.head.sub).toMatch(/^#1 · \S+ since start$/)
    expect(ins.head.tip).toMatch(/^stayed \S+$/)
    expect(ins.head.icon).toBe('state')
    // the global event first, then the state's own, in priority order
    expect(w.findAll('.rules .ru-name').map((x) => x.text())).toEqual(['close_popup', 'pick_row_0', 'pick_row_1', 'pick_row_2'])
    run.index = 0
    await flushPromises()
    // list not reached by step 0: no verdicts, the placeholder
    expect(openRule(w)).toEqual([])
    expect(w.find('.fv img').exists()).toBe(false)
  })

  it('clicking a condition opens its evidence: only its box', async () => {
    const { w, ins } = await make(1)
    const open = w.find('.rules .ru.open')
    expect(w.findAll('.fv rect.bx')).toHaveLength(2)
    await open.findAll('.cd')[2].trigger('click')
    expect(ins.evidence).toBe(2)
    expect(w.findAll('.fv rect.bx')).toHaveLength(1)
    expect(w.find('.fv rect.bx').attributes('x')).toBe('450')
  })

  it('a node shows its parameters with the pen locked', async () => {
    const { w, sel } = await make(1)
    sel.set([{ kind: 'node', state: 'list', event: 'pick_row_1', list: 'conditions', index: 2 }])
    await flushPromises()
    const pen = w.find('button.pen')
    expect(pen.exists()).toBe(true)
    expect(pen.attributes('aria-disabled')).toBe('true')
    expect(pen.attributes('aria-description')).toBe('Editing comes in the next stage (view only for now)')
  })

  it('a reader of the values read every step: its name, not recorded, the reason, and its parameters', async () => {
    const { w, run, sel, ins } = await make(1)
    const d = doc()
    d.scenario.states.find((x) => x.id === 'list')!.perceive = [{ node: 'core.read_glyphs', params: { glyphs: 'digits' }, template: null, as: 'hp', irreversible: false }]
    run.doc = d
    sel.set([{ kind: 'node', state: 'list', event: '', list: 'perceive', index: 0 }])
    await flushPromises()
    expect(ins.head.title).toBe('read_glyphs')
    expect(ins.head.sub).toBe('not recorded')
    expect(w.find('.note').text()).toBe(i18n.global.t('canvas.notLoggedTip'))
    expect(w.text()).toContain('glyphs')
    expect(w.text()).toContain('digits')
  })

  it('offline, a step whose record has not come says it will be read once the daemon is back (the demo\'s offline_wait)', async () => {
    const { useConnection } = await import('../stores/connection')
    const d = doc()
    d.run!.steps[1].rules = null
    const { w, run, sel } = await make(0)
    // the record never comes
    run.rulesAt = vi.fn(() => new Promise<null>(() => {}))
    useConnection().state = 'offline'
    run.doc = d
    run.index = 1
    await flushPromises()
    const wait = i18n.global.t('insp.offlineWait')
    // the step's view (no rules listed yet) and a state's view (its rules listed, still to come)
    expect(w.text()).toContain(wait)
    sel.set([{ kind: 'state', id: 'list' }])
    await flushPromises()
    expect(w.findAll('.rules .ru').length).toBeGreaterThan(0)
    expect(w.text()).toContain(wait)
    useConnection().state = 'online'
    await flushPromises()
    expect(w.text()).not.toContain(wait)
  })

  it('online, a step whose record has not come shows the spinner and the word Loading after 300 ms, not a bare …', async () => {
    const d = doc()
    d.run!.steps[1].rules = null
    const { useConnection } = await import('../stores/connection')
    const { w, run } = await make(0)
    run.rulesAt = vi.fn(() => new Promise<null>(() => {}))
    // the step before is not kept in its place (that is for a live run's next step): the record is awaited
    useConnection().state = 'offline'
    run.doc = d
    run.index = 1
    await flushPromises()
    useConnection().state = 'online'
    await flushPromises()
    expect(w.find('.note [role="status"]').exists()).toBe(false) // a quick load flashes nothing
    await new Promise((r) => setTimeout(r, 350))
    const s = w.find('.note [role="status"]')
    expect(s.exists()).toBe(true)
    expect(s.text()).toBe('Loading')
    expect(w.find('.note').text()).toBe('Loading')
  })

  it('a recorded frame is named as the last run, as on the canvas (the demo\'s src_rec)', async () => {
    const { frameNote } = await import('../domain/inspect')
    const n = frameNote({ ref: 'f', state: 'kept', own: false, seq: null, recorded: { frame: 'f', run: 'r1', seq: 4 } }, i18n.global.t)
    expect(n!.text).toBe('Last run r1, step 4')
  })

  it('a node shown, then the step shown (a scrub inside a state): the run view, the selection kept', async () => {
    const { w, sel } = await make(1)
    sel.set([{ kind: 'node', state: 'list', event: 'pick_row_1', list: 'conditions', index: 2 }])
    await flushPromises()
    expect(w.find('button.pen').exists()).toBe(true)
    sel.showStep = true
    await flushPromises()
    expect(w.find('button.pen').exists()).toBe(false)
    expect(w.findAll('.rules .ru').length).toBeGreaterThan(0)
    expect(sel.items).toHaveLength(1)
  })
})

describe('InspectorBody, as the approved design says it', () => {
  it("gives its layout the frame's shape: the scenario's viewport, 16:9 without one", async () => {
    const { w, run } = await make(1)
    const aspect = () => Number((w.find('.ib').element as HTMLElement).style.getPropertyValue('--frame-aspect'))
    const d = doc()
    d.scenario.viewport = [900, 1600]
    run.doc = d
    await flushPromises()
    expect(aspect()).toBeCloseTo(0.5625)
    run.doc = null
    await flushPromises()
    expect(aspect()).toBeCloseTo(16 / 9)
  })

  const tipOf = async (el: Element) => {
    el.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }))
    await new Promise((r) => setTimeout(r, 700))
    return document.querySelector('[role="tooltip"]')?.textContent ?? ''
  }

  it('a state the run is waiting in says where to and how long it has waited of its limit', async () => {
    const d = doc()
    d.run!.steps[1].status = 'expecting'
    Object.assign(d.run!.steps[2], { state: 'list', status: 'expecting', rules: [], fired: [] })
    const { w, run, sel } = await make(0)
    run.doc = d
    run.index = 2
    sel.set([{ kind: 'state', id: 'list' }])
    await flushPromises()
    const row = w.findAll('.row').find((r) => r.text().startsWith('→ result'))!
    expect(row.text()).toContain(`${formatDuration(100)} / ${formatDuration(2000)}`)
  })

  it('a step between screens says what it waits for, not an unknown screen, and is not a warning; a held step is not a warning', async () => {
    const d = doc()
    Object.assign(d.run!.steps[4], { status: 'expecting', rules: [], fired: [] })
    d.run!.steps[3].fired = ['start']
    const { run, ins } = await make(0)
    run.doc = d
    run.index = 4
    await flushPromises()
    expect(ins.head.sub).toBe(`Between screens · waiting for list ${formatDuration(100)} / ${formatDuration(2000)}`)
    expect(ins.head.warn).toBe(false)
    // paused on an unknown screen: said as it is, but not as a warning
    run.index = 6
    await flushPromises()
    expect(ins.head.warn).toBe(false)
    // an unknown screen while running: the warning
    run.index = 5
    await flushPromises()
    expect(ins.head.warn).toBe(true)
  })

  it('a rule that can leave the screen and declares no destination says so, with the reason on hover', async () => {
    const d = doc()
    d.scenario.states.find((s) => s.id === 'list')!.events.find((e) => e.id === 'pick_row_2')!.expect = null
    const { w, run, sel } = await make(0)
    run.doc = d
    run.index = 1
    sel.set([{ kind: 'state', id: 'list' }])
    await flushPromises()
    const ru = w.findAll('.rules .ru').find((x) => x.find('.ru-name').text() === 'pick_row_2')!
    const badge = ru.find('.nodest')
    expect(badge.text()).toBe('No destination declared')
    expect(await tipOf(badge.element)).toBe('Only a real run shows where it goes')
    expect(w.findAll('.nodest')).toHaveLength(1)
  })

  it('a paused step\'s alert hands the step to the agent', async () => {
    const { useAgent } = await import('../stores/agent')
    const { w } = await make(6)
    const b = w.find('.alert [data-a="debug"]')
    expect(b.exists()).toBe(true)
    await b.trigger('click')
    expect(useAgent().open).toBe(true)
    expect(useAgent().incident).toBe('toy-000006-unknown_state')
  })

  describe('a paused step\'s alert speaks the panel language', () => {
    const english = 'The game showed a screen this scenario does not know.'
    const alertOf = (w: Awaited<ReturnType<typeof make>>['w']) => w.find('.alert .alert-t')

    it('says the sentence the daemon sent in the language, and the composer says it in that language too', async () => {
      const { useAgent } = await import('../stores/agent')
      i18n.global.locale.value = 'zh-TW'
      const d = doc()
      d.run!.steps[6].pause!.reasons = { en: english, 'zh-TW': '遊戲出現腳本不認得的畫面。' }
      const { w, run } = await make(6)
      run.doc = d
      await flushPromises()
      expect(alertOf(w).text()).toBe('遊戲出現腳本不認得的畫面。')
      // the heading has no tip: the sentence is already in the panel's language
      expect(await tipOf(alertOf(w).element)).toBe('')
      await w.find('.alert [data-a="debug"]').trigger('click')
      // the composer says it in the panel's language, as the author would type it; the agent reads
      // the reason itself, through the step the mark points at
      expect(useAgent().text).toBe('@圖片1 第 #6 步卡住：遊戲出現腳本不認得的畫面。請找出原因並提出修正。')
      expect(useAgent().preview).not.toContain(english)
    })

    it('without the language the composer says the kind in panel words, never the English sentence', async () => {
      const { useAgent } = await import('../stores/agent')
      i18n.global.locale.value = 'zh-TW'
      const { w } = await make(6)
      await w.find('.alert [data-a="debug"]').trigger('click')
      expect(useAgent().text).toBe('@圖片1 第 #6 步卡住：認不出畫面。請找出原因並提出修正。')
      expect(useAgent().text).not.toMatch(/[A-Za-z]{3,}/)
    })

    it('without the language, says the kind in panel words and keeps the English sentence in the tooltip', async () => {
      i18n.global.locale.value = 'zh-TW'
      const { w } = await make(6)
      expect(alertOf(w).text()).toBe('認不出畫面')
      expect(alertOf(w).text()).not.toMatch(/[A-Za-z]{3,}/)
      // the heading keeps the daemon's English sentence in its tip
      expect(await tipOf(alertOf(w).element)).toBe(english)
    })

    it('an English panel says the English sentence', async () => {
      const { w } = await make(6)
      expect(alertOf(w).text()).toBe(english)
    })
  })

  it('identify and actions read as words; the full key=value is on hover', async () => {
    const { w, sel } = await make(1)
    sel.set([{ kind: 'state', id: 'list' }])
    await flushPromises()
    const cell = w.findAll('.idm .ru-name').find((s) => s.text() === 'match · list_marker')!
    expect(cell.exists()).toBe(true)
    expect(await tipOf(cell.element)).toBe('template=list_marker region={"x":10,"y":10,"w":100,"h":60}')
    // the fired rule's actions are its ops; their parameters on hover
    expect(w.get('.rules .ru.open .op-chip').text()).toBe('Click')
    expect(await tipOf(w.get('.rules .ru.open .op-chips .q').element)).toContain('at=result.go')
    // a rule that did not fire: its action line
    await w.findAll('.rules .ru').find((x) => x.find('.ru-name').text() === 'pick_row_0')!.find('.ru-name').trigger('click')
    expect(w.find('.rules .ru.open .act-t').text()).toBe('click go')
    sel.set([{ kind: 'event', state: 'list', id: 'pick_row_1' }])
    await flushPromises()
    expect(w.get('.op-chip').text()).toBe('Click')
  })

  it("the event's actions that have no mark keep their row: a counter beside the click, all of them when it did not fire", async () => {
    const { w, run, sel } = await make(1)
    const d = doc()
    const evs = d.scenario.states.find((x) => x.id === 'list')!.events
    for (const e of evs) e.actions.push({ ...e.actions[0], node: 'core.counter', params: { name: 'n', op: 'add', value: 1 } })
    run.doc = d
    const rows = () => w.findAll('.row.static .row-nm').map((r) => r.text())
    sel.set([{ kind: 'event', state: 'list', id: 'pick_row_1' }])
    await flushPromises()
    expect(w.findAll('.op-chip')).toHaveLength(1)
    expect(rows()).toContain('counter')
    expect(rows()).not.toContain('click')
    sel.set([{ kind: 'event', state: 'list', id: 'pick_row_0' }])
    await flushPromises()
    expect(w.findAll('.op-chip')).toHaveLength(0)
    expect(rows()).toEqual(expect.arrayContaining(['click', 'counter']))
  })

  it('an action aiming at a result shows that box and its mark; one that did not act, a dot where it would', async () => {
    const { w, run, sel } = await make(1)
    sel.set([{ kind: 'node', state: 'list', event: 'pick_row_1', list: 'actions', index: 0 }])
    await flushPromises()
    expect(w.findAll('.fv rect.bx')).toHaveLength(1)
    expect(w.get('.fv .op.click > g').attributes('transform')).toContain('translate(490 175)')
    const d = doc()
    d.run!.steps[1].rules!.forEach((r) => (r.outcome = 'blocked'))
    run.doc = d
    await flushPromises()
    const rects = w.findAll('.fv rect.bx')
    expect(rects).toHaveLength(2)
    expect(w.find('.fv .op').exists()).toBe(false)
    // the go box is [450, 155, 80, 40]: its centre is (490, 175)
    expect(['x', 'y', 'width', 'height'].map((a) => rects[1].attributes(a))).toEqual(['485', '170', '10', '10'])
  })

  it('a node is named in the header, its verdict beside it', async () => {
    const { sel, ins } = await make(1)
    sel.set([{ kind: 'node', state: 'list', event: 'pick_row_1', list: 'conditions', index: 2 }])
    await flushPromises()
    expect(ins.head.title).toBe('match · go')
    expect(ins.head.sub).toBe('met')
  })

  it('with no run: the run is named, the scenario beside it, the note and the empty frame', async () => {
    const { w, run, ins } = await make(0)
    const d = doc()
    d.run = null as unknown as UiRun['run']
    run.doc = d
    await flushPromises()
    expect(ins.head.title).toBe('Run')
    expect(ins.head.sub).toBe(d.scenario.id)
    expect(w.find('.fv-ph').exists()).toBe(true)
    expect(w.find('.note').text()).toBe(i18n.global.t('insp.noRun'))
  })

  it('a scenario that cannot load leaves the inspector empty (the canvas says why); while loading it says so', async () => {
    const { w, run, ins } = await make(0)
    run.doc = null
    await flushPromises()
    expect(ins.head.title).toBe('Loading')
    expect(ins.head.icon).toBe('alert')
    run.error = 'no such scenario'
    await flushPromises()
    expect(ins.head.title).toBe('')
    expect(ins.head.icon).toBeUndefined()
    expect(w.find('.note').exists()).toBe(false)
    expect(w.find('.fv').exists()).toBe(false)
  })

  it('the values read every step, selected as a group, list the Frame and each reader; a row selects it', async () => {
    const d = doc()
    d.scenario.states.find((x) => x.id === 'list')!.perceive = [{ node: 'core.read_glyphs', params: { glyphs: 'digits' }, template: null, as: 'hp', irreversible: false }]
    const { w, run, sel, ins } = await make(0)
    run.doc = d
    run.index = 1
    sel.set([{ kind: 'group', state: 'list', id: '@perceive' }])
    await flushPromises()
    expect(ins.head.icon).toBe('node')
    expect(ins.head.sub).toBe('2')
    const rows = w.findAll('button.row')
    expect(rows.map((r) => r.find('.row-nm').text())).toEqual(['Frame', 'read_glyphs'])
    await rows[1].trigger('click')
    expect(sel.primary).toEqual({ kind: 'node', state: 'list', event: '', list: 'perceive', index: 0 })
  })

  it('the Any time section, selected, lists its events with their verdicts; a row selects it', async () => {
    const { w, sel } = await make(1)
    sel.set([{ kind: 'group', state: 'list', id: '@any' }])
    await flushPromises()
    const rows = w.findAll('button.row')
    expect(rows.map((r) => r.find('.row-nm').text())).toEqual(['close_popup'])
    await rows[0].trigger('click')
    expect(sel.primary).toEqual({ kind: 'event', state: '', id: 'close_popup' })
  })

  it('the body cross-fades when the selection swaps', async () => {
    document.documentElement.style.setProperty('--motion', '120ms')
    const { w, sel } = await make(1)
    expect(w.find('.ib').classes()).not.toContain('swap')
    sel.set([{ kind: 'state', id: 'list' }])
    await flushPromises()
    expect(w.find('.ib').classes()).toContain('swap')
    document.documentElement.style.removeProperty('--motion')
  })
  it('a state\'s rules are grouped under the Any time lane and the state, as the demo\'s list is', async () => {
    const { w, sel } = await make(1)
    sel.set([{ kind: 'state', id: 'list' }])
    await flushPromises()
    expect(w.findAll('.rg').map((x) => x.text())).toEqual(['Any time', 'list'])
    // a group label comes before its first rule and is no row of the list
    const kids = w.findAll('.rules > *').map((x) => (x.classes().includes('rg') ? `## ${x.text()}` : x.find('.ru-name').text()))
    expect(kids).toEqual(['## Any time', 'close_popup', '## list', 'pick_row_0', 'pick_row_1', 'pick_row_2'])
  })

  it('a rule that fired says where it led', async () => {
    const { w } = await make(1)
    const fired = w.findAll('.rules .ru').find((x) => x.find('.ru-name').text() === 'pick_row_1')!
    expect(fired.find('.ru-verdict').text()).toBe('fired → result')
    // a rule that did not fire says nothing of a destination
    const other = w.findAll('.rules .ru').find((x) => x.find('.ru-name').text() === 'close_popup')!
    expect(other.find('.ru-verdict').text()).not.toContain('→')
  })

  it('a rule\'s body says whether all its conditions must hold or any one does', async () => {
    const { w } = await make(1)
    const open = w.find('.rules .ru.open')
    expect(open.find('.rb .op').text()).toBe('all must hold')
    const d = doc()
    d.scenario.states.find((x) => x.id === 'list')!.events.find((e) => e.id === 'pick_row_1')!.operator = 'or'
    useRun().doc = d
    await flushPromises()
    expect(w.find('.rules .ru.open .rb .op').text()).toBe('any one holds')
  })

  it('a rule with a single condition has no all/any line', async () => {
    const { w } = await make(0)
    expect(w.find('.rules .ru.open').findAll('.cd')).toHaveLength(1)
    expect(w.find('.rules .ru.open .op').exists()).toBe(false)
  })

  it("an incident's step: the alert's first line is a plain heading; under it 報告 toggles the report and 除錯 hands the run to the agent", async () => {
    const { w, run, sel, ins } = await make(6)
    const alert = w.find('.alert')
    // the heading is no button and opens nothing
    const head = alert.find('.alert-t')
    expect(head.text()).toBe('The game showed a screen this scenario does not know.')
    expect(head.element.closest('button')).toBeNull()
    expect(alert.find('svg.chev').exists()).toBe(false)
    expect(alert.find('.inc-tg').exists()).toBe(false)
    // two buttons, 報告 then 除錯
    const btns = alert.findAll(':scope > button')
    expect(btns.map((b) => b.text())).toEqual(['Report', 'Debug'])
    const rep = alert.find('button.inc-rep')
    expect(rep.find('svg').exists()).toBe(true)
    expect(rep.attributes('aria-pressed')).toBe('false')
    expect(rep.attributes('aria-controls')).toBe('incident-flyout')
    expect(rep.attributes('aria-description')).toBe('Incident report')
    await rep.trigger('click')
    expect(ins.flyOpen).toBe(true)
    expect(rep.attributes('aria-pressed')).toBe('true')
    await rep.trigger('click')
    expect(ins.flyOpen).toBe(false)
    expect(rep.attributes('aria-pressed')).toBe('false')
    // a toggle opens no other view and moves nothing
    expect(sel.primary).toBeNull()
    expect(run.index).toBe(6)
    // 除錯 still says it hands the run to the agent
    const dbg = alert.find('[data-a="debug"]')
    expect(dbg.attributes('aria-description')).toContain('agent')
  })

  it('a pause with no incident has no 報告', async () => {
    const { w, run } = await make(6)
    const d = doc()
    d.run!.incidents = []
    run.doc = d
    await flushPromises()
    expect(w.find('.alert').exists()).toBe(true)
    expect(w.find('.alert .inc-rep').exists()).toBe(false)
  })

  it("the viewer shows the step's own frame while the report is out (the album has its own picture)", async () => {
    const { w, ins } = await make(6)
    const src = w.find('.fvw img').attributes('src')
    ins.flyOpen = true
    await flushPromises()
    expect(w.find('.fvw img').attributes('src')).toBe(src)
    expect(w.find('.fv-note').exists()).toBe(false)
  })

  it("what the step did is drawn on its frame where it landed, and listed under its rule", async () => {
    const { w, run } = await make(1)
    const mark = () => w.get('.fv .op.click.would > g').attributes('transform')
    expect(mark()).toContain('translate(490 175)')       // observed: the middle of what it found
    expect(w.get('.rules .ru.open .op-chips').text()).toContain('Suggests')
    const d = doc()
    const ev = d.scenario.states.find((x) => x.id === 'list')!.events.find((e) => e.id === 'pick_row_1')!
    ev.actions[0].params = { at: 'result.go', offset: { x: 12, y: -5 } }
    run.doc = d
    await flushPromises()
    expect(mark()).toContain('translate(502 170)')
    d.run!.mode = 'live'
    d.run!.steps[1].acts = [{ event: 'pick_row_1', index: 0, kind: 'click', at: [497, 171] }]
    run.doc = { ...d }
    await flushPromises()
    expect(w.get('.fv .op.click.done > g').attributes('transform')).toContain('translate(497 171)')
    expect(w.get('.rules .ru.open .op-chips').text()).toBe('ActionsClick')
    d.run!.steps[1].acts = []
    run.doc = { ...d, run: { ...d.run! } }
    await flushPromises()
    expect(w.find('.fv .op').exists()).toBe(false)
    expect(w.get('.fv .op-says').text()).toBe('This step did nothing')
  })

  it('an observe-mode run says nothing is clicked', async () => {
    const { w, run } = await make(6)
    expect(w.text()).toContain('Observe mode: nothing is clicked')
    const d = doc()
    d.run!.mode = 'live'
    run.doc = d
    await flushPromises()
    expect(w.text()).not.toContain('Observe mode')
  })

})

describe('a node of the scenario\'s own', () => {
  const own = (node: string, params: Record<string, unknown> = {}): UiNode => ({ node, params, template: null, as: null, irreversible: false })
  async function show(spec: UiNode, code: boolean | undefined = true) {
    vi.spyOn(api, 'scenarioCode').mockResolvedValue({
      files: [{ path: 'nodes/moves.py', text: 'a\nb\nc\nd\n' }],
      nodes: [{ node: 'local.next_move', file: 'nodes/moves.py', from: 1, to: 2 }, { node: 'local.solved', file: 'nodes/moves.py', from: 3, to: 4 }],
    })
    const { w, run, sel } = await make(1)
    useConnection().status = [{ id: 'toy', run: null, run_status: null, source: null, trusted: true, code } as ScenarioStatus]
    const d = doc()
    d.scenario.states.find((s) => s.id === 'list')!.perceive = [spec]
    run.doc = d
    sel.set([{ kind: 'node', state: 'list', event: '', list: 'perceive', index: 0 }])
    await flushPromises()
    return w
  }
  it('has its file under its settings, which opens at its lines', async () => {
    const w = await show(own('local.next_move', { depth: 3 }))
    const b = w.find('[data-a="code"]')
    expect(b.text()).toBe('moves.py')
    expect(w.findAll('.sec').map((s) => s.text())).toContain('Its own code')
    await b.trigger('click')
    await flushPromises()
    expect(useCode().shown).toMatchObject({ file: 'nodes/moves.py', from: 1, to: 2 })
  })
  it('two of them in one file are told apart by their names', async () => {
    const w = await show(own('logic.any', { of: [own('local.next_move'), own('local.solved')] }))
    expect(w.findAll('[data-a="code"]').map((b) => b.text())).toEqual(['next_move · moves.py', 'solved · moves.py'])
  })
  it('is not there for a built-in node, nor with an engine that knows no code', async () => {
    expect((await show(own('logic.any'))).find('[data-a="code"]').exists()).toBe(false)
    // (null would be read as given)
    const w = await show(own('local.next_move'), null as unknown as undefined)
    expect(w.find('[data-a="code"]').exists()).toBe(false)
  })
})
