import { createTestingPinia } from '@pinia/testing'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../api/client'
import type { StepsAnswer } from '../api/contract'
import { i18n } from '../i18n'
import { useLog } from './log'
import { around, ERR, glance, longRun, N, part, step, T0, WARN } from '../testing/longRun'
import { useRun } from './run'

const SEC = 1000
const MIN = 60 * SEC
let total = N
const live = (seq: number, over: object = {}) => ({ type: 'step', run: 'toy-0001', seq, t_ms: seq * SEC, state: 'menu', status: 'running', fired: [], frame: null, swapped: false, ...over })

let steps: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  localStorage.clear()
  total = N
  createTestingPinia({ createSpy: vi.fn, stubActions: false })
  vi.spyOn(api, 'uiRun').mockImplementation(async (_s, _r, ms) => longRun(ms, total))
  steps = vi.spyOn(api, 'uiSteps').mockImplementation(async (_s, _r, of) =>
    'seq' in of ? around(of.seq, of.range_ms, total) : part(of.from, of.to, total))
  vi.spyOn(api, 'uiOverview').mockImplementation(async (_s, _r, ms) => glance(ms))
  vi.spyOn(api, 'uiOdd').mockImplementation(async () => ({ steps: [step(WARN), step(ERR)], next: null }))
})
afterEach(() => vi.restoreAllMocks())

async function open() {
  const r = useRun()
  await r.load('toy', 'toy-0001')
  return r
}
const seqs = (r: ReturnType<typeof useRun>) => [r.steps[0].seq, r.steps.at(-1)!.seq]
const here = (r: ReturnType<typeof useRun>) => r.steps[r.index].seq

