import { createTestingPinia } from '@pinia/testing'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import toy from '../api/__fixtures__/toy-run.json'
import { api } from '../api/client'
import type { UiRun } from '../api/contract'
import { useConnection } from './connection'
import { frameStateAt } from '../domain/frameRanges'
import { useRun } from './run'
import { useToasts } from './toasts'

const doc = (): UiRun => structuredClone(toy) as unknown as UiRun

beforeEach(() => {
  createTestingPinia({ createSpy: vi.fn, stubActions: false })
})
afterEach(() => vi.restoreAllMocks())

describe('run store', () => {
  it('reread replaces the scenario and versions but keeps the run, the step and following', async () => {
    const uiRun = vi.spyOn(api, 'uiRun').mockResolvedValue(doc())
    const r = useRun()
    await r.load('toy', 'toy-0001')
    r.select(3)
    const run = r.doc!.run
    const next = doc()
    next.versions.live = 2
    uiRun.mockResolvedValue(next)
    await r.reread()
    expect(uiRun).toHaveBeenLastCalledWith('toy', 'toy-0001', 900_000)
    expect(r.doc!.versions.live).toBe(2)
    expect(r.doc!.scenario).toBe(next.scenario)
    expect(r.doc!.run).toBe(run)
    expect(r.index).toBe(3)
    expect(r.follow).toBe(false)
  })

  it('another version went live: what is live is read in place of a run that is over; one going on stays', async () => {
    const uiRun = vi.spyOn(api, 'uiRun').mockResolvedValue(doc())
    const r = useRun()
    await r.load('toy', 'toy-0001')
    const set = (status: string) => (r.doc = { ...r.doc!, run: { ...r.doc!.run!, status: status as never } })
    set('running')
    await r.versionMoved()
    expect(uiRun).toHaveBeenLastCalledWith('toy', 'toy-0001', 900_000)
    expect(r.doc!.run?.id).toBe('toy-0001')
    set('stopped')
    const next = { ...doc(), run: null }
    uiRun.mockResolvedValue(next)
    await r.versionMoved()
    expect(uiRun.mock.lastCall!.slice(0, 2)).toEqual(['toy', undefined])
    expect(r.doc!.run).toBeNull()
    // taken back: the run of the version live again is on screen again
    uiRun.mockResolvedValue(doc())
    await r.versionMoved()
    expect(r.doc!.run?.id).toBe('toy-0001')
  })

  it('re-reads asked while one is in flight wait for it and read once more, never two at once', async () => {
    const uiRun = vi.spyOn(api, 'uiRun').mockResolvedValue(doc())
    const r = useRun()
    await r.load('toy', 'toy-0001')
    uiRun.mockClear()
    const answers: ((d: UiRun) => void)[] = []
    uiRun.mockImplementation(() => new Promise<UiRun>((res) => answers.push(res)))
    const a = r.reread()
    const b = r.reread()
    const c = r.reread()
    expect(uiRun).toHaveBeenCalledTimes(1)
    const first = doc()
    first.versions.live = 4
    answers[0](first)
    await vi.waitFor(() => expect(uiRun).toHaveBeenCalledTimes(2))
    const second = doc()
    second.versions.live = 5
    answers[1](second)
    await Promise.all([a, b, c])
    expect(uiRun).toHaveBeenCalledTimes(2)
    expect(r.doc!.versions.live).toBe(5)
  })

  it('load reads the run and stands on its last step, following', async () => {
    const uiRun = vi.spyOn(api, 'uiRun').mockResolvedValue(doc())
    const r = useRun()
    await r.load('toy', 'toy-0001')
    expect(uiRun).toHaveBeenCalledWith('toy', 'toy-0001', 900_000)
    expect(r.doc?.run?.id).toBe('toy-0001')
    expect(r.index).toBe(7)
    expect(r.follow).toBe(true)
  })

  it('a slower earlier load does not overwrite a later one', async () => {
    let first!: (d: UiRun) => void
    const other = doc()
    other.run!.id = 'toy-0002'
    vi.spyOn(api, 'uiRun')
      .mockImplementationOnce(() => new Promise((res) => { first = res }))
      .mockResolvedValueOnce(other)
    const r = useRun()
    const a = r.load('toy', 'toy-0001')
    await r.load('toy', 'toy-0002')
    first(doc())
    await a
    expect(r.doc?.run?.id).toBe('toy-0002')
  })

  it('select, step, home, end and goLive move the index; only the ends follow', () => {
    const r = useRun()
    r.doc = doc()
    r.index = 7
    r.select(3)
    expect([r.index, r.follow]).toEqual([3, false])
    r.step(1)
    expect(r.index).toBe(4)
    r.step(-10)
    expect(r.index).toBe(0)
    r.step(99)
    expect([r.index, r.follow]).toEqual([7, false])
    r.home()
    expect([r.index, r.follow]).toEqual([0, false])
    r.end()
    expect([r.index, r.follow]).toEqual([7, true])
    r.select(2)
    r.goLive()
    expect([r.index, r.follow]).toEqual([7, true])
  })

  it('a run hosted elsewhere than the one viewed: past, and goLive loads it', async () => {
    const uiRun = vi.spyOn(api, 'uiRun').mockResolvedValue(doc())
    const r = useRun()
    r.doc = doc()
    r.end()
    expect(r.hostedRun).toBeNull()
    expect(r.past).toBe(false)
    useConnection().status = [{ id: 'toy', run: 'toy-0003', run_status: 'held' } as never]
    expect(r.hostedRun).toBe('toy-0003')
    expect(r.elsewhere).toBe(true)
    expect(r.past).toBe(true)
    r.goLive()
    expect(uiRun).toHaveBeenCalledWith('toy', 'toy-0003', 900_000)
    useConnection().status = [{ id: 'toy', run: 'toy-0001', run_status: 'running' } as never]
    expect(r.elsewhere).toBe(false)
    useConnection().status = [{ id: 'toy', run: 'toy-0003', run_status: 'stopped' } as never]
    expect(r.hostedRun).toBeNull()
  })

  it('step rules fetched once and cached', async () => {
    const step = vi.spyOn(api, 'step').mockResolvedValue([])
    const r = useRun()
    r.doc = doc()
    expect(r.doc.run!.steps[5].rules).toBeNull()
    const [a, b] = await Promise.all([r.rulesAt(5), r.rulesAt(5)])
    expect(await r.rulesAt(5)).toEqual([])
    expect(a).toEqual([])
    expect(b).toEqual([])
    expect(step).toHaveBeenCalledTimes(1)
    expect(step).toHaveBeenCalledWith('toy-0001', 5)
  })

  it('rules the document carries are served without a fetch', async () => {
    const step = vi.spyOn(api, 'step')
    const r = useRun()
    r.doc = doc()
    expect(await r.rulesAt(0)).toBe(r.doc.run!.steps[0].rules)
    expect(step).not.toHaveBeenCalled()
  })

  it('a failed rules fetch answers null and is tried again later', async () => {
    const step = vi.spyOn(api, 'step').mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([])
    const r = useRun()
    r.doc = doc()
    expect(await r.rulesAt(5)).toBeNull()
    expect(await r.rulesAt(5)).toEqual([])
    expect(step).toHaveBeenCalledTimes(2)
  })

  it('stepItem appends a live step and the index follows the tail', () => {
    const r = useRun()
    r.doc = doc()
    r.index = 7
    r.follow = true
    r.stepItem({ type: 'step', scenario: 'toy', run: 'toy-0001', seq: 7, state: 'menu', status: 'running', fired: ['start'], swapped: false })
    const steps = r.doc.run!.steps
    expect(steps).toHaveLength(9)
    expect(steps[8]).toMatchObject({ seq: 7, state: 'menu', status: 'running', fired: ['start'], frame: null, rules: null })
    expect(r.index).toBe(8)
    // the new step keeps the state of the last range
    expect(r.doc.run!.frame_ranges.at(-1)).toEqual([0, 8, true])
  })

  it('heldItem keeps what a hold saw last beside the step, never as its frame', async () => {
    vi.spyOn(api, 'uiRun').mockResolvedValue(doc())
    const r = useRun()
    await r.load('toy', 'toy-0001')
    const last = r.steps[r.last]
    r.heldItem({ type: 'held', scenario: 'toy', run: 'other', seq: last.seq, frame: 'run/other/x' })
    expect(r.steps[r.last].held).toBeUndefined()
    r.heldItem({ type: 'held', scenario: 'toy', run: 'toy-0001', seq: last.seq, frame: 'run/toy-0001/x' })
    expect(r.steps[r.last]).toMatchObject({ held: 'run/toy-0001/x', frame: last.frame })
  })

  it('stepItem keeps what the step did; an older daemon does not tell', () => {
    const r = useRun()
    r.doc = doc()
    const acts = [{ event: 'start', index: 0, kind: 'click', at: [10, 20] }]
    const item = { type: 'step', scenario: 'toy', run: 'toy-0001', state: 'menu', status: 'running', fired: ['start'], swapped: false }
    r.stepItem({ ...item, seq: 7, acts, would: null })
    r.stepItem({ ...item, seq: 8, acts: [], would: acts })
    r.stepItem({ ...item, seq: 9 })
    expect(r.doc.run!.steps.slice(-3).map((s) => [s.acts, s.would])).toEqual([[acts, null], [[], acts], [null, null]])
  })

  it('stepItem takes the time and frame the daemon logged; a framed step starts a kept range', () => {
    const r = useRun()
    const d = doc()
    d.run!.frame_ranges = [[0, 7, false]]
    r.doc = d
    r.stepItem({ type: 'step', scenario: 'toy', run: 'toy-0001', seq: 7, t_ms: 800, state: 'menu', status: 'running', fired: [], swapped: false, frame: 'run/toy-0001/abc' })
    r.stepItem({ type: 'step', scenario: 'toy', run: 'toy-0001', seq: 8, t_ms: 900, state: 'menu', status: 'running', fired: [], swapped: false, frame: null })
    const steps = r.doc!.run!.steps
    expect(steps.slice(8).map((s) => [s.t_ms, s.frame])).toEqual([[800, 'run/toy-0001/abc'], [900, null]])
    expect(r.doc!.run!.frame_ranges).toEqual([[0, 7, false], [8, 9, true]])
  })

  it('an older daemon sends no time: the step lands just after the last one', () => {
    const r = useRun()
    r.doc = doc()
    r.stepItem({ type: 'step', scenario: 'toy', run: 'toy-0001', seq: 7, state: 'menu', status: 'running', fired: [], swapped: false })
    expect(r.doc!.run!.steps[8].t_ms).toBe(701)
  })

  it('stepItem leaves a looked-back index alone and ignores other runs and repeats', () => {
    const r = useRun()
    r.doc = doc()
    r.select(2)
    r.stepItem({ type: 'step', scenario: 'toy', run: 'toy-0001', seq: 7, state: 'menu', status: 'running', fired: [], swapped: false })
    expect(r.index).toBe(2)
    r.stepItem({ type: 'step', scenario: 'toy', run: 'toy-0001', seq: 7, state: 'menu', status: 'running', fired: [], swapped: false })
    r.stepItem({ type: 'step', scenario: 'toy', run: 'toy-0009', seq: 8, state: 'menu', status: 'running', fired: [], swapped: false })
    expect(r.doc.run!.steps).toHaveLength(9)
  })

  it('start loads the query run, else the first scenario and its latest run', async () => {
    const uiRun = vi.spyOn(api, 'uiRun').mockResolvedValue(doc())
    vi.spyOn(api, 'status').mockResolvedValue([{ id: 'toy' } as never])
    const r = useRun()
    await r.start('?scenario=toy&run=toy-0001')
    expect(uiRun).toHaveBeenLastCalledWith('toy', 'toy-0001', 900_000)
    await r.start('')
    expect(uiRun).toHaveBeenLastCalledWith('toy', 'latest', 900_000)
  })

  it('start goes back to the scenario picked last, if the daemon still has it', async () => {
    const uiRun = vi.spyOn(api, 'uiRun').mockResolvedValue(doc())
    vi.spyOn(api, 'status').mockResolvedValue([{ id: 'toy' } as never, { id: 'other' } as never])
    const r = useRun()
    localStorage.setItem('plm.scenario', 'other')
    await r.start('')
    expect(uiRun).toHaveBeenLastCalledWith('other', 'latest', 900_000)
    localStorage.setItem('plm.scenario', 'gone')
    await r.start('')
    expect(uiRun).toHaveBeenLastCalledWith('toy', 'latest', 900_000)
    localStorage.removeItem('plm.scenario')
  })

  it('runItem swaps in the new status and reason, as a new object so readers notice', async () => {
    vi.spyOn(api, 'uiRun').mockResolvedValue(doc())
    const r = useRun()
    await r.load('toy', 'toy-0001')
    const before = r.doc!.run
    r.runItem({ type: 'run', scenario: 'toy', run: 'toy-0001', status: 'held', reason: 'by the author' })
    expect(r.doc!.run).not.toBe(before)
    expect(r.doc!.run).toMatchObject({ status: 'held', reason: 'by the author' })
    expect(r.doc!.run!.steps).toBe(before!.steps)
    const now = r.doc!.run
    r.runItem({ type: 'run', scenario: 'toy', run: 'toy-0009', status: 'stopped', reason: '' })
    expect(r.doc!.run).toBe(now)
  })

  it('runItem keeps the reasons in every language, and drops them with the next item that has none', async () => {
    vi.spyOn(api, 'uiRun').mockResolvedValue(doc())
    const r = useRun()
    await r.load('toy', 'toy-0001')
    const reasons = { en: 'a', 'zh-TW': 'b', 'zh-CN': 'c', ja: 'd' }
    r.runItem({ type: 'run', scenario: 'toy', run: 'toy-0001', status: 'yielded', reason: 'a', reasons })
    expect(r.doc!.run).toMatchObject({ status: 'yielded', reason: 'a', reasons })
    r.runItem({ type: 'run', scenario: 'toy', run: 'toy-0001', status: 'running', reason: '' })
    expect(r.doc!.run!.reasons).toBeNull()
  })
})

