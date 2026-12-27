import { createPinia, setActivePinia } from 'pinia'
import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import { api } from '../api/client'
import type { HandoffBody, InboxItem, UiRun } from '../api/contract'
import { i18n } from '../i18n'
import { useAgent } from './agent'
import { useConnection } from './connection'
import { useInbox } from './inbox'
import { useMarks } from './marks'
import { useRun } from './run'
import { useToasts } from './toasts'

vi.mock('../composables/markShot', async (orig) => ({
  ...(await orig<typeof import('../composables/markShot')>()),
  thumbOf: vi.fn(async () => null),
}))
const PNG = 'data:image/png;base64,iVBORw0KGgo='

export function item(id: number, state: InboxItem['state'], more: Partial<InboxItem> = {}): InboxItem {
  return {
    id, kind: 'handoff', state, added: '2026-12-23T10:00:00', scenario: 'toy', incident: null, returned: null,
    note: `words ${id}`, marks: [], context: null, pics: [], made: null, made_in: null, made_kept: false,
    replaces: null, follows: null, replaced_by: null, ...more,
  }
}

function setup(items: InboxItem[]) {
  setActivePinia(createPinia())
  const run = useRun()
  run.doc = structuredClone(toy) as unknown as UiRun
  run.index = 0
  useConnection().state = 'online'
  const calls: string[] = []
  const sent: HandoffBody[] = []
  let list = items
  vi.spyOn(api, 'inbox').mockImplementation(async () => {
    calls.push('inbox')
    const waiting = list.filter((x) => x.state === 'new' || x.state === 'read')
    return { items: list, waiting: waiting.length, unread: waiting.filter((x) => x.state === 'new').length, listening: false }
  })
  vi.spyOn(api, 'withdrawItem').mockImplementation(async (id) => {
    calls.push(`withdraw ${id}`)
    list = list.map((x) => (x.id === id ? { ...x, state: 'withdrawn' } : x))
    return { ok: true }
  })
  vi.spyOn(api, 'unwithdrawItem').mockImplementation(async (id) => {
    calls.push(`unwithdraw ${id}`)
    return { ok: true }
  })
  vi.spyOn(api, 'undoSend').mockImplementation(async (id) => {
    calls.push(`undo ${id}`)
    return { ok: true }
  })
  vi.spyOn(api, 'inboxPicData').mockImplementation(async () => PNG)
  vi.spyOn(api, 'keepFrames').mockImplementation(async (refs) => ({ kept: refs.length }))
  vi.spyOn(api, 'handoff').mockImplementation(async (b) => {
    sent.push(b)
    return b.rewrites === 3 ? { id: 9, replaces: 3 } : { id: 9 }
  })
  return { ib: useInbox(), calls, sent, toasts: useToasts(), set: (x: InboxItem[]) => (list = x) }
}

beforeEach(() => {
  i18n.global.locale.value = 'en'
})
afterEach(() => vi.restoreAllMocks())

