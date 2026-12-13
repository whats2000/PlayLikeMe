import { describe, expect, it, vi } from 'vitest'
import type { StateFrames } from '../api/contract'
import { createFramesLoader } from './stateFrames'

function deferred<T>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const p = new Promise<T>((a, b) => {
    resolve = a
    reject = b
  })
  return { p, resolve, reject }
}
const fr = (state: string, ref: string): StateFrames => ({ [state]: { frame: ref, run: 'r', seq: 1 } }) as StateFrames
const flush = () => new Promise((r) => setTimeout(r, 0))

describe('state frames loader', () => {
  it('switching A to B never shows A frames for B, even when A answers late', async () => {
    const calls: Record<string, ReturnType<typeof deferred<StateFrames>>> = {}
    const onLoad = vi.fn()
    const l = createFramesLoader((id) => (calls[id] = deferred<StateFrames>()).p, onLoad)
    l.want('A')
    l.want('B')
    calls.A.resolve(fr('menu', 'run/a/1'))
    await flush()
    expect(l.get('B')).toEqual({})
    expect(onLoad).not.toHaveBeenCalled()
    calls.B.resolve(fr('menu', 'run/b/1'))
    await flush()
    expect(l.get('B')).toEqual(fr('menu', 'run/b/1'))
    expect(l.get('A')).toEqual({})
    expect(onLoad).toHaveBeenCalledTimes(1)
  })

  it('a failed load is asked again on the next want; a loaded one is not', async () => {
    let n = 0
    const fetch = vi.fn(async () => {
      if (n++ === 0) throw new Error('offline')
      return fr('menu', 'run/a/1')
    })
    const l = createFramesLoader(fetch, () => {})
    l.want('A')
    await flush()
    expect(l.get('A')).toEqual({})
    l.want('A')
    await flush()
    expect(l.get('A')).toEqual(fr('menu', 'run/a/1'))
    l.want('A')
    await flush()
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('a want while the same load is under way does not ask twice', async () => {
    const d = deferred<StateFrames>()
    const fetch = vi.fn(() => d.p)
    const l = createFramesLoader(fetch, () => {})
    l.want('A')
    l.want('A')
    expect(fetch).toHaveBeenCalledTimes(1)
  })
})
