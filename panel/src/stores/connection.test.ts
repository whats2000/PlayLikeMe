import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HEALTH_POLL_MS, useConnection } from './connection'

class FakeWS {
  static all: FakeWS[] = []
  onmessage: ((e: { data: string }) => void) | null = null
  onclose: (() => void) | null = null
  onerror: (() => void) | null = null
  constructor(public url: string) { FakeWS.all.push(this) }
  send() {}
  close() { this.onclose?.() }
  emit(item: unknown) { this.onmessage?.({ data: JSON.stringify(item) }) }
  static last() { return FakeWS.all[FakeWS.all.length - 1]! }
}

const snap = (pending: number, live = 3, id = 'toy') => ({
  type: 'snapshot', status: [{ id }], pending, live: { [id]: { live, going_live: null, pinned: null } },
})

function stubHealth(version = '0.1.0', disk_version: string | null = '0.1.0') {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ version, disk_version }))))
}

beforeEach(() => {
  vi.useFakeTimers()
  FakeWS.all = []
  vi.stubGlobal('WebSocket', FakeWS)
  stubHealth()
  setActivePinia(createPinia())
})
afterEach(() => {
  useConnection().stop()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  document.documentElement.classList.remove('is-offline')
})

describe('connection store', () => {
  it('reconnect replaces state from snapshot', async () => {
    const c = useConnection()
    c.start()
    FakeWS.last().emit(snap(2))
    expect(c.pending).toBe(2)
    FakeWS.last().close()
    await vi.advanceTimersByTimeAsync(500)
    expect(FakeWS.all).toHaveLength(2)
    FakeWS.last().emit(snap(5, 4, 'other'))
    expect(c.pending).toBe(5)
    c.selectScenario('other')
    expect(c.versions.scenario).toBe(4)
    expect(Object.keys(c.live)).toEqual(['other'])
    expect(c.status.map((x) => x.id)).toEqual(['other'])
  })

  it('goes offline on close and online on snapshot', async () => {
    const c = useConnection()
    c.start()
    expect(c.state).toBe('connecting')
    FakeWS.last().emit(snap(0))
    expect(c.state).toBe('online')
    expect(document.documentElement.classList.contains('is-offline')).toBe(false)
    FakeWS.last().close()
    expect(c.state).toBe('offline')
    expect(document.documentElement.classList.contains('is-offline')).toBe(true)
    await vi.advanceTimersByTimeAsync(500)
    FakeWS.last().emit(snap(0))
    expect(c.state).toBe('online')
    expect(document.documentElement.classList.contains('is-offline')).toBe(false)
  })

  it('backs off 0.5, 1, 2, 4 s and stays at 4 s', async () => {
    const c = useConnection()
    c.start()
    const seen: number[] = []
    for (const wait of [500, 1000, 2000, 4000, 4000]) {
      FakeWS.last().close()
      const before = FakeWS.all.length
      await vi.advanceTimersByTimeAsync(wait - 1)
      expect(FakeWS.all).toHaveLength(before)
      await vi.advanceTimersByTimeAsync(1)
      expect(FakeWS.all).toHaveLength(before + 1)
      seen.push(wait)
    }
    expect(seen).toHaveLength(5)
    expect(c.state).toBe('offline')
  })

  it('mismatch when disk differs from daemon', async () => {
    stubHealth('0.1.0', '0.2.0')
    const c = useConnection()
    c.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(c.versions).toMatchObject({ daemon: '0.1.0', disk: '0.2.0' })
    expect(c.mismatch).toBe(true)
    stubHealth('0.1.0', null)
    FakeWS.last().emit(snap(0))
    await vi.advanceTimersByTimeAsync(0)
    expect(c.mismatch).toBe(false)
  })

  it('a folded health row is remembered in memory only, and forgotten once the versions agree again', async () => {
    stubHealth('0.1.0', '0.2.0')
    const c = useConnection()
    c.start()
    await vi.advanceTimersByTimeAsync(0)
    c.foldedProg = c.disk
    c.foldedOth = ['toy-0003']
    expect(c.foldedProg).toBe('0.2.0')
    // nothing of it is written for the next page load
    expect(sessionStorage.length + localStorage.length).toBe(0)
    stubHealth('0.1.0', '0.1.0')
    FakeWS.last().emit(snap(0))
    await vi.advanceTimersByTimeAsync(0)
    expect(c.mismatch).toBe(false)
    expect(c.foldedProg).toBeNull()
    // a fold for one run stays with that run
    expect(c.foldedOth).toEqual(['toy-0003'])
  })

  it('routes items to handlers and stamps step and update times', () => {
    const c = useConnection()
    c.start()
    const got: unknown[] = []
    c.on('step', (i) => got.push(i))
    expect(c.lastStepAt).toBeNull()
    FakeWS.last().emit({ type: 'step', run: 'toy-0001' })
    expect(got).toHaveLength(1)
    expect(c.lastStepAt).not.toBeNull()
    FakeWS.last().emit({ type: 'pending', count: 7 })
    expect(c.pending).toBe(7)
  })

  it('a run item moves the status entry of its scenario: the run, its status, reason, tab and mode', () => {
    const c = useConnection()
    c.start()
    FakeWS.last().emit({ type: 'snapshot', status: [{ id: 'toy', run: 'toy-0002', run_status: 'stopped' }, { id: 'b' }], pending: 0, live: {} })
    FakeWS.last().emit({ type: 'run', scenario: 'toy', run: 'toy-0003', status: 'running', reason: '', title: 'Example', mode: 'safe' })
    expect(c.status[0]).toMatchObject({ id: 'toy', run: 'toy-0003', run_status: 'running', reason: null, title: 'Example', mode: 'safe' })
    expect(c.status[1]).toEqual({ id: 'b' })
    FakeWS.last().emit({ type: 'run', scenario: 'nope', run: 'x', status: 'running' })
    expect(c.status).toHaveLength(2)
  })

  it('a run item brings its reasons in every language, and a later one without them takes them away', () => {
    const c = useConnection()
    c.start()
    FakeWS.last().emit({ type: 'snapshot', status: [{ id: 'toy' }], pending: 0, live: {} })
    const reasons = { en: 'a', 'zh-TW': 'b', 'zh-CN': 'c', ja: 'd' }
    FakeWS.last().emit({ type: 'run', scenario: 'toy', run: 'toy-0003', status: 'yielded', reason: 'a', reasons })
    expect(c.status[0]).toMatchObject({ reason: 'a', reasons })
    FakeWS.last().emit({ type: 'run', scenario: 'toy', run: 'toy-0003', status: 'running', reason: '' })
    expect(c.status[0]!.reasons).toBeNull()
  })

  it('a step of the run an entry names moves its state', () => {
    const c = useConnection()
    c.start()
    FakeWS.last().emit({ type: 'snapshot', status: [{ id: 'toy', run: 'toy-0003', run_status: 'running', state: 'menu' }], pending: 0, live: {} })
    FakeWS.last().emit({ type: 'step', scenario: 'toy', run: 'toy-0003', seq: 4, state: 'list' })
    expect(c.status[0].state).toBe('list')
    FakeWS.last().emit({ type: 'step', scenario: 'toy', run: 'toy-0001', seq: 9, state: 'result' })
    expect(c.status[0].state).toBe('list')
  })

  it('hands ui_changed to its listeners and does not reload by itself (the reload store waits for a quiet moment)', () => {
    const reload = vi.fn()
    vi.stubGlobal('location', { ...location, reload, protocol: 'http:', host: 'x' })
    const c = useConnection()
    const seen = vi.fn()
    c.on('ui_changed', seen)
    c.start()
    FakeWS.last().emit({ type: 'ui_changed' })
    expect(seen).toHaveBeenCalledOnce()
    expect(reload).not.toHaveBeenCalled()
  })

  it('lastUpdateAt starts null', () => {
    const c = useConnection()
    c.start()
    expect(c.lastUpdateAt).toBeNull()
    FakeWS.last().emit(snap(0))
    expect(c.lastUpdateAt).not.toBeNull()
  })

  it('one throwing handler does not skip the others', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const c = useConnection()
    c.start()
    const ok = vi.fn()
    c.on('pending', () => { throw new Error('boom') })
    c.on('pending', ok)
    FakeWS.last().emit({ type: 'pending', count: 1 })
    expect(ok).toHaveBeenCalled()
    err.mockRestore()
  })

  it('a disk version change while online becomes a mismatch without a reconnect', async () => {
    const c = useConnection()
    c.start()
    FakeWS.last().emit(snap(0))
    await vi.advanceTimersByTimeAsync(0)
    expect(c.mismatch).toBe(false)
    stubHealth('0.1.0', '0.3.0')
    await vi.advanceTimersByTimeAsync(HEALTH_POLL_MS)
    expect(c.mismatch).toBe(true)
    expect(FakeWS.all).toHaveLength(1)
  })

  it('re-reads health when the window regains focus', async () => {
    const c = useConnection()
    c.start()
    FakeWS.last().emit(snap(0))
    await vi.advanceTimersByTimeAsync(0)
    stubHealth('0.1.0', '0.4.0')
    window.dispatchEvent(new Event('focus'))
    await vi.advanceTimersByTimeAsync(0)
    expect(c.mismatch).toBe(true)
  })

  it('drops an out-of-order health answer and any answer after stop()', async () => {
    let release!: (r: Response) => void
    const first = new Promise<Response>((r) => { release = r })
    const fn = vi.fn()
      .mockReturnValueOnce(first)
      .mockResolvedValue(new Response(JSON.stringify({ version: '0.1.0', disk_version: '0.1.0' })))
    vi.stubGlobal('fetch', fn)
    const c = useConnection()
    c.start() // slow call #1
    FakeWS.last().emit(snap(0)) // call #2 answers first: in sync
    await vi.advanceTimersByTimeAsync(0)
    release(new Response(JSON.stringify({ version: '0.1.0', disk_version: '9.9.9' })))
    await vi.advanceTimersByTimeAsync(0)
    expect(c.mismatch).toBe(false)
    stubHealth('0.1.0', '0.5.0')
    const p = vi.advanceTimersByTimeAsync(HEALTH_POLL_MS - 1)
    c.stop()
    await p
    expect(c.mismatch).toBe(false)
  })

  it('builds the socket url from the page', () => {
    useConnection().start()
    expect(FakeWS.last().url).toBe(`ws://${location.host}/ws`)
  })
})

describe('a scenario added or allowed to act', () => {
  it('replaces the list and the live versions, and nothing else', () => {
    const c = useConnection()
    c.start()
    FakeWS.last().emit(snap(2))
    const live = { toy: { live: 3, going_live: null, pinned: null }, coins: { live: 1, going_live: null, pinned: null } }
    FakeWS.last().emit({ type: 'scenarios', status: [{ id: 'coins', trusted: false }, { id: 'toy' }], live })
    expect(c.status.map((e) => [e.id, e.trusted])).toEqual([['coins', false], ['toy', undefined]])
    expect(c.live).toEqual(live)
    expect(c.pending).toBe(2)
  })
})
