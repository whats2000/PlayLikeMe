import { describe, expect, it } from 'vitest'
import type { UiRunInfo, UiStep } from '../api/contract'
import { dwellUpTo, pairEdges } from './edges'
import { frameRefFor, frameStateAt } from './frameRanges'
import { bucketMs, count, cutBars, drawnBars, fineBars, indexOfSeq, indexOfTime, isLong, lengthName, overdue, picked, push, spanAt, tailOf, tally, trimmed } from './stretch'

const MIN = 60_000
const step = (seq: number, state: string | null, over: Partial<UiStep> = {}): UiStep => ({
  seq, t_ms: seq * 1000, at: 1_000_000 + seq * 1000, state, fired: [], refused: [], status: 'running', pause: null, frame: null,
  swapped: false, version: 1, rules: null, memory: {}, reads: null, identify: null, lookalikes: null, ...over,
})
function run(steps: UiStep[] = []): UiRunInfo {
  const r = {
    id: 'r', steps: [], frame_ranges: [], stretch: { from: null, to: null, whole: true }, steps_total: 0, moves: {}, landed: {},
    before: { dwell_ms: {}, unknown_ms: 0, waiting_ms: 0, fired: {} }, wall_start: null, wall_end: null, start_ms: null, end_ms: null, duration_ms: 0,
  } as unknown as UiRunInfo
  const t = tailOf(r)
  for (const s of steps) { count(r, t, s); push(r, s) }
  return r
}

