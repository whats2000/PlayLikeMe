// A draft is sent back from the agent's composer: the same field, keys and marks as any handoff.
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import toy from '../api/__fixtures__/toy-run.json'
import { api } from '../api/client'
import type { DraftSummary, UiRun } from '../api/contract'
import { i18n } from '../i18n'
import { useAgent } from '../stores/agent'
import { useConnection } from '../stores/connection'
import { useInbox } from '../stores/inbox'
import { useMarks } from '../stores/marks'
import { useRun } from '../stores/run'
import { useToasts } from '../stores/toasts'
import { useVersions } from '../stores/versions'
import AgentComposer from './AgentComposer.vue'

const PNG = 'data:image/png;base64,iVBORw0KGgo='
vi.mock('../composables/markShot', async (orig) => ({
  ...(await orig<typeof import('../composables/markShot')>()),
  thumbOf: vi.fn(async () => PNG),
  shotScale: vi.fn(() => 1),
}))

const draft = (n: number, state: DraftSummary['state']): DraftSummary =>
  ({ n, ref: `draft/${n}`, author: { kind: 'agent', name: '' }, reason: 'r', incident: null, base_version: 1, state, verify: null, reject: null }) as DraftSummary

let list: DraftSummary[]
const mounted: { unmount(): void }[] = []
async function make() {
  sessionStorage.clear()
  const pinia = createPinia()
  setActivePinia(pinia)
  useRun().doc = structuredClone(toy) as unknown as UiRun
  useRun().index = 0
  useConnection().state = 'online'
  mounted.push(mount(AgentComposer, { attachTo: document.body, global: { plugins: [pinia, i18n, PrimeVue] } }))
  await useVersions().refresh()
  return { ib: useInbox(), agent: useAgent(), versions: useVersions(), toasts: useToasts() }
}
const box = () => document.querySelector<HTMLElement>('.ag')
const field = () => box()!.querySelector<HTMLElement>('[data-field]')!
const send = () => box()!.querySelector<HTMLButtonElement>('[data-a="send"]')!
const key = (k: string, o: KeyboardEventInit = {}) => field().dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...o }))
async function settled() {
  await flushPromises()
  await nextTick()
  await flushPromises()
}

beforeEach(() => {
  i18n.global.locale.value = 'en'
  list = [draft(1, 'pending'), draft(2, 'pending')]
  vi.spyOn(api, 'drafts').mockImplementation(async () => list)
  vi.spyOn(api, 'versions').mockResolvedValue([])
  vi.spyOn(api, 'inbox').mockResolvedValue({ items: [], waiting: 0, unread: 0, listening: false })
  vi.spyOn(api, 'handoff').mockResolvedValue({ id: 3 })
  vi.spyOn(api, 'reject').mockImplementation(async (_s, n) => {
    list = list.map((d) => (d.n === n ? { ...d, state: 'rejected' } : d))
    return { ok: true }
  })
  vi.spyOn(api, 'restore').mockImplementation(async (_s, n) => {
    list = list.map((d) => (d.n === n ? { ...d, state: 'pending' } : d))
    return { ok: true }
  })
})
afterEach(() => {
  for (const w of mounted.splice(0)) w.unmount()
  document.body.innerHTML = ''
  sessionStorage.clear()
  vi.restoreAllMocks()
})

