import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import { api } from '../api/client'
import type { TemplateMark, UiRun } from '../api/contract'
import { handleEscape } from '../domain/escStack'
import { i18n } from '../i18n'
import { useConnection } from '../stores/connection'
import { useRun } from '../stores/run'
import { useTemplateMarks } from '../stores/templateMarks'
import TemplateMarks from './TemplateMarks.vue'

const mark = (id: string, p: Partial<TemplateMark> = {}): TemplateMark => ({
  id, label: 'should_match', frame: `mark/toy/go/${id}`, origin: 'run/toy-0001/f', box: [10, 20, 30, 40], source: 'author',
  from: { kind: 'handoff', handoff: 3, draft: null }, at: new Date(Date.now() - 5 * 3600_000).toISOString(), score: 0.95, bar: 0.9,
  archived: false, archived_at: null, relabelled_at: null, ...p,
})

const mounted: { unmount(): void }[] = []
async function make(list: TemplateMark[], bar: number | null = null) {
  const pinia = createPinia()
  setActivePinia(pinia)
  useRun().doc = structuredClone(toy) as unknown as UiRun
  vi.spyOn(api, 'marks').mockResolvedValue(list)
  vi.spyOn(api, 'changeMark').mockResolvedValue({ ok: true })
  const w = mount(TemplateMarks, { props: { template: 'go', bar }, attachTo: document.body, global: { plugins: [pinia, i18n, PrimeVue] } })
  mounted.push(w)
  await flushPromises()
  return { w, store: useTemplateMarks() }
}

beforeEach(() => {
  i18n.global.locale.value = 'en'
})
afterEach(() => {
  while (mounted.length) mounted.pop()!.unmount()
  vi.restoreAllMocks()
})