describe('useInbox', () => {
  it('waiting first, then newest first', async () => {
    const { ib } = setup([item(5, 'read'), item(4, 'new'), item(6, 'ended'), item(2, 'drafted')])
    await ib.refresh()
    expect(ib.waiting.map((x) => x.id)).toEqual([5, 4])
    expect(ib.rest.map((x) => x.id)).toEqual([6, 2])
    expect(ib.count).toBe(2)
  })

  it('withdraw and its undo', async () => {
    const { ib, calls, toasts } = setup([item(4, 'read')])
    await ib.refresh()
    await ib.withdraw(4)
    expect(calls).toContain('withdraw 4')
    expect(ib.items[0].state).toBe('withdrawn')
    const toast = toasts.latest!
    expect(toast.text).toBe('#4 withdrawn')
    expect(toast.label).toBe('Undo')
    toasts.act(toast.n)
    await flushPromises()
    expect(calls).toContain('unwithdraw 4')
  })

  it('an inbox bus item rereads the list, and the snapshot says who listens', async () => {
    const { ib, calls, set } = setup([item(4, 'new')])
    const conn = useConnection()
    ib.start()
    conn.receive({ type: 'snapshot', status: [], pending: 0, live: {}, inbox: { waiting: 1, unread: 1, listening: true } })
    expect(ib.listening).toBe(true)
    await flushPromises()
    set([item(5, 'new'), item(4, 'read')])
    conn.receive({ type: 'inbox', waiting: 2, unread: 1, new: 5, listening: false })
    await flushPromises()
    expect(calls.filter((c) => c === 'inbox').length).toBeGreaterThanOrEqual(2)
    expect(ib.items.map((x) => x.id)).toEqual([5, 4])
    expect(ib.listening).toBe(false)
    expect(ib.count).toBe(2)
  })

  it('rewrite sets the composer aside and brings it back', async () => {
    const frame = 'run/toy-0001/aaaaaaaaaaaaaaa2'
    const target = { kind: 'frame', frame, box: [0, 0, 640, 360], whole: true, step: 2 }
    const { ib } = setup([item(3, 'read', {
      note: '@image1 look here', pics: [1],
      context: { marks: [{ n: 1, target, text: 'look here', address: 'x' }] },
    })])
    await ib.refresh()
    const agent = useAgent()
    const marks = useMarks()
    agent.text = 'my own words'
    await ib.rewrite(3)
    expect(ib.rewriting?.id).toBe(3)
    expect(ib.view).toBe('compose')
    expect(agent.text).toBe('@image1 look here')
    expect(marks.kept.map((m) => [m.n, m.target, m.thumb])).toEqual([[1, target, PNG]])
    expect(api.keepFrames).toHaveBeenCalledWith([frame])
    ib.cancelRewrite()
    expect(agent.text).toBe('my own words')
    expect(marks.kept).toEqual([])
    expect(ib.rewriting).toBeNull()
    expect([ib.view, ib.openId]).toEqual(['item', 3])
  })

  it('a rewritten mark keeps the address it was sent with: the run it was made on, not the one on screen', async () => {
    const step = { kind: 'step', seq: 2, name: '#2' }
    const line = { kind: 'dom', ref: 'log:4:a', name: 'a line' }
    const node = { kind: 'node', ref: { kind: 'state', id: 'menu' }, name: 'menu' }
    const { ib, sent } = setup([item(3, 'read', {
      note: '@image1 @image2 @image3 look',
      context: {
        scenario: { id: 'toy', version: 1 }, run: { id: 'toy-0000' },
        marks: [
          { n: 1, target: step, text: '', address: 'get_step("toy-0000", 2)' },
          { n: 2, target: line, text: '', address: 'get_step("toy-0000", 4)' },
          { n: 3, target: node, text: 'look', address: 'states.old' },
        ],
      },
    })])
    await ib.refresh()
    await ib.rewrite(3)
    await useAgent().send()
    const marks = sent[0].context!.marks as { address: string }[]
    // a part of the scenario on screen is found where it is now
    expect(marks.map((m) => m.address)).toEqual(['get_step("toy-0000", 2)', 'get_step("toy-0000", 4)', 'states.menu'])
    expect(sent[0].prompt).not.toContain('get_step("toy-0001", 2)')
  })

  it('a rewrite send carries rewrites and its toast undo calls undoSend', async () => {
    const { ib, sent, calls, toasts } = setup([item(3, 'new')])
    await ib.refresh()
    const agent = useAgent()
    agent.text = 'kept aside'
    await ib.rewrite(3)
    agent.text = 'better words'
    await agent.send()
    expect(sent[0].rewrites).toBe(3)
    expect(toasts.latest!.text).toBe('Handed to the agent, in place of #3')
    expect(agent.text).toBe('kept aside')
    expect(ib.rewriting).toBeNull()
    toasts.act(toasts.latest!.n)
    await flushPromises()
    expect(calls).toContain('undo 9')
    // back as the rewrite of #3, the words set aside kept apart (not glued to it)
    expect(ib.rewriting?.id).toBe(3)
    expect(agent.text).toBe('better words')
    expect(agent.open).toBe(true)
    ib.cancelRewrite()
    expect(agent.text).toBe('kept aside')
  })

  it('a rewrite of an ended item sends the usual toast', async () => {
    const { ib, sent, toasts } = setup([item(4, 'ended')])
    await ib.refresh()
    await ib.rewrite(4)
    useAgent().text = 'again'
    await useAgent().send()
    expect(sent[0].rewrites).toBe(4)
    expect(toasts.latest!.text).toBe(i18n.global.t('ag.sent'))
  })

  it("cancel's toast undo reopens the rewrite with what was typed", async () => {
    const { ib, toasts } = setup([item(4, 'read')])
    await ib.refresh()
    const agent = useAgent()
    await ib.rewrite(4)
    agent.text = 'half typed'
    ib.cancelRewrite()
    expect(toasts.latest!.text).toBe('#4 not sent again')
    toasts.act(toasts.latest!.n)
    await flushPromises()
    expect(ib.rewriting?.id).toBe(4)
    expect(agent.text).toBe('half typed')
  })
})

describe('only the scenario on screen', () => {
  afterEach(() => localStorage.clear())
  const mixed = () => [
    item(9, 'new'), item(8, 'new', { scenario: 'other' }), item(7, 'read', { scenario: null }), item(6, 'new', { scenario: 'third' }),
    item(5, 'ended'), item(4, 'drafted', { scenario: 'other' }), item(3, 'withdrawn', { scenario: null }),
  ]

  it('filters the list only: its own items and those of no scenario, the others counted, and how many of them wait', async () => {
    const { ib } = setup(mixed())
    await ib.refresh()
    expect(ib.onlyHere).toBe(false)
    expect(ib.shownWaiting.map((x) => x.id)).toEqual([9, 8, 7, 6])
    expect(ib.elsewhere).toBe(0)
    ib.onlyHere = true
    expect(ib.shownWaiting.map((x) => x.id)).toEqual([9, 7])
    expect(ib.shownRest.map((x) => x.id)).toEqual([5, 3])
    expect([ib.elsewhere, ib.elsewhereWaiting]).toEqual([3, 2])
    // nothing about the items changes, and the count is every scenario's
    expect(ib.items).toHaveLength(7)
    expect(ib.count).toBe(4)
  })

  it('another scenario on screen filters to that one', async () => {
    const { ib } = setup(mixed())
    await ib.refresh()
    ib.onlyHere = true
    useRun().doc!.scenario.id = 'other'
    expect(ib.shownWaiting.map((x) => x.id)).toEqual([8, 7])
    expect(ib.shownRest.map((x) => x.id)).toEqual([4, 3])
    expect([ib.elsewhere, ib.elsewhereWaiting]).toEqual([3, 2])
  })

  it('is remembered on this computer', async () => {
    const { ib } = setup([])
    ib.onlyHere = true
    await flushPromises()
    expect(localStorage.getItem('plm.inboxOnlyHere')).toBe('true')
    setActivePinia(createPinia())
    expect(useInbox().onlyHere).toBe(true)
  })
})
