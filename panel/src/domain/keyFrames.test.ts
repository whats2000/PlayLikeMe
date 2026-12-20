import { describe, expect, it } from 'vitest'
import type { UiIncident, UiStep } from '../api/contract'
import { albumGroups, firedIn, incidentAt, incidentIndex, keyFrames, recoveredIndex } from './keyFrames'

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
