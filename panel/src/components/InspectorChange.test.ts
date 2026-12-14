import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import { api } from '../api/client'
import type { DraftChange, DraftChanges, UiRun } from '../api/contract'
import { i18n } from '../i18n'
import { useInspector } from '../stores/inspector'
import { useReview } from '../stores/review'
import { useRun } from '../stores/run'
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
  against: { ref: 'live', version: 1 }, base_version: 1, stale: false, places: ['menu', 'scenario'],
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
})
afterEach(() => {
  for (const w of mounted.splice(0)) w.unmount()
  useReview().leave()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('the inspector while reviewing', () => {
  it('before the first change: the title, the reason and where to start', async () => {
    const { w, ins } = await make()
    expect(w.text()).toContain('raise the menu bar')
    expect(w.text()).toContain('Reason: it misread')
    expect(ins.head).toMatchObject({ title: 'Review draft 1', sub: '2 changes' })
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
    expect(w.find('.ic-card').text()).toContain('Scenario settings: used by the whole script; no node for it')
    expect(w.find('.ic-card').text()).toContain('No step of this run is affected')
    expect(w.findAll('.ic-row')[1].classes()).toContain('on')
  })
})