describe('a stretch of a long run', () => {
  it('a run is long once it is longer than the range, or past the step limit', () => {
    const r = { wall_start: 0, wall_end: 22 * MIN, steps_total: 10 }
    expect(isLong({ ...r, wall_end: 15 * MIN }, 15 * MIN)).toBe(false)
    expect(isLong({ ...r, wall_end: 16 * MIN }, 15 * MIN)).toBe(true)
    expect(isLong({ ...r, steps_total: 10_001 }, 15 * MIN)).toBe(true)
  })

  it('a span sits round its time, and stays whole at either end of the run', () => {
    const all = { from: 0, to: 100 }
    expect(spanAt(50, all, 20)).toEqual({ from: 40, to: 60 })
    expect(spanAt(2, all, 20)).toEqual({ from: 0, to: 20 })
    expect(spanAt(99, all, 20)).toEqual({ from: 80, to: 100 })
    expect(spanAt(50, all, 400)).toEqual(all)
  })

  it('a step is found by its number, else the next one held, else the last', () => {
    const s = [step(5, 'a'), step(8, 'a')]
    expect([5, 6, 9].map((n) => indexOfSeq(s, n))).toEqual([0, 1, 1])
  })

  it('a time the run stood still is the step it waited from', () => {
    const s = [step(0, 'a'), step(1, 'a', { status: 'paused' }), step(500, 'b'), step(501, 'b')]
    expect([0, 1, 60, 500, 501, 900].map((t) => indexOfTime(s, 1_000_000 + t * 1000))).toEqual([0, 1, 1, 2, 3, 3])
  })

  it('counts changes of state and where an event led, across steps with no state', () => {
    const r = run([step(0, 'menu', { fired: ['go'] }), step(1, null), step(2, 'list'), step(3, 'menu')])
    expect(r.moves).toEqual({ menu: { list: 1 }, list: { menu: 1 } })
    expect(r.landed).toEqual({ go: ['list'] })
    expect([r.steps_total, r.wall_start, r.wall_end, r.duration_ms]).toEqual([4, 1_000_000, 1_003_000, 3000])
  })

  it('the oldest steps go a few at a time, once a twentieth of the range has gathered', () => {
    const r = run(Array.from({ length: 64 }, (_, i) => step(i, 'menu', i ? {} : { frame: 'f0' })))
    expect(overdue(r, 62_000)).toBe(0)
    expect(overdue(r, 59_000)).toBe(4)
  })

  it('what goes is counted before: totals at any step stay what they were', () => {
    const steps = Array.from({ length: 30 }, (_, i) => {
      const state = i % 10 === 9 ? null : i % 10 < 5 ? 'menu' : 'list'
      return step(i, state, { frame: i % 5 === 0 ? `f${i}` : null, fired: i % 10 === 4 ? ['go'] : [], status: i === 7 ? 'held' : 'running' })
    })
    const all = run(steps)
    const cut = trimmed(all, 12)
    // the frame of step 12 is step 10's, which stays in front
    expect(cut.steps.slice(0, 3).map((s) => s.seq)).toEqual([10, 12, 13])
    expect(cut.stretch).toEqual({ from: steps[12].at, to: steps[29].at, whole: false })
    expect(frameRefFor(cut.steps, cut.frame_ranges, 1)).toBe('f10')
    const sc = { states: [{ id: 'menu' }, { id: 'list' }], edges: [{ from: 'menu', event: 'go', to: 'list' }] } as never
    for (const seq of [12, 20, 29]) {
      const [a, b] = [steps.findIndex((s) => s.seq === seq), cut.steps.findIndex((s) => s.seq === seq)]
      expect(dwellUpTo(cut.steps, b, cut.before)).toEqual(dwellUpTo(steps, a))
      expect(pairEdges(sc, cut.steps.slice(0, b + 1), cut.before.fired)).toEqual(pairEdges(sc, steps.slice(0, a + 1)))
    }
    expect(all.before.dwell_ms).toEqual({}) // the run it was made from is untouched
  })

  it('trimming twice is the same as once', () => {
    const steps = Array.from({ length: 40 }, (_, i) => step(i, i % 8 < 4 ? 'menu' : 'list', { frame: i % 4 ? null : `f${i}`, fired: i % 8 === 4 ? ['go'] : [] }))
    // (a step that changes the state or fires always has a frame)
    const once = trimmed(run(steps), 25)
    const some = trimmed(run(steps), 11)
    const twice = trimmed(some, some.steps.findIndex((s) => s.seq === 25))
    expect(twice).toEqual(once)
  })

  it('frame states keep their steps', () => {
    const r = run([step(0, 'menu'), step(1, 'menu', { frame: 'a' }), step(2, 'menu'), step(3, 'menu', { frame: 'b' }), step(4, 'menu')])
    r.frame_ranges = [[0, 0, null], [1, 2, false], [3, 4, true]]
    const cut = trimmed(r, 2)
    expect(cut.steps.map((s, i) => [s.seq, frameStateAt(cut.frame_ranges, i)])).toEqual([[1, 'cleared'], [2, 'cleared'], [3, 'kept'], [4, 'kept']])
  })

  it('a run of minutes has bars by the second, longer ones as it goes on', () => {
    const seconds = new Map()
    for (let i = 0; i < 600; i++) tally(seconds, step(i, 'menu', { acts: i % 2 ? [] : [{} as never], refused: i === 7 ? [['go', 'x']] : [] }))
    const of = (s: number) => { const b = fineBars(seconds, s * 1000); return [b.ms / 1000, b.buckets.length] }
    expect([of(600)[0], of(90)[0], of(30)[0], of(2400)[0]]).toEqual([10, 2, 1, 30])
    expect(of(600)[1]).toBeLessThanOrEqual(81)
    const { buckets } = fineBars(seconds, 600_000)
    expect([buckets.reduce((n, b) => n + b.steps, 0), buckets.reduce((n, b) => n + b.acts, 0), buckets.reduce((n, b) => n + b.warns, 0)]).toEqual([600, 300, 1])
  })

  it('bars that come to stand for more run together: the pieces are the old ones, then the new', () => {
    const bars = (ms: number, ...acts: number[]) => drawnBars({ ms, buckets: acts.map((n, i) => ({ t: i * ms, steps: n, acts: n, refused: 0, warns: 0, errors: 0, shed: 0 })) })
    // two to one, where a piece is an old bar
    const [a, b] = [bars(1, 2, 4, 0, 4), bars(2, 6, 4)]
    expect(cutBars(a, b, 'old')).toEqual(a)
    expect(cutBars(a, b, 'now').map((p) => [p.from, p.h, p.gap])).toEqual([[0, 1, false], [1, 1, true], [2, 4 / 6, false], [3, 4 / 6, true]])
    // five to two: the middle one is cut
    const [c, d] = [bars(2, 1, 2, 4, 2, 1), bars(5, 5, 5)]
    expect(cutBars(c, d, 'old').map((p) => [p.from, p.to, p.h, p.gap])).toEqual([[0, 2, 0.25, true], [2, 4, 0.5, true], [4, 5, 1, false], [5, 6, 1, true], [6, 8, 0.5, true], [8, 10, 0.25, true]])
    expect(cutBars(c, d, 'now').map((p) => p.gap)).toEqual([false, false, true, false, false, true])
    // a new one past the last old one grows from nothing
    expect(cutBars(bars(1, 1), bars(2, 2, 2), 'old').map((p) => p.h)).toEqual([1, 0, 0])
  })

  it('there are no more than 80 bars, and not few either, however long the run', () => {
    const bar = (min: number) => bucketMs(min * MIN) / 1000
    expect([1, 2, 5, 12, 40, 41, 81].map(bar)).toEqual([1, 2, 5, 10, 30, 60, 120])
    expect([10.3, 24 * 3, 24 * 30, 24 * 365].map((h) => bar(h * 60) / 60)).toEqual([10, 60, 12 * 60, 5 * 24 * 60])
    for (let min = 2; min < 60 * 24 * 60; min *= 1.1) {
      const n = (min * 60) / bar(min)
      expect(n).toBeLessThanOrEqual(80)
      expect(n).toBeGreaterThan(25)
    }
  })
})

