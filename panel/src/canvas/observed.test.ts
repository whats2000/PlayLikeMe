import { describe, expect, it } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import type { UiRun } from '../api/contract'
import { observedPairs } from './observed'
import { build, update } from './level1'

const doc = (): UiRun => structuredClone(toy) as unknown as UiRun
const prefs = { positions: {}, fold: () => null }

// The demo draws a transition the run made between two states with no declared edge between them
// as a dashed wire (data.js:92, graph.js:450-455), and says how often and on which steps.
describe('observed transitions', () => {
  it('none when every change the run made has a declared edge', () => {
    const d = doc()
    expect(observedPairs(d.scenario, d.run!.steps)).toEqual([])
  })
  it('a change with no declared edge between the two states, in either direction, with its steps', () => {
    const d = doc()
    const steps = d.run!.steps
    // nothing declares result–menu any more; the run went result → menu on step 3, and menu → result
    // on step 2 across a step with no state
    d.scenario.edges = d.scenario.edges.filter((e) => e.event !== 'ok')
    steps[1].state = null
    const obs = observedPairs(d.scenario, steps)
    expect(obs).toEqual([
      {
        a: 'menu',
        b: 'result',
        ts: [
          { from: 'menu', to: 'result', n: 1, seqs: [steps[2].seq] },
          { from: 'result', to: 'menu', n: 1, seqs: [steps[3].seq] },
        ],
      },
    ])
  })
  it('counted over the whole run, also when none of its steps is held', () => {
    const d = doc()
    d.scenario.edges = d.scenario.edges.filter((e) => e.event !== 'ok')
    expect(observedPairs(d.scenario, [], { menu: { result: 900 } })).toEqual([
      { a: 'menu', b: 'result', ts: [{ from: 'menu', to: 'result', n: 900, seqs: [] }] },
    ])
  })
  it('level 1 adds it as a dashed wire of its own, and drops it when it is gone', () => {
    const d = doc()
    d.scenario.edges = d.scenario.edges.filter((e) => e.event !== 'ok')
    const g = build(d, {}, prefs)
    const o = g.links1.filter((l) => l.obs)
    expect(o.map((l) => [l.edge.a, l.edge.b, l.obs!.length])).toEqual([['menu', 'result', 1]])
    const n = g.links1.length
    d.run!.steps[3].state = null
    d.run!.moves = {}
    update(g, d, d.run!.steps.length - 1, {})
    expect(g.links1.filter((l) => l.obs)).toEqual([])
    expect(g.links1.length).toBe(n - 1)
  })
})
