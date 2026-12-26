import { describe, expect, it } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import type { UiRule, UiRun, UiScenario, UiStep } from '../api/contract'
import { dwellUpTo, firedAt, pairEdges, trail } from './edges'

const doc = (): UiRun => structuredClone(toy) as unknown as UiRun

function scenario(edges: [string, string, string][], states = ['a', 'b', 'c']): UiScenario {
  const base = doc().scenario
  return {
    ...base,
    states: states.map((id) => ({ id, title: null, sketch: null, identify: [], perceive: [], events: [] })),
    global_events: [],
    on_unknown: [],
    edges: edges.map(([from, event, to]) => ({ from, event, to })),
  }
}

function step(seq: number, state: string | null, fired: string[] = [], rules: UiRule[] | null = null, t = seq * 100): UiStep {
  return {
    seq, t_ms: t, at: t, state, fired, refused: [], status: 'running', pause: null, frame: null, swapped: false,
    version: null, rules, memory: {}, reads: null, identify: null, lookalikes: null,
  }
}
const rule = (event_id: string, outcome: UiRule['outcome']): UiRule => ({ event_id, kind: 'screen', outcome, blocker: null, conditions: [] })

describe('pairEdges', () => {
  it('pairEdges merges both directions into one edge with per-event counts', () => {
    const s = scenario([
      ['b', 'back', 'a'],
      ['a', 'go', 'b'],
      ['a', 'go2', 'b'],
      ['b', 'on', 'c'],
    ])
    const steps = [step(0, 'a', ['go']), step(1, 'b', ['back']), step(2, 'a', ['go']), step(3, 'b', ['on']), step(4, 'c')]
    const e = pairEdges(s, steps)
    expect(e).toHaveLength(2)
    const ab = e.find((x) => x.a === 'a' && x.b === 'b')!
    expect(ab.count).toBe(3)
    expect(ab.events).toEqual([
      { id: 'back', from: 'b', to: 'a', count: 1 },
      { id: 'go', from: 'a', to: 'b', count: 2 },
      { id: 'go2', from: 'a', to: 'b', count: 0 },
    ])
    expect(e.find((x) => x.a === 'b' && x.b === 'c')!.count).toBe(1)
  })

  it('names the earlier state of the file first and drops self loops', () => {
    const s = scenario([['c', 'x', 'a'], ['a', 'stay', 'a']])
    expect(pairEdges(s, []).map((x) => [x.a, x.b])).toEqual([['a', 'c']])
  })

  it('pairEdges counts observe runs from rules', () => {
    const d = doc()
    const e = pairEdges(d.scenario, d.run!.steps)
    const by = (a: string, b: string) => e.find((x) => x.a === a && x.b === b)!
    expect(by('menu', 'list').count).toBe(2)
    expect(by('list', 'result').events.find((x) => x.id === 'pick_row_1')!.count).toBe(1)
    expect(by('list', 'result').count).toBe(1)
    expect(by('menu', 'result').count).toBe(1)
  })

  it('a fired event in the wrong state does not count', () => {
    const s = scenario([['a', 'go', 'b']])
    expect(pairEdges(s, [step(0, 'b', ['go'])])[0].count).toBe(0)
  })
})

describe('firedAt', () => {
  it('uses fired, else the rules that fired', () => {
    expect(firedAt(step(0, 'a', ['x']))).toEqual(['x'])
    expect(firedAt(step(0, 'a', [], [rule('y', 'fired'), rule('z', 'blocked')]))).toEqual(['y'])
    expect(firedAt(step(0, 'a'))).toEqual([])
  })
})

describe('trail', () => {
  it('lists the last transitions up to the step, newest first', () => {
    const steps = [step(0, 'a'), step(1, 'b'), step(2, null), step(3, 'c'), step(4, 'a'), step(5, 'b'), step(6, 'c')]
    expect(trail(steps, 5)).toEqual([
      { from: 'a', to: 'b', at: 5 },
      { from: 'c', to: 'a', at: 4 },
      { from: 'a', to: 'b', at: 1 },
    ])
    expect(trail(steps, 0)).toEqual([])
  })
})

describe('dwellUpTo', () => {
  it('adds each step up to the next one, only as far as the step', () => {
    const d = doc()
    const all = dwellUpTo(d.run!.steps, d.run!.steps.length - 1)
    expect(all.by).toEqual(d.run!.dwell_ms)
    expect(all.total).toBe(600)
    const early = dwellUpTo(d.run!.steps, 1)
    expect(early.by).toEqual({ menu: 100 })
    expect(early.total).toBe(100)
  })
})
