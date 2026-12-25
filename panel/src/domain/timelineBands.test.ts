import { describe, expect, it } from 'vitest'
import type { FrameRange, UiIncident, UiStep } from '../api/contract'
import { bands, formatDuration, indexAt, positions } from './timelineBands'

const step = (seq: number, state: string | null, t = seq * 100): UiStep => ({
  seq, t_ms: t, at: t, state, fired: [], refused: [], status: 'running', pause: null, frame: null,
  swapped: false, version: 1, rules: null, memory: {}, reads: null, identify: null, lookalikes: null,
})
const incident = (seq: number): UiIncident => ({ id: `i${seq}`, seq, kind: 'unknown_state', reason: 'r', mode: null, recovered: false, at: null, near: null, back: null })

describe('timelineBands', () => {
  it('merges runs of one state and one frame state', () => {
    const steps = ['a', 'a', 'b', 'b', 'b', null].map((s, i) => step(i, s))
    const ranges: FrameRange[] = [[0, 0, null], [1, 3, false], [4, 5, true]]
    expect(bands(steps, ranges, []).bands).toEqual([
      { from: 0, to: 0, state: 'a', frame: 'none', dim: false, kind: 'state' },
      { from: 1, to: 1, state: 'a', frame: 'cleared', dim: false, kind: 'state' },
      { from: 2, to: 3, state: 'b', frame: 'cleared', dim: false, kind: 'state' },
      { from: 4, to: 4, state: 'b', frame: 'kept', dim: false, kind: 'state' },
      { from: 5, to: 5, state: null, frame: 'kept', dim: false, kind: 'unknown' },
    ])
  })

  it('ticks are incident seqs as step indexes (the first step of a repeated seq)', () => {
    const steps = [step(0, 'a'), step(1, 'a'), step(2, null), step(2, null)]
    expect(bands(steps, [[0, 3, true]], [incident(2), incident(9)]).ticks).toEqual([2])
  })

  it('a held, paused or yielded step is a wait; a step expecting a screen is transit; other unknown steps are unknown', () => {
    const steps = [step(0, 'a'), { ...step(1, null), status: 'held' as const }, { ...step(2, null), status: 'yielded' as const }, { ...step(3, null), status: 'expecting' as const }, step(4, null), { ...step(5, 'a'), status: 'paused' as const }]
    expect(bands(steps, [[0, 5, true]], []).bands.map((b) => [b.from, b.to, b.kind])).toEqual([[0, 0, 'state'], [1, 2, 'wait'], [3, 3, 'transit'], [4, 4, 'unknown'], [5, 5, 'wait']])
  })

  it('a tick whose incidents all recovered is listed as recovered', () => {
    const steps = [step(0, 'a'), step(1, null), step(2, null)]
    const ok = { ...incident(2), id: 'ok', recovered: true }
    expect(bands(steps, [[0, 2, true]], [incident(1), ok])).toMatchObject({ ticks: [1, 2], recovered: [2] })
    expect(bands(steps, [[0, 2, true]], [ok, { ...incident(2), id: 'open' }]).recovered).toEqual([])
  })

  it('a match hook splits bands and dims the steps it rejects', () => {
    const steps = ['a', 'a', 'a'].map((s, i) => step(i, s))
    const out = bands(steps, [[0, 2, true]], [], (i) => i === 1).bands
    expect(out.map((b) => [b.from, b.to, b.dim])).toEqual([[0, 0, true], [1, 1, false], [2, 2, true]])
  })

  it('is empty for no steps', () => {
    expect(bands([], [], [])).toEqual({ bands: [], ticks: [], recovered: [] })
  })

  it('positions follow time; equal times fall back to even spacing', () => {
    const p = positions([step(0, 'a', 100), step(1, 'a', 200), step(2, 'a', 400)])
    // the last step gets the mean step length (150 ms), so the track spans 450 ms
    ;[0, 100 / 450, 300 / 450, 1].forEach((v, k) => expect(p[k]).toBeCloseTo(v, 9))
    expect(Array.from(positions([step(0, 'a', 5), step(1, 'a', 5)]))).toEqual([0, 0.5, 1])
    expect(Array.from(positions([step(0, 'a', 5)]))).toEqual([0, 1])
    expect(indexAt(p, 0.5)).toBe(1)
    expect(indexAt(p, 0)).toBe(0)
    expect(indexAt(p, 0.99)).toBe(2)
  })

  it('over a time of day: what stood still is as long as it was, also at both ends', () => {
    const s = [step(0, 'a', 0), { ...step(1, 'a', 1000), status: 'paused' as const }, step(2, 'a', 50_000), { ...step(3, 'a', 51_000), status: 'held' as const }]
    // from 10 s to 110 s: step 1's wait comes in from before it, step 3's goes on past it
    const p = positions(s, { from: 10_000, to: 110_000 })
    ;[0, 0, 0.4, 0.41, 1].forEach((v, k) => expect(p[k]).toBeCloseTo(v, 9))
    expect(Array.from(positions([s[1]], { from: 10_000, to: 20_000 }))).toEqual([0, 1])
    // the newest step, at the very end, still has a width
    const live = Array.from({ length: 11 }, (_, i) => step(i, 'a', i * 1000))
    expect(1 - positions(live, { from: 0, to: 10_000 })[10]).toBeGreaterThan(0.005)
  })

  it('formats durations like the run clock', () => {
    expect(formatDuration(0)).toBe('0.0s')
    expect(formatDuration(1500)).toBe('1.5s')
    expect(formatDuration(12_000)).toBe('12s')
    expect(formatDuration(64_000)).toBe('1m04')
    expect(formatDuration(3_720_000)).toBe('1h02')
  })
})