/** the toy run while it was still going: its first five steps, running */
function running(): UiRun {
  const d = doc()
  d.run!.steps = d.run!.steps.slice(0, 5)
  d.run!.frame_ranges = [[0, 4, true]]
  d.run!.status = 'running'
  d.run!.reason = null
  // its incident, on step 6, is still to come
  d.run!.incidents = []
  return d
}
const snapshot = { type: 'snapshot', status: [{ id: 'toy', run: null, run_status: null }], pending: 0, live: {} }

describe('run store re-sync (reconnect, gap)', () => {
  beforeEach(() => {
    vi.spyOn(api, 'health').mockResolvedValue({ version: '0.1.0', disk_version: '0.1.0' } as never)
  })

  it('a snapshot after a close re-reads the viewed run: its end, its missed steps, the step kept', async () => {
    const uiRun = vi.spyOn(api, 'uiRun').mockResolvedValue(running())
    const r = useRun()
    const conn = useConnection()
    await r.load('toy', 'toy-0001')
    r.select(2)
    uiRun.mockResolvedValue(doc())
    conn.receive(snapshot)
    await vi.waitFor(() => expect(r.doc!.run!.status).toBe('stopped'))
    expect(uiRun).toHaveBeenLastCalledWith('toy', 'toy-0001', 900_000)
    expect(r.doc!.run!.reason).toBe('stopped by the author')
    expect(r.steps.length).toBe(8)
    expect(r.doc!.run!.frame_ranges).toEqual([[0, 7, true]])
    expect(r.index).toBe(2)
    expect(r.follow).toBe(false)
  })

  it('the first snapshot re-reads too: steps taken after the load read, before the socket listened, are shown', async () => {
    const uiRun = vi.spyOn(api, 'uiRun').mockResolvedValue(running())
    const r = useRun()
    const conn = useConnection()
    await r.load('toy', 'toy-0001')
    expect(r.steps.length).toBe(5)
    uiRun.mockResolvedValue(doc())
    conn.receive(snapshot)
    await vi.waitFor(() => expect(r.steps.length).toBe(8))
    expect(uiRun).toHaveBeenCalledTimes(2)
  })

  it('a snapshot while the first load is out re-reads once that load lands', async () => {
    let answer!: (d: UiRun) => void
    const uiRun = vi.spyOn(api, 'uiRun').mockImplementationOnce(() => new Promise<UiRun>((res) => (answer = res)))
    const r = useRun()
    const conn = useConnection()
    const p = r.load('toy', 'toy-0001')
    conn.receive(snapshot)
    uiRun.mockResolvedValue(doc())
    answer(running())
    await p
    await vi.waitFor(() => expect(r.steps.length).toBe(8))
    expect(uiRun).toHaveBeenCalledTimes(2)
  })

  /** a snapshot that says of the toy scenario's versions what `d` does */
  const sameVersions = (d: UiRun, over = {}) => {
    const { live, going_live, pinned } = d.versions
    return { ...snapshot, live: { toy: { live, going_live, pinned, ...over } } }
  }

  it('the first snapshot does not read a stopped run again: it can have no more steps', async () => {
    const uiRun = vi.spyOn(api, 'uiRun').mockResolvedValue(doc())
    const r = useRun()
    const conn = useConnection()
    await r.load('toy', 'toy-0001')
    conn.receive(sameVersions(doc()))
    await new Promise((res) => setTimeout(res, 0))
    expect(uiRun).toHaveBeenCalledTimes(1)
    // a later one follows a lost connection: anything may have changed
    conn.receive(sameVersions(doc()))
    await vi.waitFor(() => expect(uiRun).toHaveBeenCalledTimes(2))
  })

  it('nor when it comes while the load is out', async () => {
    let answer!: (d: UiRun) => void
    const uiRun = vi.spyOn(api, 'uiRun').mockImplementationOnce(() => new Promise<UiRun>((res) => (answer = res)))
    const r = useRun()
    const conn = useConnection()
    const p = r.load('toy', 'toy-0001')
    conn.receive(sameVersions(doc()))
    answer(doc())
    await p
    await new Promise((res) => setTimeout(res, 0))
    expect(uiRun).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['a running run', () => running(), {}],
    ['a run that is not known to have stopped', () => ((d) => ((d.run!.status = null), d))(doc()), {}],
    ['a version that went live since the read', () => doc(), { live: 99 }],
  ])('the first snapshot still reads again: %s', async (_name, make, over) => {
    const uiRun = vi.spyOn(api, 'uiRun').mockImplementation(async () => make())
    const r = useRun()
    const conn = useConnection()
    await r.load('toy', 'toy-0001')
    conn.receive(sameVersions(make(), over))
    await vi.waitFor(() => expect(uiRun).toHaveBeenCalledTimes(2))
  })

  it('a gap while the load is out is read again, whatever the first snapshot said', async () => {
    let answer!: (d: UiRun) => void
    const uiRun = vi.spyOn(api, 'uiRun').mockImplementationOnce(() => new Promise<UiRun>((res) => (answer = res)))
    const r = useRun()
    const conn = useConnection()
    const p = r.load('toy', 'toy-0001')
    conn.receive(sameVersions(doc()))
    conn.receive({ type: 'gap' })
    uiRun.mockResolvedValue(doc())
    answer(doc())
    await p
    await vi.waitFor(() => expect(uiRun).toHaveBeenCalledTimes(2))
  })

  it('a gap re-reads the viewed run; following stays on the tail', async () => {
    const uiRun = vi.spyOn(api, 'uiRun').mockResolvedValue(running())
    const r = useRun()
    const conn = useConnection()
    await r.load('toy', 'toy-0001')
    expect(r.index).toBe(4)
    uiRun.mockResolvedValue(doc())
    conn.receive({ type: 'gap', dropped: 3 })
    await vi.waitFor(() => expect(r.steps.length).toBe(8))
    expect(r.index).toBe(7)
    expect(r.follow).toBe(true)
    expect(r.doc!.run!.status).toBe('stopped')
  })

  it('steps and a status that arrive while the re-read is out are kept', async () => {
    const uiRun = vi.spyOn(api, 'uiRun').mockResolvedValue(running())
    const r = useRun()
    const conn = useConnection()
    await r.load('toy', 'toy-0001')
    const short = running()
    short.run!.steps = short.run!.steps.slice(0, 3)
    short.run!.frame_ranges = [[0, 2, true]]
    let answer!: (d: UiRun) => void
    uiRun.mockImplementation(() => new Promise<UiRun>((res) => (answer = res)))
    conn.receive({ type: 'gap', dropped: 1 })
    r.stepItem({ type: 'step', run: 'toy-0001', seq: 5, state: null, frame: null })
    r.runItem({ type: 'run', run: 'toy-0001', status: 'held', reason: 'by the author' })
    answer(short)
    await vi.waitFor(() => expect(uiRun).toHaveBeenCalledTimes(2))
    await Promise.resolve()
    await vi.waitFor(() => expect(r.steps.map((s) => s.seq)).toEqual([0, 1, 2, 3, 4, 5]))
    expect(r.doc!.run!.frame_ranges).toEqual([[0, 5, true]])
    expect(r.doc!.run!.status).toBe('held')
    expect(r.index).toBe(5)
  })

  it('a re-read of another run, or after a load, is dropped', async () => {
    const uiRun = vi.spyOn(api, 'uiRun').mockResolvedValue(running())
    const r = useRun()
    const conn = useConnection()
    await r.load('toy', 'toy-0001')
    const other = doc()
    other.run!.id = 'toy-0002'
    uiRun.mockResolvedValue(other)
    conn.receive({ type: 'gap', dropped: 1 })
    await vi.waitFor(() => expect(uiRun).toHaveBeenCalledTimes(2))
    await new Promise((res) => setTimeout(res, 0))
    expect(r.doc!.run!.id).toBe('toy-0001')
    expect(r.steps.length).toBe(5)
  })
})

