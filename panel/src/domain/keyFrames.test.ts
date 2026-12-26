import { describe, expect, it } from 'vitest'
import type { IncidentStep, UiIncident, UiStep } from '../api/contract'
import { albumGroups, firedIn, incidentAt, incidentIndex, keyFrames, recoveredIndex, storyFrames } from './keyFrames'

const step = (seq: number, state: string | null, over: Partial<UiStep> = {}): UiStep => ({
  seq, t_ms: seq * 100, at: seq * 100, state, fired: [], refused: [], status: 'running', pause: null, frame: `f${seq}`,
  swapped: false, version: 1, rules: null, memory: {}, reads: null, identify: null, lookalikes: null, ...over,
})

describe('incidentAt and incidentIndex', () => {
  const incs = [{ id: 'a', seq: 4 }, { id: 'b', seq: 4 }, { id: 'c', seq: 9 }] as UiIncident[]
  it('the first incident on a step, none elsewhere', () => {
    expect(incidentAt(incs, 4)?.id).toBe('a')
    expect(incidentAt(incs, 5)).toBeNull()
    expect(incidentAt(incs, null)).toBeNull()
    expect(incidentAt(undefined, 4)).toBeNull()
  })
  it('the first step with its seq (the stop marker repeats it)', () => {
    const steps = [step(0, 'menu'), step(1, null, { status: 'paused' }), step(1, null, { status: 'stopped' })]
    expect(incidentIndex(steps, 1)).toBe(1)
    expect(incidentIndex(steps, 7)).toBe(-1)
  })
})

describe('recoveredIndex', () => {
  const st = (seq: number, status: string) => ({ seq, status }) as unknown as UiStep
  it('is the first step after the incident where the run goes on; -1 when it never does', () => {
    const steps = [st(0, 'running'), st(1, 'paused'), st(2, 'paused'), st(3, 'expecting'), st(4, 'running')]
    expect(recoveredIndex(steps, { seq: 1, recovered: true })).toBe(3)
    expect(recoveredIndex(steps, { seq: 1, recovered: false })).toBe(-1)
    expect(recoveredIndex([st(1, 'paused'), st(1, 'stopped')], { seq: 1, recovered: true })).toBe(-1)
  })
})

describe('keyFrames', () => {
  it('the last recognised step before, every unrecognised step between, the incident, the first step after', () => {
    const steps = [
      step(0, 'menu'),
      step(1, 'list'),
      step(2, null, { fired: ['dismiss'] }),
      step(3, null),
      step(4, null, { status: 'paused' }),
      step(5, 'list'),
    ]
    const k = keyFrames(steps, 4)!
    expect(k.before).toEqual({ role: 'before', idx: 1, seq: 1, state: 'list', fired: null })
    expect(k.lost).toEqual([
      { role: 'lost', idx: 2, seq: 2, state: null, fired: 'dismiss' },
      { role: 'lost', idx: 3, seq: 3, state: null, fired: null },
    ])
    expect(k.incident).toEqual({ role: 'incident', idx: 4, seq: 4, state: null, fired: null })
    expect(k.after).toEqual({ role: 'after', idx: 5, seq: 5, state: 'list', fired: null })
  })

  it('no recognised step before: no before, and every step before it is lost', () => {
    const steps = [step(0, null), step(1, null, { status: 'paused' })]
    expect(keyFrames(steps, 1)!.before).toBeNull()
    expect(keyFrames(steps, 1)!.lost.map((f) => f.seq)).toEqual([0])
    expect(keyFrames(steps, 0)!.before).toBeNull()
    expect(keyFrames(steps, 0)!.lost).toEqual([])
  })

  it('the stop marker and the repeat of the incident seq are no later screen', () => {
    const steps = [step(0, 'menu'), step(1, null, { status: 'paused' }), step(1, null, { status: 'stopped' })]
    expect(keyFrames(steps, 1)!.after).toBeNull()
    const more = [...steps.slice(0, 2), step(2, null, { status: 'held' }), step(2, null, { status: 'stopped' })]
    expect(keyFrames(more, 1)!.after).toMatchObject({ role: 'after', idx: 2, seq: 2, state: null })
  })

  it("a step's own record names what it tried; where it does not (a run that observes), the incident's trace does", () => {
    const steps = [step(0, 'menu'), step(1, null, { fired: ['own'] }), step(2, null), step(3, null, { status: 'paused' })]
    const said = firedIn([
      { seq: 1, kind: 'would_fire', detail: { event: 'ignored: the step says' } },
      { seq: 2, kind: 'would_fire', detail: { event: 'dismiss' } },
      { seq: 3, kind: 'pause', detail: { event: 'not a decision' } },
    ])
    expect(keyFrames(steps, 3, said)!.lost.map((f) => f.fired)).toEqual(['own', 'dismiss'])
    expect(keyFrames(steps, 3, said)!.incident.fired).toBeNull()
  })

  it('a trace entry of another shape is skipped, not thrown on', () => {
    const odd = [{ kind: 'fire' }, { kind: 'fire', seq: 1, detail: null }, { kind: 'fire', seq: 1, detail: { event: 3 } }]
    expect(firedIn(odd).size).toBe(0)
  })

  it('no step at that index: nothing', () => {
    expect(keyFrames([step(0, 'menu')], -1)).toBeNull()
    expect(keyFrames([step(0, 'menu')], 1)).toBeNull()
    expect(keyFrames([], 0)).toBeNull()
  })
})

