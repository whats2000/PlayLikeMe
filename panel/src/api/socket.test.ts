import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BACKOFF_MS, connectSocket } from './socket'

class FakeWS {
  static made: FakeWS[] = []
  onmessage: ((ev: { data: string }) => void) | null = null
  onclose: (() => void) | null = null
  onerror: (() => void) | null = null
  constructor(public url: string) {
    FakeWS.made.push(this)
  }
  close() {}
}

beforeEach(() => {
  FakeWS.made = []
  vi.useFakeTimers()
  vi.stubGlobal('WebSocket', FakeWS)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('socket', () => {
  it('reconnects after the backoff', () => {
    const h = connectSocket({ onMessage: () => {}, onClose: () => {} })
    FakeWS.made[0].onclose!()
    expect(FakeWS.made).toHaveLength(1)
    vi.advanceTimersByTime(BACKOFF_MS[0])
    expect(FakeWS.made).toHaveLength(2)
    h.close()
  })
  it('retries at once when the browser is back online or the page is shown again', () => {
    const h = connectSocket({ onMessage: () => {}, onClose: () => {} })
    for (let k = 0; k < 4; k++) {
      FakeWS.made.at(-1)!.onclose!()
      vi.advanceTimersByTime(BACKOFF_MS[Math.min(k, 3)])
    }
    FakeWS.made.at(-1)!.onclose!() // now waiting 4 s
    const n = FakeWS.made.length
    window.dispatchEvent(new Event('online'))
    expect(FakeWS.made).toHaveLength(n + 1)
    FakeWS.made.at(-1)!.onclose!()
    document.dispatchEvent(new Event('visibilitychange'))
    expect(FakeWS.made).toHaveLength(n + 2)
    // connected (no retry waiting): nothing happens
    window.dispatchEvent(new Event('online'))
    expect(FakeWS.made).toHaveLength(n + 2)
    h.close()
    // closed: never again
    window.dispatchEvent(new Event('online'))
    expect(FakeWS.made).toHaveLength(n + 2)
  })
})