describe('switching to another run', () => {
  it('is said from the call until it is read; the run shown stays meanwhile; a failure ends it', async () => {
    const uiRun = vi.spyOn(api, 'uiRun').mockResolvedValue(doc())
    const r = useRun()
    const first = r.load('toy', 'toy-0001')
    // nothing on screen yet: the page is opening, not switching
    expect(r.switching).toBeNull()
    await first
    let answer!: (d: UiRun) => void
    uiRun.mockImplementation(() => new Promise<UiRun>((res) => (answer = res)))
    const going = r.load('toy', 'toy-0002')
    expect(r.switching).toEqual({ scenario: 'toy', run: 'toy-0002' })
    expect(r.doc!.run!.id).toBe('toy-0001')
    const d = doc()
    d.run!.id = 'toy-0002'
    answer(d)
    await going
    expect([r.switching, r.doc!.run!.id]).toEqual([null, 'toy-0002'])
    uiRun.mockRejectedValue(new Error('gone'))
    await r.load('toy', 'toy-0003')
    expect([r.switching, r.doc!.run!.id]).toEqual([null, 'toy-0002'])
    // the same run read afresh is no switch
    uiRun.mockReturnValue(new Promise(() => {}))
    void r.load('toy', 'toy-0002')
    expect(r.switching).toBeNull()
  })
})

