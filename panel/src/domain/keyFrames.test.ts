import { describe, expect, it } from 'vitest'
import type { UiIncident, UiStep } from '../api/contract'
import { decisionsBefore, incidentAt, incidentIndex, keyFrames } from './keyFrames'

const step = (seq: number, state: string | null, over: Partial<UiStep> = {}): UiStep => ({
  seq, t_ms: seq * 100, state, fired: [], refused: [], status: 'running', pause: null, frame: `f${seq}`,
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

describe('keyFrames', () => {
  it('the last recognised step before, the incident, the first step after', () => {
    const steps = [step(0, 'menu'), step(1, 'list'), step(2, null), step(3, null, { status: 'paused' }), step(4, 'list')]
    const k = keyFrames(steps, 3)!
    // step 2 was an unknown screen: the screen before the incident is the last one the run knew
    expect(k.before).toEqual({ role: 'before', idx: 1, seq: 1, state: 'list' })
    expect(k.incident).toEqual({ role: 'incident', idx: 3, seq: 3, state: null })
    expect(k.after).toEqual({ role: 'after', idx: 4, seq: 4, state: 'list' })
  })

  it('no recognised step before: no before', () => {
    const steps = [step(0, null), step(1, null, { status: 'paused' })]
    expect(keyFrames(steps, 1)!.before).toBeNull()
    expect(keyFrames(steps, 0)!.before).toBeNull()
  })

  it('the stop marker and the repeat of the incident seq are no later screen', () => {
    const steps = [step(0, 'menu'), step(1, null, { status: 'paused' }), step(1, null, { status: 'stopped' })]
    expect(keyFrames(steps, 1)!.after).toBeNull()
    // a later stop marker is skipped too, the screen before it counts
    const more = [...steps.slice(0, 2), step(2, null, { status: 'held' }), step(2, null, { status: 'stopped' })]
    expect(keyFrames(more, 1)!.after).toEqual({ role: 'after', idx: 2, seq: 2, state: null })
  })

  it('a later step the run did not recognise is still the one after (the run stayed stuck)', () => {
    const steps = [step(0, 'menu'), step(1, null, { status: 'paused' }), step(2, null, { status: 'held' })]
    expect(keyFrames(steps, 1)!.after!.state).toBeNull()
  })

  it('no step at that index: nothing', () => {
    expect(keyFrames([step(0, 'menu')], -1)).toBeNull()
    expect(keyFrames([step(0, 'menu')], 1)).toBeNull()
    expect(keyFrames([], 0)).toBeNull()
  })
})

describe('decisionsBefore', () => {
  const steps = Array.from({ length: 9 }, (_, i) => step(i, i % 2 ? 'list' : 'menu'))

  it('the last n steps before the incident, oldest first', () => {
    expect(decisionsBefore(steps, 8, []).map((d) => d.seq)).toEqual([2, 3, 4, 5, 6, 7])
    expect(decisionsBefore(steps, 3, []).map((d) => d.seq)).toEqual([0, 1, 2])
    expect(decisionsBefore(steps, 8, [], 2).map((d) => d.seq)).toEqual([6, 7])
  })

  it('nothing before the first step', () => {
    expect(decisionsBefore(steps, 0, [])).toEqual([])
    expect(decisionsBefore([], 0, [])).toEqual([])
  })

  it("the step's own record names the rule; else the trace's fire and would_fire entries do", () => {
    const s = [step(0, 'menu', { fired: ['start'] }), step(1, 'list'), step(2, 'menu'), step(3, null)]
    const trace = [
      { seq: 0, kind: 'would_fire', detail: { event: 'ignored: the step says' } },
      { seq: 1, kind: 'would_fire', detail: { event: 'pick' } },
      { seq: 2, kind: 'unknown', detail: { why: 'x' } },
      { seq: 3, kind: 'pause', detail: { event: 'not a decision' } },
    ]
    expect(decisionsBefore(s, 3, trace)).toEqual([
      { seq: 0, state: 'menu', fired: 'start' },
      { seq: 1, state: 'list', fired: 'pick' },
      { seq: 2, state: 'menu', fired: null },
    ])
  })

  it('a trace entry of another shape is skipped, not thrown on', () => {
    const odd = [{ kind: 'fire' }, { kind: 'fire', seq: 1, detail: null }, { kind: 'fire', seq: 1, detail: { event: 3 } }]
    expect(decisionsBefore([step(0, 'menu'), step(1, 'list'), step(2, null)], 2, odd).map((d) => d.fired)).toEqual([null, null])
  })
})