describe('TemplateMarks', () => {
  it('names the template and counts the marks not archived', async () => {
    const { w } = await make([mark('a'), mark('b', { archived: true })])
    expect(w.find('.sec').text()).toBe('Marks · go 1')
    expect(w.findAll('.tm-list .tm-row')).toHaveLength(1)
    expect(w.find('[data-a="marks-archived"]').text()).toBe('Archived 1')
    expect(w.find('[data-a="marks-archived"]').attributes('aria-expanded')).toBe('false')
  })

  it('a row: the box cut from its own frame, the label, where from and when, the score with its dot', async () => {
    const { w } = await make([mark('a'), mark('b', { label: 'look_alike', score: 0.93, from: { kind: 'sent_back', handoff: null, draft: 4 } }), mark('c', { score: null, from: { kind: 'author', handoff: null, draft: null } })])
    const rows = w.findAll('.tm-list .tm-row')
    expect(rows[0]!.find('.tm-pic').attributes('style')).toContain('/frames/mark/toy/go/a?box=10,20,30,40&max=96')
    expect(rows[0]!.find('.tm-lab').text()).toBe('Should match')
    expect(rows[0]!.find('.tm-from').text()).toBe('Handoff · 5 hr. ago')
    expect(rows[0]!.find('.tm-score').text()).toBe('0.95')
    expect(rows[0]!.find('.tm-score').attributes('data-holds')).toBe('true')
    expect(rows[1]!.find('.tm-from').text()).toMatch(/^Sent back · draft 4/)
    // a look-alike over the bar: the live version would take it for the real one
    expect(rows[1]!.find('.tm-score').attributes('data-holds')).toBe('false')
    expect(rows[1]!.find('.dot').classes()).toContain('tm-bad')
    expect(rows[2]!.find('.tm-from').text()).toMatch(/^Marked by you/)
    expect(rows[2]!.find('.tm-score').text()).toBe('—')
  })

  it("the node's own bar decides the dot", async () => {
    const { w } = await make([mark('a', { score: 0.85 })], 0.8)
    expect(w.find('.tm-score').attributes('data-holds')).toBe('true')
  })

  it('a click picks the row for the viewer; again, or Esc, goes back', async () => {
    const { w, store } = await make([mark('a'), mark('b')])
    await w.find('[data-mark-id="a"]').trigger('click')
    expect(store.picked).toEqual({ template: 'go', id: 'a' })
    expect(w.find('[data-mark-id="a"]').attributes('aria-pressed')).toBe('true')
    await w.find('[data-mark-id="a"]').trigger('click')
    expect(store.picked).toBeNull()
    await w.find('[data-mark-id="b"]').trigger('keydown', { key: 'Enter' })
    expect(store.picked?.id).toBe('b')
    expect(handleEscape()).toBe(true)
    expect(store.picked).toBeNull()
  })

  it('the archive button archives without picking the row', async () => {
    const { w, store } = await make([mark('a')])
    await w.find('[data-a="archive-a"]').trigger('click')
    expect(store.picked).toBeNull()
    expect(store.find('go', 'a')?.archived).toBe(true)
    expect(api.changeMark).toHaveBeenCalledWith('toy', 'go', 'a', { archived: true })
  })

  it('the label menu relabels and ticks the current label', async () => {
    const { w, store } = await make([mark('a')])
    await w.find('[data-a="label-a"]').trigger('click')
    await flushPromises()
    const items = document.querySelectorAll('.tm-menu .jm-item')
    expect([...items].map((x) => x.textContent?.trim())).toEqual(['✓Should match', 'Look-alike'])
    ;(items[1] as HTMLElement).click()
    await flushPromises()
    expect(store.find('go', 'a')?.label).toBe('look_alike')
  })

  it('with no marks, it says how they come', async () => {
    const { w } = await make([])
    expect(w.find('.tm-empty').classes()).toContain('on')
    expect(w.find('.tm-empty').text()).toContain('Point at a place when you write to the agent, and it keeps what is useful here')
    expect(w.find('.tm-full').classes()).not.toContain('on')
  })

  it('the archived rows take back and delete', async () => {
    const { w, store } = await make([mark('a', { archived: true })])
    await w.find('[data-a="marks-archived"]').trigger('click')
    expect(w.find('.tm-aw').classes()).toContain('open')
    await w.find('[data-a="restore-a"]').trigger('click')
    expect(store.find('go', 'a')?.archived).toBe(false)
    store.archive('go', 'a')
    await flushPromises()
    await w.find('[data-a="delete-a"]').trigger('click')
    expect(store.list('go')).toEqual([])
  })
  it('the dot\'s tip says only whether the template gets the box right', async () => {
    const { w } = await make([mark('a'), mark('b', { score: 0.5 }), mark('c', { score: null })])
    const tipOf = async (i: number) => {
      w.findAll('.tm-list .tm-score')[i]!.element.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }))
      await new Promise((r) => setTimeout(r, 500))
      const tip = document.querySelector('[role="tooltip"]')?.textContent ?? ''
      w.findAll('.tm-list .tm-score')[i]!.element.dispatchEvent(new MouseEvent('pointerout', { bubbles: true }))
      await new Promise((r) => setTimeout(r, 300))
      return tip
    }
    expect(await tipOf(0)).toBe('The template gets this one right')
    expect(await tipOf(1)).toBe('The template gets this one wrong')
    expect(await tipOf(2)).toBe('This box could not be scored')
  })

  it('an archived box marked again comes back into the list by itself, with its new label and source', async () => {
    const { w } = await make([mark('a'), mark('b', { archived: true, archived_at: 'x' })])
    expect(w.findAll('.tm-list .tm-row')).toHaveLength(1)
    vi.mocked(api.marks).mockResolvedValue([mark('a'),
      mark('b', { label: 'look_alike', from: { kind: 'sent_back', handoff: null, draft: 4 } })])
    useConnection().receive({ type: 'marks', scenario: 'toy', template: 'go' })
    await flushPromises()
    const rows = w.findAll('.tm-list .tm-row')
    expect(rows).toHaveLength(2)
    expect(rows[1]!.text()).toContain('Look-alike')
    expect(rows[1]!.text()).toContain('Sent back · draft 4')
    expect(w.findAll('.tm-ab .tm-row')).toHaveLength(0)
  })
})