describe('a time picked by a drag over the overview', () => {
  const MIN = 60_000
  const run = { from: 0, to: 600 * MIN }
  // ten minutes a bar, 1000 steps in each; nothing in the 100 minutes from 200
  const buckets = Array.from({ length: 60 }, (_, i) => ({ t: i * 10 * MIN, steps: 1000, acts: 0, refused: 0, warns: 0, errors: 0, shed: 0 }))
    .filter((b) => b.t < 200 * MIN || b.t >= 300 * MIN)
  const pick = (a: number, b: number) => { const s = picked(a * MIN, b * MIN, run, buckets, 10 * MIN); return [s.from / MIN, s.to / MIN] }

  it('is what was dragged over, either way', () => {
    expect(pick(10, 47)).toEqual([10, 47])
    expect(pick(47, 10)).toEqual([10, 47])
  })
  it('is at least a second, also at an end of the run', () => {
    const ms = (a: number, b: number) => { const s = picked(a, b, run, buckets, 10 * MIN); return [s.from, s.to] }
    expect(ms(5000, 5010)).toEqual([5000, 6000])
    expect(ms(5000, 4990)).toEqual([4000, 5000])
    expect(ms(run.to, run.to)).toEqual([run.to - 1000, run.to])
    expect(ms(0, -5)).toEqual([0, 1000])
    expect([20_000, 59_900, 37 * MIN, 90 * MIN].map((x) => lengthName((k, { n }) => `${n} ${k}`, x))).toEqual(['20 range.sec', '1 range.min', '37 range.min', '1.5 range.hour'])
  })
  it('stops growing at the most steps held, on the side it grows', () => {
    expect(pick(5, 190)).toEqual([5, 105])
    expect(pick(190, 5)).toEqual([90, 190])
  })
  it('time the run stood still costs no steps', () => {
    expect(pick(150, 340)).toEqual([150, 340])
    expect(pick(150, 500)).toEqual([150, 350])
  })
})