describe('run store load failures', () => {
  beforeEach(() => {
    vi.spyOn(api, 'health').mockResolvedValue({ version: '0.1.0', disk_version: '0.1.0' } as never)
  })

  it('a failed first load is said with a retry, and tried again on the next snapshot', async () => {
    const uiRun = vi.spyOn(api, 'uiRun').mockRejectedValueOnce(new Error('500 boom'))
    const r = useRun()
    const conn = useConnection()
    const toasts = useToasts()
    await r.start('?scenario=toy&run=toy-0001')
    expect(r.doc).toBeNull()
    expect(toasts.latest?.text).toContain('500 boom')
    expect(toasts.latest?.undo).toBeTypeOf('function')
    uiRun.mockResolvedValue(doc())
    conn.receive(snapshot)
    await vi.waitFor(() => expect(r.doc?.run?.id).toBe('toy-0001'))
    expect(uiRun).toHaveBeenLastCalledWith('toy', 'toy-0001', 900_000)
    expect(r.error).toBeNull()
  })

  it('the retry on the toast loads again', async () => {
    const uiRun = vi.spyOn(api, 'uiRun').mockRejectedValueOnce(new Error('500 boom'))
    const r = useRun()
    const toasts = useToasts()
    await r.load('toy', 'toy-0001')
    uiRun.mockResolvedValue(doc())
    toasts.latest!.undo!()
    await vi.waitFor(() => expect(r.doc?.run?.id).toBe('toy-0001'))
  })

  it('a failed status read at start is said too', async () => {
    vi.spyOn(api, 'status').mockRejectedValueOnce(new Error('offline'))
    const r = useRun()
    await r.start('')
    expect(useToasts().latest?.text).toContain('offline')
  })

  it('a failed pick keeps the run shown and says it could not be loaded', async () => {
    const uiRun = vi.spyOn(api, 'uiRun').mockResolvedValue(doc())
    const r = useRun()
    const conn = useConnection()
    await r.load('toy', 'toy-0001')
    uiRun.mockRejectedValueOnce(new Error('gone'))
    await r.load('toy', 'toy-0002')
    expect(r.doc!.run!.id).toBe('toy-0001')
    expect(useToasts().latest?.text).toContain('gone')
    uiRun.mockClear()
    conn.receive(snapshot)
    conn.receive(snapshot)
    await new Promise((res) => setTimeout(res, 0))
    // the run shown is re-read; the failed pick is not retried behind the author's back
    expect(uiRun.mock.calls.every((c) => c[1] === 'toy-0001')).toBe(true)
  })
})