describe('albumGroups', () => {
  it('start, then the lost steps grouped by what they tried in a row, then the end (the incident and the step after)', () => {
    const steps = [
      step(0, 'menu'),
      ...[1, 2, 3, 4].map((s) => step(s, null, { fired: ['dismiss_unknown'] })),
      step(5, null),
      step(6, null),
      step(7, null, { fired: ['dismiss_unknown'] }),
      step(8, null, { status: 'paused' }),
      step(9, 'list'),
    ]
    const g = albumGroups(keyFrames(steps, 8)!)
    expect(g.map((x) => [x.part, x.act, x.frames.map((f) => f.seq)])).toEqual([
      ['start', null, [0]],
      ['lost', 'dismiss_unknown', [1, 2, 3, 4]],
      ['lost', null, [5, 6]],
      ['lost', 'dismiss_unknown', [7]],
      ['end', null, [8, 9]],
    ])
    // ids stay apart
    expect(new Set(g.map((x) => x.id)).size).toBe(g.length)
  })

  it('no start without a recognised step, no lost groups without lost steps; the end is always there', () => {
    const g = albumGroups(keyFrames([step(0, null, { status: 'paused' })], 0)!)
    expect(g.map((x) => x.part)).toEqual(['end'])
    expect(g[0].frames.map((f) => f.role)).toEqual(['incident'])
  })
})

describe('storyFrames', () => {
  const told = (seq: number, state: string | null, over: Partial<IncidentStep> = {}): IncidentStep => ({
    seq, state, closest: null, action: null, click: null, changed: null, frame: `run/r/s${seq}.png`, ...over,
  })
  // the daemon's story: #10 menu, #11-#13 lost, #14 the incident
  const story = [told(10, 'menu'), told(11, null, { action: 'tap', click: [5, 6] }), told(12, null, { action: 'tap', frame: null }), told(13, null), told(14, null)]

  it('tells the whole story when the part held starts in the middle of it', () => {
    // held: #12 to #15 only (a drawn span, or the window of a long run)
    const steps = [step(12, null), step(13, null), step(14, null, { status: 'paused' }), step(15, 'menu')]
    const k = storyFrames(story, steps, 14)!
    expect(k.before).toMatchObject({ seq: 10, state: 'menu', idx: -1, ref: 'run/r/s10.png' })
    expect(k.lost.map((f) => [f.seq, f.idx, f.fired])).toEqual([[11, -1, 'tap'], [12, 0, 'tap'], [13, 1, null]])
    // a step that kept no frame of its own shows the one before it
    expect(k.lost.map((f) => f.ref)).toEqual(['run/r/s11.png', 'run/r/s11.png', 'run/r/s13.png'])
    expect(k.lost[0].click).toEqual([5, 6])
    expect(k.incident).toMatchObject({ seq: 14, idx: 2, ref: 'run/r/s14.png' })
    // the step after is the run's own, its picture read from the run
    expect(k.after).toMatchObject({ seq: 15, idx: 3, state: 'menu' })
    expect(k.after!.ref).toBeUndefined()
  })

  it('is the same whatever part of the run is held', () => {
    const whole = [step(9, 'menu'), ...[10, 11, 12, 13].map((n) => step(n, n === 10 ? 'menu' : null)), step(14, null, { status: 'paused' })]
    const part = [step(13, null), step(14, null, { status: 'paused' })]
    const seqs = (k: ReturnType<typeof storyFrames>) => albumGroups(k!).flatMap((g) => g.frames.map((f) => f.seq))
    expect(seqs(storyFrames(story, part, 14))).toEqual([10, 11, 12, 13, 14])
    expect(seqs(storyFrames(story, whole, 14))).toEqual(seqs(storyFrames(story, part, 14)))
  })

  it("no story, or one that does not end on the incident: nothing, so the run's own steps tell it", () => {
    expect(storyFrames([], [step(14, null)], 14)).toBeNull()
    expect(storyFrames(story, [step(20, null)], 20)).toBeNull()
  })
})
