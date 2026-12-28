import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import { api } from '../api/client'
import type { DraftChange, DraftChanges, ScenarioStatus, UiRun } from '../api/contract'
import { i18n } from '../i18n'
import { useCode } from '../stores/code'
import { useConnection } from '../stores/connection'
import { useInspector } from '../stores/inspector'
import { useReview } from '../stores/review'
import { useRun } from '../stores/run'
import { useLayout } from '../stores/layout'
import InspectorPane from './InspectorPane.vue'
import InspectorBody from './InspectorBody.vue'

function ch(p: Partial<DraftChange>): DraftChange {
  return {
    n: 1, kind: 'changed', scope: 'node', lane: 'state', state: null, event: null, node: null, path: '', place: '',
    fields: [], summary: { key: '', args: {}, text: '', consequence: null }, raw: { path: '', lines: [], truncated: false },
    files: [], uses: [], glyph: '', hits: null, ...p,
  }
}
const bar = ch({
  n: 1, state: 'menu', node: { list: 'identify', index: 0, type: 'core.match', as: null }, place: 'state "menu" · recognition',
  fields: [{ name: 'threshold', label: 'Match bar', before: null, after: '0.9' }], before: null, after: '0.9',
  summary: { key: 'change.node.changed', args: {}, text: 'Image visible in state "menu": Match bar (none) → 0.9', consequence: null },
  raw: { path: 'states.menu.identify[0]', lines: [[' ', '    h: 60'], ['+', '  threshold: 0.9']], truncated: false },
  hits: [{ frame: 'f', run: 'toy-0001', seq: 2 }],
})
const setting = ch({ n: 2, scope: 'scenario', lane: null, place: 'scenario', fields: [{ name: 'grace', label: 'Unknown wait', before: 8, after: 60 }], before: 8, after: 60, hits: [] })
const doc: DraftChanges = {
  draft: 1, ref: 'draft/1', author: { kind: 'agent', name: '' }, state: 'pending', title: 'raise the menu bar', why: 'it misread',
  against: { ref: 'live', version: 1 }, base_version: 1, stale: false, conflict: null, places: ['menu', 'scenario'],
  verify: { checked: 12, identified: 12, changed: 1, proven: true, why_not: null }, unattributed: [], changes: [bar, setting],
}

const mounted: { unmount(): void }[] = []
async function make() {
  const pinia = createPinia()
  setActivePinia(pinia)
  const run = useRun()
  run.doc = structuredClone(toy) as unknown as UiRun
  const review = useReview()
  await review.enter(1)
  const w = mount(InspectorBody, { attachTo: document.body, global: { plugins: [pinia, i18n, PrimeVue] } })
  mounted.push(w)
  await flushPromises()
  return { w, review, run, ins: useInspector() }
}