describe('run store load failure notice', () => {
  beforeEach(() => {
    vi.spyOn(api, 'health').mockResolvedValue({ version: '0.1.0', disk_version: '0.1.0' } as never)
  })

  it('stays until dismissed, and a load that then succeeds takes it away', async () => {
    const uiRun = vi.spyOn(api, 'uiRun').mockRejectedValueOnce(new Error('500 boom'))
    const r = useRun()
    const toasts = useToasts()
    await r.load('toy', 'toy-0001')
    expect(toasts.latest).toMatchObject({ stay: true })
    uiRun.mockResolvedValue(doc())
    await r.load('toy', 'toy-0001')
    expect(toasts.latest).toBeNull()
  })

  it('a later toast is not taken away by the load that resolves an earlier failure', async () => {
    const uiRun = vi.spyOn(api, 'uiRun').mockRejectedValueOnce(new Error('500 boom'))
    const r = useRun()
    const toasts = useToasts()
    await r.load('toy', 'toy-0001')
    toasts.show('Draft sent back')
    uiRun.mockResolvedValue(doc())
    await r.load('toy', 'toy-0001')
    expect(toasts.latest?.text).toBe('Draft sent back')
  })
})

describe('the scenario the health tooltip names', () => {
  it('is the viewed one, not the first the daemon lists', async () => {
    vi.spyOn(api, 'health').mockResolvedValue({ version: '0.1.0', disk_version: '0.1.0' } as never)
    const r = useRun()
    const conn = useConnection()
    const lv = (live: number) => ({ live, going_live: null, pinned: null })
    conn.receive({ type: 'snapshot', status: [{ id: 'first' }, { id: 'toy' }], pending: 0, live: { first: lv(9), toy: lv(3) } })
    expect(conn.versions.scenario).toBeNull()
    vi.spyOn(api, 'uiRun').mockResolvedValue(doc())
    await r.load('toy', 'toy-0001')
    await nextTick()
    expect(conn.versions.scenario).toBe(3)
  })
})

