import { describe, expect, it } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import type { UiRun } from '../api/contract'
import { noDestEvents } from './noDest'

const doc = (): UiRun => structuredClone(toy) as unknown as UiRun

// The demo's 去向未宣告 (data.js noDest): a state's event that can take the game to another screen
// and declares nowhere to go, or one that fired and was followed by a state it does not declare.
describe('events with no declared destination', () => {
  it('none in the toy: every state event that clicks says where it goes', () => {
    const d = doc()
    expect([...noDestEvents(d.scenario, d.run!.steps)]).toEqual([])
  })
  it('a click with no expect has none; a wait with no expect stays put, so it is fine', () => {
    const d = doc()
    const menu = d.scenario.states.find((s) => s.id === 'menu')!
    menu.events[0].expect = null
    const list = d.scenario.states.find((s) => s.id === 'list')!
    list.events[0].expect = null
    list.events[0].actions = [{ ...list.events[0].actions[0], node: 'core.wait' }]
    expect([...noDestEvents(d.scenario, d.run!.steps)]).toEqual(['start'])
  })
  it('one that fired and was followed by a state it does not declare (steps with no state between are skipped)', () => {
    const d = doc()
    const steps = d.run!.steps
    // menu fires start, then (after a step with no state) the run is in result, not list
    steps[0].state = 'menu'
    steps[0].fired = ['start']
    steps[1].state = null
    steps[2].state = 'result'
    expect([...noDestEvents(d.scenario, steps)]).toEqual(['start'])
  })
  it('never an any-time event', () => {
    const d = doc()
    d.scenario.global_events[0].expect = null
    expect([...noDestEvents(d.scenario, d.run!.steps)]).toEqual([])
  })
})
