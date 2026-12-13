import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useConnection } from './connection'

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

const snap = (pending: number, live = 3) => ({
  type: 'snapshot', status: [], pending, live: { toy: { live, going_live: null, pinned: null } },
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
    FakeWS.last().emit(snap(5, 4))
    expect(c.pending).toBe(5)
    expect(c.versions.scenario).toBe(4)
    expect(c.live.toy!.live).toBe(4)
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

  it('reloads the page on ui_changed', () => {
    const reload = vi.fn()
    vi.stubGlobal('location', { ...location, reload, protocol: 'http:', host: 'x' })
    const c = useConnection()
    c.start()
    FakeWS.last().emit({ type: 'ui_changed' })
    expect(reload).toHaveBeenCalled()
  })

  it('builds the socket url from the page', () => {
    useConnection().start()
    expect(FakeWS.last().url).toBe(`ws://${location.host}/ws`)
  })
})