describe('frames the daemon thinned', () => {
  beforeEach(() => {
    vi.spyOn(api, 'health').mockResolvedValue({ version: '0.1.0', disk_version: '0.1.0' } as never)
  })

  it('a live frame that will not load is read again, and its step then says cleared', async () => {
    const uiRun = vi.spyOn(api, 'uiRun').mockResolvedValue(running())
    const r = useRun()
    await r.load('toy', 'toy-0001')
    r.stepItem({ type: 'step', run: 'toy-0001', seq: 5, state: 'menu', frame: 'run/toy-0001/f5' })
    expect(frameStateAt(r.doc!.run!.frame_ranges, 5)).toBe('kept')
    const thinned = running()
    thinned.run!.frame_ranges = [[0, 4, false]]
    uiRun.mockResolvedValue(thinned)
    r.frameGone('run/toy-0001/f0')
    await vi.waitFor(() => expect(frameStateAt(r.doc!.run!.frame_ranges, 0)).toBe('cleared'))
    expect(frameStateAt(r.doc!.run!.frame_ranges, 5)).toBe('kept')
    // asked once per frame; another run's frame is not this run's to check
    r.frameGone('run/toy-0001/f0')
    r.frameGone('run/other/f1')
    await new Promise((res) => setTimeout(res, 0))
    expect(uiRun).toHaveBeenCalledTimes(2)
  })

  it("the run's end reads it again: the end-of-run sweep clears frames", async () => {
    const uiRun = vi.spyOn(api, 'uiRun').mockResolvedValue(running())
    const r = useRun()
    await r.load('toy', 'toy-0001')
    const swept = doc()
    swept.run!.frame_ranges = [[0, 6, false], [7, 7, true]]
    uiRun.mockResolvedValue(swept)
    r.runItem({ type: 'run', scenario: 'toy', run: 'toy-0001', status: 'stopped', reason: 'stopped by the author' })
    await vi.waitFor(() => expect(r.doc!.run!.frame_ranges).toEqual([[0, 6, false], [7, 7, true]]))
    expect(r.doc!.run!.status).toBe('stopped')
  })

  it('a live step that pauses on an incident reads the run again, so the incident is there to report', async () => {
    const uiRun = vi.spyOn(api, 'uiRun').mockResolvedValue(running())
    const r = useRun()
    await r.load('toy', 'toy-0001')
    const before = uiRun.mock.calls.length
    const step = { type: 'step', scenario: 'toy', run: 'toy-0001', state: null, fired: [], swapped: false }
    r.stepItem({ ...step, seq: 5, status: 'running' })
    await new Promise((res) => setTimeout(res, 0))
    expect(uiRun).toHaveBeenCalledTimes(before)
    const paused = doc()
    paused.run!.steps = paused.run!.steps.slice(0, 7)
    paused.run!.status = 'paused'
    uiRun.mockResolvedValue(paused)
    const pause = { kind: 'unknown_state', reason: 'The game showed a screen this scenario does not know.' }
    r.stepItem({ ...step, seq: 6, status: 'paused', pause })
    await vi.waitFor(() => expect(r.doc!.run!.incidents.map((i) => i.id)).toEqual(['toy-000006-unknown_state']))
    expect(uiRun).toHaveBeenCalledTimes(before + 1)
  })

  it('the first step a paused run goes on with reads it again, so its incident shows as recovered', async () => {
    const paused = doc()
    paused.run!.steps = paused.run!.steps.slice(0, 7)
    paused.run!.status = 'paused'
    const uiRun = vi.spyOn(api, 'uiRun').mockResolvedValue(paused)
    const r = useRun()
    await r.load('toy', 'toy-0001')
    const before = uiRun.mock.calls.length
    const on = doc()
    on.run!.steps = [...on.run!.steps.slice(0, 7), { ...on.run!.steps[3], seq: 7 }]
    on.run!.status = 'running'
    on.run!.incidents[0] = { ...on.run!.incidents[0], recovered: true, back: 7 }
    uiRun.mockResolvedValue(on)
    const step = { type: 'step', scenario: 'toy', run: 'toy-0001', state: 'menu', fired: [], swapped: false, status: 'running' }
    r.stepItem({ ...step, seq: 7 })
    await vi.waitFor(() => expect(r.doc!.run!.incidents[0]).toMatchObject({ recovered: true, back: 7 }))
    r.stepItem({ ...step, seq: 8 })
    await new Promise((res) => setTimeout(res, 0))
    expect(uiRun).toHaveBeenCalledTimes(before + 1)
  })

  it('a run that ended but is still being written is read once, when it is all there', async () => {
    const uiRun = vi.spyOn(api, 'uiRun').mockResolvedValue(running())
    const r = useRun()
    await r.load('toy', 'toy-0001')
    const before = uiRun.mock.calls.length
    const stopped = { type: 'run', scenario: 'toy', run: 'toy-0001', status: 'stopped', reason: 'stopped by the author' }
    r.runItem({ ...stopped, written: false })
    expect(r.doc!.run!.status).toBe('stopped')
    await new Promise((res) => setTimeout(res, 0))
    expect(uiRun).toHaveBeenCalledTimes(before)
    const swept = doc()
    swept.run!.frame_ranges = [[0, 6, false], [7, 7, true]]
    uiRun.mockResolvedValue(swept)
    r.writtenItem({ type: 'written', scenario: 'toy', run: 'another' })
    r.writtenItem({ type: 'written', scenario: 'toy', run: 'toy-0001' })
    await vi.waitFor(() => expect(r.doc!.run!.frame_ranges).toEqual([[0, 6, false], [7, 7, true]]))
    expect(uiRun).toHaveBeenCalledTimes(before + 1)
  })
})

