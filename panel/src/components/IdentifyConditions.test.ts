import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import PrimeVue from 'primevue/config'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import { api } from '../api/client'
import type { TemplateMark, UiNode, UiRun } from '../api/contract'
import { i18n } from '../i18n'
import { useInspector } from '../stores/inspector'
import { useRun } from '../stores/run'
import { useTemplateMarks } from '../stores/templateMarks'
import IdentifyConditions from './IdentifyConditions.vue'
import InspectorState from './InspectorState.vue'

const mark = (id: string, p: Partial<TemplateMark> = {}): TemplateMark => ({
  id, label: 'should_match', frame: `mark/toy/x/${id}`, origin: 'run/toy-0001/f', box: [10, 20, 30, 40], source: 'agent',
  from: { kind: 'agent', handoff: 3, draft: null }, at: new Date().toISOString(), score: 0.95, bar: 0.9,
  archived: false, archived_at: null, relabelled_at: null, ...p,
})
const match = (template: string, params: Record<string, unknown> = {}): UiNode => ({ node: 'core.match', params: { template, ...params }, template, as: null, irreversible: false })
const other: UiNode = { node: 'core.classify', params: { name: 'kind' }, template: null, as: null, irreversible: false }

const mounted: { unmount(): void }[] = []
function setup(marks: Record<string, TemplateMark[]>) {
  const pinia = createPinia()
  setActivePinia(pinia)
  useRun().doc = structuredClone(toy) as unknown as UiRun
  vi.spyOn(api, 'marks').mockImplementation(async (_s, tp) => marks[tp] ?? [])
  vi.spyOn(api, 'changeMark').mockResolvedValue({ ok: true })
  return { plugins: [pinia, i18n, PrimeVue] }
}
async function make(nodes: UiNode[], marks: Record<string, TemplateMark[]>) {
  const w = mount(IdentifyConditions, { props: { nodes }, attachTo: document.body, global: setup(marks) })
  mounted.push(w)
  await flushPromises()
  return w
}
const openRows = (w: { findAll(s: string): { classes(): string[] }[] }) => w.findAll('.ru').map((r) => r.classes().includes('open'))

beforeEach(() => {
  i18n.global.locale.value = 'en'
})
afterEach(() => {
  while (mounted.length) mounted.pop()!.unmount()
  vi.restoreAllMocks()
})

describe('IdentifyConditions', () => {
  it('each condition is a row with its count and dot; the one with a wrong mark opens by itself', async () => {
    const w = await make([match('a'), match('b', { expect: 'absent' }), match('c'), other], {
      a: [mark('a1'), mark('a2', { archived: true, score: 0 })],
      b: [mark('b1'), mark('b2', { score: 0 })],
    })
    expect(w.findAll('.ru-name').map((x) => x.text())).toEqual(['match · a', 'match · b absent', 'match · c', 'classify · kind'])
    expect(w.findAll('.ru-verdict').map((x) => x.text())).toEqual(['1 mark', '2 marks', '0 marks'])
    expect(w.findAll('.rh > .dot').map((d) => d.classes().filter((c) => c !== 'dot'))).toEqual([['c-true'], ['idm-bad'], [], []])
    expect(openRows(w)).toEqual([false, true, false, false])
    // opened by itself: at once, no motion; a click moves
    expect(w.classes()).toContain('still')
    // no second heading inside, and a condition with no template has nothing to open
    expect(w.find('.sec').exists()).toBe(false)
    expect(w.findAll('button.rh')).toHaveLength(3)
  })

  it('the only condition opens; several with nothing wrong stay folded', async () => {
    expect(openRows(await make([match('a')], {}))).toEqual([true])
    expect(openRows(await make([match('a'), match('b')], { a: [mark('a1')] }))).toEqual([false, false])
  })

  it("the condition's own bar decides, and a mark with no score is not said to be right", async () => {
    const w = await make([match('a', { threshold: 0.97 }), match('b')], { a: [mark('a1')], b: [mark('b1', { score: null })] })
    expect(w.findAll('.rh > .dot').map((d) => d.classes().filter((c) => c !== 'dot'))).toEqual([['idm-bad'], []])
  })

  it('one open at a time; folding a row puts the viewer back; a change does not open it again', async () => {
    const w = await make([match('a'), match('b')], { a: [mark('a1')], b: [mark('b1', { score: 0 })] })
    const store = useTemplateMarks()
    await w.find('[data-mark-id="b1"]').trigger('click')
    expect(store.picked).toEqual({ template: 'b', id: 'b1' })
    await w.find('[data-a="identify-0"]').trigger('click')
    expect(openRows(w)).toEqual([true, false])
    expect(w.classes()).not.toContain('still')
    expect(store.picked).toBeNull()
    await w.find('[data-a="identify-0"]').trigger('click')
    expect(openRows(w)).toEqual([false, false])
    store.archive('b', 'b1')
    await flushPromises()
    store.restore('b', 'b1')
    await flushPromises()
    expect(openRows(w)).toEqual([false, false])
  })

  it("in a state's details a picked mark shows its own frame; opening a rule's evidence goes back to the step", async () => {
    const w = mount(InspectorState, { props: { sid: 'menu' }, attachTo: document.body, global: setup({ menu_marker: [mark('m1', { score: 0 })] }) })
    mounted.push(w)
    await flushPromises()
    const viewer = () => w.findComponent({ name: 'FrameViewer' }).props() as { frameRef: string | null; boxes: { tone: string }[] }
    const step = viewer().frameRef
    await w.find('[data-mark-id="m1"]').trigger('click')
    expect(viewer().frameRef).toBe('mark/toy/x/m1')
    expect(viewer().boxes.map((b) => b.tone)).toEqual(['no'])
    useInspector().evidence = 0
    await flushPromises()
    expect(viewer().frameRef).toBe(step)
  })
})
