import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../api/client'
import type { FrameSettings, FrameUsage } from '../api/contract'
import { useConnection } from './connection'
import { DEFAULTS, GB, gb, useFrameKeep } from './frameKeep'

const usage = (u: Partial<FrameUsage> = {}): FrameUsage => ({ used: 48.2 * GB, protected: 16.7 * GB, free: 50 * GB, total: 500 * GB, rate: 1.1, ...u })

beforeEach(() => {
  setActivePinia(createPinia())
  vi.useFakeTimers()
  vi.spyOn(api, 'frameSettings').mockResolvedValue({ ...DEFAULTS })
  vi.spyOn(api, 'frameUsage').mockResolvedValue(usage())
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('frame keep store', () => {
  it('writes a change at once, one write at a time: those made during it go together after it', async () => {
    const engine = { ...DEFAULTS }
    const answers: (() => void)[] = []
    const put = vi.spyOn(api, 'setFrameSettings').mockImplementation((c) => new Promise((r) => answers.push(() => r({ ...Object.assign(engine, c), inbox_cleared: c.inbox_keep_days ? 2 : 0 }))))
    const k = useFrameKeep()
    const first = k.save({ keep_minutes: 7 })
    expect(put).toHaveBeenLastCalledWith({ keep_minutes: 7 })
    const later = [k.save({ keep_minutes: 9 }), k.save({ inbox_keep_days: 3 })]
    expect(put).toHaveBeenCalledTimes(1)
    answers[0]()
    expect(await first).toBe(0)
    // the answer to the first is not drawn over what was chosen since
    expect(k.settings.keep_minutes).toBe(9)
    expect(put).toHaveBeenCalledTimes(2)
    expect(put).toHaveBeenLastCalledWith({ keep_minutes: 9, inbox_keep_days: 3 })
    answers[1]()
    expect(await Promise.all(later)).toEqual([2, 2])
    expect(k.settings).toEqual({ ...DEFAULTS, keep_minutes: 9, inbox_keep_days: 3 })
  })

  it('a refused write puts back what the engine has', async () => {
    vi.spyOn(api, 'setFrameSettings').mockRejectedValue(new Error('range'))
    const k = useFrameKeep()
    const done = k.save({ keep_minutes: 7 }).catch((e: Error) => e.message)
    expect(await done).toBe('range')
    expect(k.settings.keep_minutes).toBe(5)
  })

  it('switching the limit off and on again brings back the last limit', async () => {
    const put = vi.spyOn(api, 'setFrameSettings').mockImplementation(async (c) => ({ ...DEFAULTS, ...c }) as FrameSettings)
    const k = useFrameKeep()
    void k.setLimitOn(true)
    expect(k.settings.limit_gb).toBe(100)
    void k.save({ limit_gb: 40 })
    await k.setLimitOn(false)
    expect(put).toHaveBeenLastCalledWith({ limit_gb: null })
    void k.setLimitOn(true)
    expect(k.settings.limit_gb).toBe(40)
  })

  it('takes the usage from the socket, and words the disk and the limit cases', async () => {
    const k = useFrameKeep()
    useConnection().receive({ type: 'frames.usage', ...usage({ free: 45 * GB }) })
    expect(k.usage!.free).toBe(45 * GB)
    expect(k.diskLow).toBe(true)
    expect(k.freePct).toBe(9)
    expect(k.warn).toBe(true)
    useConnection().receive({ type: 'frames.usage', ...usage() })
    expect(k.warn).toBe(false)
    k.settings.limit_gb = 50   // 48.2 of 50: past 90 %
    expect(k.warn).toBe(true)
    expect(k.over).toBe(false)
    k.settings.limit_gb = 40
    expect(k.over).toBe(true)
    expect(k.clearable).toBeCloseTo(31.5 * GB)
  })

  it('clear asks the engine and reads the usage again', async () => {
    vi.spyOn(api, 'clearFrames').mockResolvedValue({ freed: 31.5 * GB })
    const k = useFrameKeep()
    vi.mocked(api.frameUsage).mockResolvedValue(usage({ used: 16.7 * GB }))
    expect(await k.clear()).toBe(31.5 * GB)
    expect(k.usage!.used).toBe(16.7 * GB)
  })

  it('words GB with one decimal below 100', () => {
    expect([gb(48.2 * GB), gb(0), gb(123.4 * GB)]).toEqual(['48.2', '0.0', '123'])
  })
})