describe('the viewed scenario leaves the list (moved out of the folder by hand)', () => {
  beforeEach(() => {
    vi.spyOn(api, 'health').mockResolvedValue({ version: '0.1.0', disk_version: '0.1.0' } as never)
  })
  const list = (...ids: string[]) => ({ type: 'scenarios', status: ids.map((id) => ({ id, run: null, run_status: null })), live: {} }) as never

  it('views the first one left', async () => {
    const uiRun = vi.spyOn(api, 'uiRun').mockResolvedValue(doc())
    const r = useRun()
    await r.load('toy', 'toy-0001')
    const other = doc()
    other.scenario.id = 'other'
    uiRun.mockResolvedValue(other)
    useConnection().receive(list('other'))
    await vi.waitFor(() => expect(r.doc?.scenario.id).toBe('other'))
    expect(uiRun).toHaveBeenLastCalledWith('other', 'latest', expect.any(Number))
  })

  it('shows nothing when none is left, as on a first start', async () => {
    vi.spyOn(api, 'uiRun').mockResolvedValue(doc())
    const r = useRun()
    await r.load('toy', 'toy-0001')
    useConnection().receive(list())
    await nextTick()
    expect(r.doc).toBeNull()
    expect(r.steps).toEqual([])
  })

  it('a list that still has it changes nothing', async () => {
    const uiRun = vi.spyOn(api, 'uiRun').mockResolvedValue(doc())
    const r = useRun()
    await r.load('toy', 'toy-0001')
    uiRun.mockClear()
    useConnection().receive(list('toy', 'other'))
    await nextTick()
    expect(r.doc?.scenario.id).toBe('toy')
    expect(uiRun).not.toHaveBeenCalled()
  })
})