describe('sending a draft back from the composer', () => {
  it('says which draft and why it asks; Enter writes a line, Ctrl+Enter sends it back with nothing said', async () => {
    const { ib, agent } = await make()
    ib.returnDraft(1)
    await settled()
    expect(box()!.querySelector('[data-returning]')!.textContent).toBe('Sending draft 1 back')
    expect(field().querySelector('[data-placeholder]')!.getAttribute('data-placeholder')).toBe('Why? (optional, the agent reads it)')
    expect(document.activeElement).toBe(field())
    expect(send().textContent!.trim()).toBe('Send back')
    expect(send().disabled).toBe(false)
    key('Enter')
    await settled()
    expect(api.reject).not.toHaveBeenCalled()
    agent.text = ''
    key('Enter', { ctrlKey: true })
    await settled()
    expect(vi.mocked(api.reject).mock.calls[0].slice(0, 3)).toEqual(['toy', 1, ''])
    expect(api.handoff).not.toHaveBeenCalled()
    expect([ib.returning, agent.open]).toEqual([null, false])
  })

  it('the words, the marks with their pictures and the text of the preview go; the composer\'s own words come back', async () => {
    const { ib, agent } = await make()
    agent.text = 'my own'
    ib.returnDraft(1)
    await settled()
    expect(agent.text).toBe('')
    useMarks().pick({ kind: 'dom', ref: 'status', name: 'status' })
    await settled()
    agent.text = `${agent.text.trimEnd()} is wrong`
    await settled()
    const shown = agent.preview
    expect(shown).toContain('Sends draft #1 back')
    await agent.send()
    await settled()
    const [, n, note, sent] = vi.mocked(api.reject).mock.calls[0]
    expect([n, note]).toEqual([1, '@image1 is wrong'])
    expect(sent!.prompt).toBe(shown)
    expect(sent!.pictures).toEqual([{ n: 1, png: 'iVBORw0KGgo=' }])
    expect((sent!.context as { marks: unknown[]; returns: unknown }).marks).toHaveLength(1)
    expect((sent!.context as { returns: unknown }).returns).toEqual({ draft: 1 })
    expect([agent.text, useMarks().kept.length]).toEqual(['my own', 0])
  })

  it('the toast takes the draft back and the words with it', async () => {
    const { ib, agent, toasts } = await make()
    ib.returnDraft(1)
    agent.text = 'too slow'
    await agent.send()
    await settled()
    const last = toasts.items.at(-1)!
    await last.undo!()
    await settled()
    expect(list[0].state).toBe('pending')
    expect([ib.returning?.n, agent.text, agent.open]).toEqual([1, 'too slow', true])
  })

  it('with the version list open the toast keeps it open; the words wait for the trash', async () => {
    const { ib, agent, versions, toasts } = await make()
    ib.returnDraft(1)
    agent.text = 'too slow'
    await agent.send()
    versions.listOpen = true
    await toasts.items.at(-1)!.undo!()
    await settled()
    expect([list[0].state, agent.open]).toEqual(['pending', false])
    ib.returnDraft(1)
    await settled()
    expect([agent.open, agent.text]).toEqual([true, 'too slow'])
  })

  it('Esc keeps the draft and gives the composer back; its toast brings what was typed back', async () => {
    const { ib, agent, toasts } = await make()
    agent.text = 'my own'
    ib.returnDraft(1)
    await settled()
    agent.text = 'half'
    await settled()
    key('Escape')
    await settled()
    expect([ib.returning, agent.text, agent.open]).toEqual([null, 'my own', false])
    expect(api.reject).not.toHaveBeenCalled()
    toasts.items.at(-1)!.undo!()
    expect([ib.returning?.n, agent.text]).toEqual([1, 'half'])
  })

  it('refused, the words stay', async () => {
    const { ib, agent } = await make()
    vi.mocked(api.reject).mockRejectedValueOnce(new Error('no'))
    ib.returnDraft(1)
    agent.text = 'too slow'
    await agent.send()
    expect([ib.returning?.n, agent.text, agent.open, agent.sending]).toEqual([1, 'too slow', true, false])
  })

  it('folded with nothing written it ends; with words × keeps it', async () => {
    const { ib, agent } = await make()
    ib.returnDraft(1)
    await settled()
    agent.open = false
    await settled()
    expect(ib.returning).toBeNull()
    ib.returnDraft(1)
    agent.text = 'too slow'
    await settled()
    agent.open = false
    await settled()
    expect(ib.returning?.n).toBe(1)
  })

  it('a draft that leaves the list some other way ends it', async () => {
    const { ib, agent, versions } = await make()
    agent.text = 'my own'
    ib.returnDraft(1)
    agent.text = 'too slow'
    list = [draft(1, 'live'), draft(2, 'pending')]
    await versions.refresh()
    await settled()
    expect([ib.returning, agent.text, agent.open]).toEqual([null, 'my own', false])
  })

  it('another run of the scenario keeps it, and each run keeps its own words; another scenario ends it', async () => {
    const { ib, agent } = await make()
    const run = useRun()
    const one = run.doc!
    agent.text = 'own of one'
    ib.returnDraft(1)
    agent.text = 'too slow'
    run.doc = { ...one, runs: [...one.runs, 'toy-9999'], run: { ...one.run!, id: 'toy-9999' } }
    expect([ib.returning?.n, agent.text, ib.aside?.text]).toEqual([1, 'too slow', ''])
    run.doc = { ...one, runs: [...one.runs, 'toy-9999'] }
    expect([ib.returning?.n, agent.text, ib.aside?.text]).toEqual([1, 'too slow', 'own of one'])
    run.doc = { ...one, scenario: { ...one.scenario, id: 'other' } }
    expect([ib.returning, agent.text]).toEqual([null, ''])
    run.doc = one
    expect(agent.text).toBe('own of one')
  })

  it('a reload keeps it, and what was set aside', async () => {
    const { ib, agent } = await make()
    agent.text = 'my own'
    ib.returnDraft(1)
    agent.text = 'too slow'
    await settled()
    const pinia = createPinia()
    setActivePinia(pinia)
    useRun().doc = structuredClone(toy) as unknown as UiRun
    expect([useAgent().text, useInbox().returning?.n]).toEqual(['too slow', 1])
    useInbox().cancelReturn()
    expect(useAgent().text).toBe('my own')
  })
})
