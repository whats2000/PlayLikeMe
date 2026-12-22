import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import { api } from '../api/client'
import type { TemplateMark, UiRun } from '../api/contract'
import { i18n } from '../i18n'
import { useConnection } from './connection'
import { useRun } from './run'
import { TOAST_MS, useToasts } from './toasts'
import { holds, useTemplateMarks } from './templateMarks'

const mark = (id: string, p: Partial<TemplateMark> = {}): TemplateMark => ({
  id, label: 'should_match', frame: `mark/toy/go/${id}`, origin: 'run/toy-0001/f', box: [1, 2, 3, 4], source: 'author',
  from: { kind: 'handoff', handoff: 3, draft: null }, at: '2026-12-20T10:00:00', score: 0.95, bar: 0.9,
  archived: false, archived_at: null, relabelled_at: null, ...p,
})

let calls: string[]
let engine: TemplateMark[]

beforeEach(() => {
  i18n.global.locale.value = 'en'
  setActivePinia(createPinia())
  useRun().doc = structuredClone(toy) as unknown as UiRun
  vi.useFakeTimers()
  calls = []
  engine = [mark('a'), mark('b', { label: 'look_alike', score: 0.5 }), mark('c', { archived: true, archived_at: 'x' })]
  vi.spyOn(api, 'marks').mockImplementation(async (id, t) => {
    calls.push(`marks ${id} ${t}`)
    return structuredClone(engine)
  })
  vi.spyOn(api, 'changeMark').mockImplementation(async (id, t, m, c) => {
    calls.push(`change ${id} ${t} ${m} ${JSON.stringify(c)}`)
    return { ok: true }
  })
  vi.spyOn(api, 'deleteMark').mockImplementation(async (id, t, m) => {
    calls.push(`delete ${id} ${t} ${m}`)
    engine = engine.filter((x) => x.id !== m)
    return { ok: true }
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const ids = (s: ReturnType<typeof useTemplateMarks>) => s.list('go')?.map((m) => `${m.id}${m.archived ? '*' : ''}`)

describe('holds', () => {
  it('a should-match mark holds at or over the bar, a look-alike under it', () => {
    expect(holds(mark('a', { score: 0.9 }), 0.9)).toBe(true)
    expect(holds(mark('a', { score: 0.89 }), 0.9)).toBe(false)
    expect(holds(mark('a', { label: 'look_alike', score: 0.89 }), 0.9)).toBe(true)
    expect(holds(mark('a', { label: 'look_alike', score: 0.9 }), 0.9)).toBe(false)
    expect(holds(mark('a', { score: null }), 0.9)).toBeNull()
    expect(holds(mark('a'), null)).toBeNull()
  })
})

describe('template marks', () => {
  it('reads the list each time it is asked, keyed by the scenario', async () => {
    const s = useTemplateMarks()
    expect(s.list('go')).toBeNull()
    await s.load('go')
    expect(ids(s)).toEqual(['a', 'b', 'c*'])
    engine = [mark('a')]
    await s.load('go')
    expect(ids(s)).toEqual(['a'])
    expect(calls).toEqual(['marks toy go', 'marks toy go'])
  })

  it('reads a loaded list again when the engine says its marks changed, and no other', async () => {
    const s = useTemplateMarks()
    await s.load('go')
    engine = [mark('a'), mark('b', { label: 'look_alike', score: 0.5 }),
      mark('c', { label: 'look_alike', from: { kind: 'sent_back', handoff: null, draft: 7 } })]
    const conn = useConnection()
    conn.receive({ type: 'marks', scenario: 'toy', template: 'go' })
    await vi.runAllTimersAsync()
    expect(ids(s)).toEqual(['a', 'b', 'c'])
    expect(s.find('go', 'c')).toMatchObject({ label: 'look_alike', from: { kind: 'sent_back', draft: 7 } })
    conn.receive({ type: 'marks', scenario: 'other', template: 'go' })
    conn.receive({ type: 'marks', scenario: 'toy', template: 'never-read' })
    await vi.runAllTimersAsync()
    expect(calls).toEqual(['marks toy go', 'marks toy go'])
  })

  it('relabels at once and sends it', async () => {
    const s = useTemplateMarks()
    await s.load('go')
    s.relabel('go', 'a', 'look_alike')
    expect(s.find('go', 'a')?.label).toBe('look_alike')
    s.relabel('go', 'a', 'look_alike')
    expect(calls.filter((c) => c.startsWith('change'))).toEqual(['change toy go a {"label":"look_alike"}'])
  })

  it('archives with a toast whose undo takes it back', async () => {
    const s = useTemplateMarks()
    const toasts = useToasts()
    await s.load('go')
    s.pick('go', 'a')
    s.archive('go', 'a')
    expect(ids(s)).toEqual(['a*', 'b', 'c*'])
    expect(s.picked).toBeNull()
    expect(toasts.latest?.text).toBe('Mark archived')
    toasts.act(toasts.latest!.n)
    expect(ids(s)).toEqual(['a', 'b', 'c*'])
    expect(calls.slice(1)).toEqual(['change toy go a {"archived":true}', 'change toy go a {"archived":false}'])
  })

  it('a refused change is put back and said', async () => {
    const s = useTemplateMarks()
    await s.load('go')
    vi.mocked(api.changeMark).mockRejectedValueOnce(new Error('no mark a'))
    s.archive('go', 'a')
    await vi.advanceTimersByTimeAsync(0)
    expect(s.find('go', 'a')?.archived).toBe(false)
    expect(useToasts().items.map((x) => x.text)).toContain('Could not change the mark: no mark a')
  })

  it('deletes only from the archive, and only when the toast has gone', async () => {
    const s = useTemplateMarks()
    await s.load('go')
    s.remove('go', 'a')   // not archived: nothing
    expect(ids(s)).toEqual(['a', 'b', 'c*'])
    s.remove('go', 'c')
    expect(ids(s)).toEqual(['a', 'b'])
    expect(useToasts().latest?.text).toBe('Mark deleted')
    expect(calls.some((c) => c.startsWith('delete'))).toBe(false)
    await vi.advanceTimersByTimeAsync(TOAST_MS + 10)
    expect(calls.filter((c) => c.startsWith('delete'))).toEqual(['delete toy go c'])
    expect(ids(s)).toEqual(['a', 'b'])
    expect(s.deleting.size).toBe(0)
  })

  it('undoing a delete brings the mark back where it was and deletes nothing', async () => {
    const s = useTemplateMarks()
    const toasts = useToasts()
    await s.load('go')
    s.archive('go', 'a')
    s.remove('go', 'a')
    expect(ids(s)).toEqual(['b', 'c*'])
    toasts.act(toasts.latest!.n)
    expect(ids(s)).toEqual(['a*', 'b', 'c*'])
    await vi.advanceTimersByTimeAsync(TOAST_MS + 10)
    expect(calls.some((c) => c.startsWith('delete'))).toBe(false)
  })

  it('a pick is toggled by the same mark and cleared by null', () => {
    const s = useTemplateMarks()
    s.pick('go', 'a')
    expect(s.picked).toEqual({ template: 'go', id: 'a' })
    s.pick('go', 'b')
    expect(s.picked).toEqual({ template: 'go', id: 'b' })
    s.pick('go', 'b')
    expect(s.picked).toBeNull()
    s.pick('go', 'a')
    s.pick('go', null)
    expect(s.picked).toBeNull()
  })
})