describe('no scenario at all', () => {
  beforeEach(() => {
    vi.spyOn(api, 'health').mockResolvedValue({ version: '0.1.0', disk_version: '0.1.0' } as never)
  })
  const list = (...ids: string[]) => ({ type: 'scenarios', status: ids.map((id) => ({ id, run: null, run_status: null })), live: {} }) as never

  it('is said when the daemon has none at the start', async () => {
    vi.spyOn(api, 'status').mockResolvedValue([])
    const r = useRun()
    expect(r.none).toBe(false)
    await r.start('')
    expect(r.none).toBe(true)
  })

  it('is not said while the first one loads, nor when the list could not be read', async () => {
    const r = useRun()
    vi.spyOn(api, 'status').mockRejectedValue(new Error('down'))
    await r.start('')
    expect(r.none).toBe(false)
    vi.spyOn(api, 'status').mockResolvedValue([{ id: 'toy' }] as never)
    vi.spyOn(api, 'uiRun').mockImplementation(() => new Promise(() => {}))
    void r.start('')
    await nextTick()
    expect(r.none).toBe(false)
  })

  it('is said when the last one leaves the list', async () => {
    vi.spyOn(api, 'uiRun').mockResolvedValue(doc())
    const r = useRun()
    await r.load('toy', 'toy-0001')
    useConnection().receive(list())
    expect(r.none).toBe(true)
  })

  it('the first one to appear is viewed', async () => {
    vi.spyOn(api, 'status').mockResolvedValue([])
    const uiRun = vi.spyOn(api, 'uiRun').mockResolvedValue(doc())
    const r = useRun()
    await r.start('')
    useConnection().receive(list('toy'))
    await vi.waitFor(() => expect(r.doc?.scenario.id).toBe('toy'))
    expect(uiRun).toHaveBeenCalledWith('toy', 'latest', expect.any(Number))
    expect(r.none).toBe(false)
  })

  it('a list arriving while the start still decides does not load a second time', async () => {
    let answer!: (v: never) => void
    vi.spyOn(api, 'status').mockImplementation(() => new Promise((res) => { answer = res }))
    const uiRun = vi.spyOn(api, 'uiRun').mockResolvedValue(doc())
    const r = useRun()
    const s = r.start('')
    useConnection().receive(list('toy'))
    answer([{ id: 'toy' }] as never)
    await s
    expect(uiRun).toHaveBeenCalledTimes(1)
  })
})