describe('a run much longer than what is shown', () => {
  it('opens on its newest 15 minutes, with the whole run above', async () => {
    const r = await open()
    expect(r.full).toBe(true)
    expect(r.steps.length).toBeLessThan(920)
    expect([here(r), r.follow, r.back, r.past]).toEqual([N - 1, true, false, false])
    expect(r.bounds).toEqual({ from: T0, to: T0 + (N - 1) * SEC })
    await vi.waitFor(() => expect(r.overview?.events.length).toBe(2))
  })

  it('a short run is whole, and is not read in stretches', async () => {
    total = 600
    const r = await open()
    expect([r.full, r.steps.length]).toEqual([false, 600])
    await r.goTime(T0 + 100 * SEC)
    r.step(-500)
    r.home()
    expect(here(r)).toBe(0)
    expect(steps).not.toHaveBeenCalled()
    expect(r.overview?.events.length).toBe(2)
  })

  it('the bars of a short run come with its steps', async () => {
    total = 60
    const r = await open()
    const n = () => r.bars.buckets.reduce((a, b) => a + b.steps, 0)
    expect([r.bars.ms, n()]).toEqual([1000, 60])
    r.stepItem(live(60))
    expect(n()).toBe(61)
  })

  it('opened at half an hour, its first minutes are not here: the bars are the daemon\'s, a minute at least', async () => {
    total = 1800
    const r = await open()
    expect(r.steps.length).toBeLessThan(1800)
    await vi.waitFor(() => expect(r.overview).not.toBeNull())
    expect(r.bars.ms).toBe(MIN)
    expect(vi.mocked(api.uiOverview).mock.calls.map((c) => c[2])).toEqual([MIN])
  })

  it('its bars are cut at this computer\'s midnight, the one before the run began', async () => {
    const r = await open()
    await vi.waitFor(() => expect(r.overview).not.toBeNull())
    const midnight = vi.mocked(api.uiOverview).mock.calls[0][3]
    expect(new Date(midnight).toTimeString().slice(0, 8)).toBe('00:00:00')
    expect(T0 - midnight).toBeLessThan(24 * 60 * MIN)
    expect(midnight).toBeLessThanOrEqual(T0)
  })

  it('the box closes in as the run gets longer than the range, with no jump', async () => {
    total = 890
    const r = await open()
    const share = () => (r.span.to - r.span.from) / (r.bounds.to - r.bounds.from)
    let was = share()
    expect(was).toBe(1)
    for (let i = 890; i < 1400; i++) {
      r.stepItem(live(i))
      expect(was - share()).toBeLessThan(0.01)
      expect(share()).toBeLessThanOrEqual(was)
      was = share()
    }
    expect(was).toBeCloseTo(900 / 1399, 2)
  })

  it('a part drawn of a short run is shown alone; the usual length is all of it again', async () => {
    total = 600
    const r = await open()
    const to = { from: T0 + 200 * SEC, to: T0 + 320 * SEC }
    await r.goSpan(to, T0 + 250 * SEC)
    expect([r.full, r.span, r.back, here(r), seqs(r)]).toEqual([true, to, true, 250, [200, 320]])
    // the run goes on, and the part stays
    r.stepItem(live(600))
    expect([r.span, seqs(r)]).toEqual([to, [200, 320]])
    total = 601
    await r.goUsual(T0 + 250 * SEC)
    expect([r.full, r.back, here(r), seqs(r), r.span]).toEqual([false, false, 250, [0, 600], r.bounds])
    r.stepItem(live(601))
    expect(seqs(r)).toEqual([0, 601])
  })

  it('a few seconds of a short run can be drawn', async () => {
    total = 60
    const r = await open()
    const to = { from: T0 + 20 * SEC, to: T0 + 23 * SEC }
    await r.goSpan(to, T0 + 21 * SEC)
    expect([r.span, seqs(r), here(r)]).toEqual([to, [20, 23], 21])
    await r.goTime(T0 + 22 * SEC)
    expect(r.span).toEqual({ from: T0 + 20.5 * SEC, to: T0 + 23.5 * SEC })
  })

  it('the newest part of a short run, followed, moves on with it and stays as long', async () => {
    total = 600
    const r = await open()
    const end = r.bounds.to
    await r.goSpan({ from: end - 2 * MIN, to: end }, end)
    for (let i = 600; i < 700; i++) r.stepItem(live(i))
    expect([r.follow, here(r), r.span.to - r.span.from]).toEqual([true, 699, 2 * MIN])
    expect(r.steps.length).toBeLessThan(140)
    total = 700
    r.setRange(60)
    await vi.waitFor(() => expect(seqs(r)).toEqual([0, 699]))
    expect([r.full, r.follow, here(r)]).toEqual([false, true, 699])
  })

  it('goes to a time: the box moves at the press, the steps follow; new steps then leave it alone', async () => {
    const r = await open()
    const go = r.goTime(T0 + 5000 * SEC)
    expect([r.reading, r.follow, r.span.from]).toEqual([true, false, T0 + 5000 * SEC - 7.5 * MIN])
    expect(here(r)).toBe(N - 1)
    await go
    expect([here(r), r.reading, r.back, r.past]).toEqual([5000, false, true, true])
    const held = seqs(r)
    r.stepItem(live(N))
    expect(seqs(r)).toEqual(held)
    expect([here(r), r.bounds.to, r.doc!.run!.steps_total]).toEqual([5000, T0 + N * SEC, N + 1])
  })

  it('the box is as long as the range everywhere, also where the run stood still', async () => {
    const r = await open()
    const long = () => r.span.to - r.span.from
    expect(long()).toBe(15 * MIN)
    // nothing was written for the last 12 minutes of what is asked for
    steps.mockImplementationOnce(async () => part(T0 + (5000 * SEC - 7.5 * MIN), T0 + 5000 * SEC - 4.5 * MIN))
    const go = r.goTime(T0 + 5000 * SEC)
    const asked = r.span
    await go
    expect(r.steps.length).toBeLessThan(200)
    expect(r.span).toEqual(asked)
    expect(long()).toBe(15 * MIN)
    await r.goSeq(ERR)
    expect([long(), r.span.from]).toEqual([15 * MIN, T0 + ERR * SEC - 7.5 * MIN])
    await r.goTime(T0)
    expect([long(), r.span.from]).toEqual([15 * MIN, T0])
    // looking at an earlier step of the newest stretch, new steps leave the box where it is
    r.goLive()
    await vi.waitFor(() => expect(r.back).toBe(false))
    const { span } = r
    r.select(3)
    r.stepItem(live(N))
    expect([r.back, r.span]).toEqual([true, span])
  })

  it('a time the run stood still is that time, not the step before it', async () => {
    const r = await open()
    const S = T0 + 5000 * SEC
    // paused at step 4000; the box is all inside the pause
    steps.mockImplementation(async () => ({ ...part(T0 + 4000 * SEC, T0 + 4000 * SEC), steps: [{ ...step(4000), status: 'paused' }], frame_ranges: [[0, 0, true]] }) as StepsAnswer)
    await r.goTime(S)
    expect([here(r), r.still]).toEqual([4000, S])
    await r.goTime(S + 60 * MIN)
    expect(r.still).toBe(S + 60 * MIN)
    r.select(0, S + 61 * MIN)
    expect(r.still).toBe(S + 61 * MIN)
    // back from there is the step it stopped at
    r.step(-1)
    await vi.waitFor(() => expect(r.reading).toBe(false))
    expect([here(r), r.still]).toEqual([4000, null])
  })

  it('a step from before the box that is held for it (the run stood still from there) is gone to, box and all', async () => {
    const r = await open()
    const S = T0 + 8000 * SEC
    const real = steps.getMockImplementation()!
    // it stopped at step 4000; the box begins in that wait
    steps.mockImplementationOnce(async () => { const p = part(S, S + 10 * MIN); return { ...p, steps: [{ ...step(4000), status: 'paused' }, ...p.steps], frame_ranges: [[0, p.steps.length, true]] } as StepsAnswer })
    await r.goTime(S + 5 * MIN)
    steps.mockImplementation(real)
    expect(r.steps[0].seq).toBe(4000)
    const go = r.goSeq(4000, T0 + 4000 * SEC)
    expect(r.span.from).toBe(T0 + 4000 * SEC - 7.5 * MIN)
    await go
    expect([here(r), r.span.from]).toEqual([4000, T0 + 4000 * SEC - 7.5 * MIN])
  })

  it('a drag asks for one stretch at a time and ends on the last place', async () => {
    const r = await open()
    const all = [3000, 4000, 5000, 6000, 7000].map((s) => r.goTime(T0 + s * SEC))
    await Promise.all(all)
    expect(steps).toHaveBeenCalledTimes(2)
    expect(here(r)).toBe(7000)
  })

  it('a box drawn by hand is what is shown, until a length is picked again; the bars stay', async () => {
    const r = await open()
    const to = { from: T0 + 5000 * SEC, to: T0 + 5000 * SEC + 37 * MIN }
    const { bar } = r
    const go = r.goSpan(to, T0 + 6000 * SEC)
    expect([r.reading, r.span, r.rangeMs]).toEqual([true, to, 37 * MIN])
    await go
    expect([here(r), r.span, r.full, r.bar]).toEqual([6000, to, true, bar])
    // a press elsewhere keeps the length, and it is not remembered for another visit
    await r.goTime(T0 + 20_000 * SEC)
    expect(r.span.to - r.span.from).toBe(37 * MIN)
    expect(localStorage.getItem('plm.range')).toBeNull()
    r.setRange(15)
    await vi.waitFor(() => expect(r.reading).toBe(false))
    expect([r.rangeMs, r.span.to - r.span.from]).toEqual([15 * MIN, 15 * MIN])
  })

  it('a box drawn up to the end of the run is live, as long as drawn', async () => {
    const r = await open()
    const end = r.bounds.to
    await r.goSpan({ from: end - 40 * MIN, to: end }, end)
    expect([r.follow, r.back, here(r), r.span.to - r.span.from]).toEqual([true, false, N - 1, 40 * MIN])
    r.stepItem(live(N))
    expect([here(r), r.span.to - r.span.from]).toEqual([N, 40 * MIN])
    await r.load('toy', 'toy-0002')
    expect(r.rangeMs).toBe(15 * MIN)
  })

  it('back to live reads the newest stretch, and steps taken meanwhile are not lost', async () => {
    const r = await open()
    await r.goTime(T0 + 5000 * SEC)
    let answer!: (a: StepsAnswer) => void
    steps.mockImplementationOnce(() => new Promise<StepsAnswer>((res) => (answer = res)))
    r.goLive()
    expect(r.follow).toBe(true)
    const a = part(T0 + (N - 900) * SEC, Infinity)
    r.stepItem(live(N))
    answer(a)
    await vi.waitFor(() => expect(r.back).toBe(false))
    expect([here(r), seqs(r)[1], r.past]).toEqual([N, N, false])
    r.stepItem(live(N + 1))
    expect(here(r)).toBe(N + 1)
  })

  it('picking a step of the stretch on screen while another is read stays there', async () => {
    const r = await open()
    const go = r.goTime(T0 + 5000 * SEC)
    r.select(10)
    const s = here(r)
    await go
    expect([here(r), r.reading]).toEqual([s, false])
  })

  it('a step past the end of the stretch reads the one beside it and is one step on', async () => {
    const r = await open()
    await r.goTime(T0 + 5000 * SEC)
    r.select(0)
    const [first] = seqs(r)
    r.step(-1)
    await vi.waitFor(() => expect(here(r)).toBe(first - 1))
    r.select(r.last)
    const last = here(r)
    r.step(1)
    await vi.waitFor(() => expect(here(r)).toBe(last + 1))
  })

  it('Home and ⏮ go to the start of the whole run, and say so there', async () => {
    const r = await open()
    expect(r.first).toBe(false)
    r.home()
    await vi.waitFor(() => expect(here(r)).toBe(0))
    expect([r.first, r.follow]).toEqual([true, false])
    expect(r.shift(-1)).toBe(false)
  })

  it('a step anywhere in the run can be gone to by its number', async () => {
    const r = await open()
    await r.goSeq(ERR)
    expect(here(r)).toBe(ERR)
    await r.goSeq(ERR + 3)
    expect(here(r)).toBe(ERR + 3)
    expect(steps).toHaveBeenCalledTimes(1)
  })

  it('looking back at the newest stretch, it holds still too', async () => {
    const r = await open()
    r.select(5)
    const held = seqs(r)
    r.stepItem(live(N))
    expect([seqs(r), r.back]).toEqual([held, true])
  })

  it('followed for an hour it holds no more than the range, and its totals stay right', async () => {
    const r = await open()
    for (let s = N; s < N + 3600; s += 60) r.stepItems(Array.from({ length: 60 }, (_, i) => ({ ...live(s + i), state: step(s + i).state, frame: step(s + i).frame, fired: step(s + i).fired })))
    expect(r.steps.length).toBeLessThan(900 * 1.1)
    const run = r.doc!.run!
    expect(here(r)).toBe(N + 3599)
    expect(run.before.fired.menu.start + run.steps.filter((x) => x.fired.length).length).toBe((N + 3600) / 20)
    expect(run.moves.menu.list).toBe(1800 + 180)
    expect(run.frame_ranges.at(-1)![1]).toBe(run.steps.length - 1)
  })

  it('a short run that grows long turns into stretches by itself', async () => {
    total = 880
    const r = await open()
    expect(r.full).toBe(false)
    r.stepItems(Array.from({ length: 100 }, (_, i) => live(880 + i)))
    expect([r.full, r.follow, r.back]).toEqual([true, true, false])
    expect(r.steps.length).toBeLessThan(920)
  })

  it('the range is kept; a longer one reads more, and the step on screen stays', async () => {
    const r = await open()
    await r.goTime(T0 + 5000 * SEC)
    r.setRange(60)
    await vi.waitFor(() => expect(r.steps.length).toBeGreaterThan(3000))
    expect([here(r), localStorage.getItem('plm.range')]).toEqual([5000, '60'])
  })

  it('a re-read while looking back keeps the stretch and takes the run\'s news', async () => {
    const r = await open()
    await r.goTime(T0 + 5000 * SEC)
    const held = seqs(r)
    vi.mocked(api.uiRun).mockImplementation(async (_s, _r, ms) => {
      const d = longRun(ms, total)
      d.run!.status = 'stopped'
      return d
    })
    await r.reread(true)
    expect([seqs(r), here(r), r.back, r.doc!.run!.status]).toEqual([held, 5000, true, 'stopped'])
  })

  it('a stretch that cannot be read is said, and the one on screen stays', async () => {
    const r = await open()
    steps.mockRejectedValueOnce(new Error('gone'))
    const held = seqs(r)
    await r.goTime(T0 + 5000 * SEC)
    expect([seqs(r), r.reading, r.error]).toEqual([held, false, 'gone'])
  })
})

describe('the log of a long run', () => {
  it('filtered to warnings and errors it lists those of the whole run, and goes to them', async () => {
    i18n.global.locale.value = 'en'
    const r = await open()
    const log = useLog()
    expect(log.count).toMatchObject({ warn: 0, error: 0 })
    log.toggleLevel('info')
    await vi.waitFor(() => expect(log.count).toMatchObject({ warn: 1, error: 1 }))
    expect(log.rows.filter((x) => x.type === 'line').map((x) => x.line.seq)).toEqual([WARN, ERR])
    log.jump(-1)
    await vi.waitFor(() => expect(here(r)).toBe(ERR))
    expect(log.count).toMatchObject({ warn: 1, error: 1 })
    log.jump(-1)
    await vi.waitFor(() => expect(here(r)).toBe(WARN))
    log.jump(1)
    await vi.waitFor(() => expect(here(r)).toBe(ERR))
    log.clear()
    expect(log.lines.every((l) => l.i >= 0 && l.i < r.steps.length)).toBe(true)
  })

  it('its times are clock times', async () => {
    await open()
    const log = useLog()
    expect(log.time(log.lines[0])).toMatch(/\d\d:\d\d:\d\d$/)
  })
})