beforeEach(() => {
  i18n.global.locale.value = 'en'
  vi.spyOn(api, 'draftChanges').mockResolvedValue(doc)
  vi.spyOn(api, 'verify').mockResolvedValue({})
  vi.spyOn(api, 'drafts').mockResolvedValue([])
  vi.spyOn(api, 'versions').mockResolvedValue([])
})
afterEach(() => {
  for (const w of mounted.splice(0)) w.unmount()
  useReview().leave()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('the inspector while reviewing', () => {
  it('a file of the scenario\'s own code: its lines as they are written, and the whole of it in the reader', async () => {
    const file = ch({
      n: 1, kind: 'new', scope: 'code', lane: null, path: 'nodes/next_move.py', place: 'Its own code',
      files: [{ path: 'nodes/next_move.py', kind: 'new' }],
      summary: { key: 'change.code.new', args: {}, text: 'New file of its own code', consequence: null },
      raw: { path: 'nodes/next_move.py', lines: [['+', 'def run(self):'], ['+', '    return 1']], truncated: false }, hits: [],
    })
    const gone = ch({ ...file, n: 2, kind: 'removed', path: 'nodes/old.py', raw: { path: 'nodes/old.py', lines: [['-', 'x']], truncated: false } })
    vi.mocked(api.draftChanges).mockResolvedValue({ ...doc, changes: [file, gone] })
    vi.spyOn(api, 'scenarioCode').mockResolvedValue({ files: [{ path: 'nodes/a.py', text: 'a' }, { path: 'nodes/next_move.py', text: 'def run(self):\n    return 1\n' }], nodes: [] })
    const { w, review } = await make()
    review.go(0)
    await flushPromises()
    expect(w.find('.ic-where').text()).toMatch(/Its own code nodes\/next_move\.py$/)
    // and it is not one of the templates
    expect(w.find('.ic-files').exists()).toBe(false)
    expect(w.findAll('.ic-raw .pl').map((x) => x.element.textContent)).toEqual(['+ def run(self):', '+     return 1'])
    await w.find('[data-a="code"]').trigger('click')
    await flushPromises()
    expect(api.scenarioCode).toHaveBeenLastCalledWith('toy', 'draft/1')
    expect(useCode().shown).toMatchObject({ ref: 'draft/1', file: 'nodes/next_move.py' })
    // on to the next change: that is on the canvas, or in the list, not behind this file
    review.go(1)
    await flushPromises()
    expect(useCode().shown).toBeNull()
    // a removed file is not in the draft to be read
    expect(w.find('[data-a="code"]').exists()).toBe(false)
  })
  it('before the first change: the title, the reason and where to start', async () => {
    const { w, ins } = await make()
    expect(w.text()).toContain('raise the menu bar')
    expect(w.text()).toContain('Reason: it misread')
    expect(ins.head).toMatchObject({ title: 'Review draft 1', sub: '2 changes in all' })
    expect(w.findAll('.ic-row')).toHaveLength(2)
  })

  it('a change: place, sentence, before → after, the raw diff and the steps it changes', async () => {
    const { w, review, run, ins } = await make()
    review.next()
    await flushPromises()
    const card = w.find('.ic-card')
    expect(card.find('.ic-kind').text()).toBe('Changed')
    expect(card.find('.ic-where').text()).toContain('state "menu" · recognition')
    expect(card.find('.ic-say').text()).toBe('Image visible in state "menu": Match bar (none) → 0.9')
    expect(card.find('.ic-ba del').text()).toBe('(none)')
    expect(card.find('.ic-ba ins').text()).toBe('0.9')
    expect(card.findAll('.ic-raw > div').map((d) => [d.classes()[0], d.text()])).toEqual([
      ['ctx', 'states.menu.identify[0]'],
      ['ctx', 'h: 60'],
      ['pl', '+ threshold: 0.9'],
    ])
    expect(ins.head.sub).toBe('Change 1/2 · state "menu" · recognition')
    // a hit step jumps the timeline there
    const hit = card.find('[data-seq="2"]')
    expect(hit.text()).toBe('#2')
    await hit.trigger('click')
    expect(run.steps[run.index].seq).toBe(2)
  })

  it('a change with no node says so; every row of all changes jumps to it', async () => {
    const { w, review } = await make()
    await w.findAll('.ic-row')[1].trigger('click')
    await flushPromises()
    expect(review.at).toBe(1)
    expect(w.find('.ic-where').text()).toContain("Used by the whole script, no node for it. The mark at the canvas's lower left points here")
    // a scenario setting cannot have changed a recorded frame
    expect(w.find('.ic-card').text()).toContain('Affects only later steps. The recorded frames stay the same')
    expect(w.findAll('.ic-row')[1].classes()).toContain('on')
  })

  it('a change of several fields labels each pair; its path and the template files it reads are named', async () => {
    const two = ch({
      n: 1, state: 'menu', place: 'menu', path: 'states.menu.identify[0]',
      fields: [{ name: 'a', label: 'Bar', before: 1, after: 2 }, { name: 'b', label: 'Region', before: 'x', after: 'y' }],
      files: [{ path: 'templates/ok.png', kind: 'changed' }, { path: 'templates/no.png', kind: 'new' }], hits: [],
    })
    vi.mocked(api.draftChanges).mockResolvedValue({ ...doc, changes: [two] })
    const { w, review } = await make()
    review.next()
    await flushPromises()
    expect(w.findAll('.ic-ba .ic-fl').map((x) => x.text())).toEqual(['Bar', 'Region'])
    expect(w.find('.ic-path').text()).toBe('states.menu.identify[0]')
    expect(w.find('.ic-files').text()).toBe('Templates used: templates/ok.png, templates/no.png')
    expect(w.find('.ic-card').text()).toContain('No decision on the kept frames is affected')
  })

  it('hits: the total, up to 4 steps of this run, and how many are elsewhere', async () => {
    const many = { ...bar, hits: [2, 3, 4, 5, 6].map((seq) => ({ frame: 'f', run: 'toy-0001', seq })).concat([{ frame: 'g', run: 'other', seq: 1 }]) }
    vi.mocked(api.draftChanges).mockResolvedValue({ ...doc, changes: [many] })
    const { w, review, run } = await make()
    const reachable = many.hits.filter((h) => h.run === 'toy-0001' && run.steps.some((s) => s.seq === h.seq)).length
    review.next()
    await flushPromises()
    const row = w.find('.ic-vf.chg')
    expect(row.text()).toContain('In the kept frames, 6 decide differently:')
    expect(row.findAll('.ic-step')).toHaveLength(Math.min(4, reachable))
    expect(row.text()).toContain(`(${6 - reachable} more in other runs or incidents, not reachable from here)`)
  })

  it('while the scenario waits to be trusted, verify is greyed and does nothing', async () => {
    vi.mocked(api.draftChanges).mockResolvedValue({ ...doc, changes: [{ ...bar, hits: null }] })
    const { w, review } = await make()
    useConnection().status = [{ id: 'toy', trusted: false } as ScenarioStatus]
    review.go(0)
    await flushPromises()
    const b = w.find('.ic-card [data-a="verify"]')
    expect(b.attributes('aria-disabled')).toBe('true')
    await b.trigger('click')
    expect(api.verify).not.toHaveBeenCalled()
  })
  it('a change never verified has verify, which shows the draft verifying', async () => {
    vi.mocked(api.draftChanges).mockResolvedValue({ ...doc, verify: { ...doc.verify! }, changes: [{ ...bar, hits: null }] })
    let done: () => void = () => {}
    vi.mocked(api.verify).mockImplementation(() => new Promise((r) => (done = () => r({}))))
    const { w, review } = await make()
    review.next()
    await flushPromises()
    expect(w.find('.ic-card .ic-vf').text()).toContain('Not verified yet')
    await w.find('[data-a="verify"]').trigger('click')
    await flushPromises()
    expect(api.verify).toHaveBeenCalledWith('toy', 1)
    expect(w.find('.ic-card [data-a="verifying"]').text()).toBe('Verifying… (only recorded frames are replayed)')
    expect(w.find('.ic-card [data-a="verifying"]').attributes('role')).toBe('status')
    expect(w.find('.ic-card [data-a="verifying"] .ls-ring').exists()).toBe(true)
    done()
    await flushPromises()
    expect(w.find('[data-a="verifying"]').exists()).toBe(false)
  })

  it('the footer names decisions no change explains, and an unverified draft says so', async () => {
    vi.mocked(api.draftChanges).mockResolvedValue({ ...doc, unattributed: [{ frame: 'a', run: 'toy-0001', seq: 1 }, { frame: 'b', run: 'toy-0001', seq: 3 }] })
    const { w } = await make()
    expect(w.find('[data-a="foot"]').text()).toBe('On the 12 kept frames, 1 decision changes')
    expect(w.find('[data-a="unattributed"]').text()).toBe('2 more frames decide differently, caused by no change')
  })

  it('while reviewing, the inspector close tip says the review goes on', async () => {
    const { review } = await make()
    useLayout().inspectorOpen = true
    const p = mount(InspectorPane, { attachTo: document.body, global: { plugins: [i18n, PrimeVue] } })
    mounted.push(p)
    await flushPromises()
    const x = p.find('.ih-close')
    ;(x.element as HTMLElement).focus()
    await flushPromises()
    expect(document.querySelector('[role="tooltip"]')?.textContent).toContain('the review goes on')
    review.leave()
  })
})
