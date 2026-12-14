import { describe, expect, it } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import type { UiRun } from '../api/contract'
import { build, groupsOf, lanesOf, statesOf, update } from './level1'

const doc = (): UiRun => structuredClone(toy) as unknown as UiRun
const prefs = { positions: {}, fold: () => null }

describe('level 1', () => {
  it('level 1 draws faint states without a run', () => {
    const d = doc()
    d.run = null
    const g = build(d, {}, prefs)
    const states = statesOf(g)
    expect(states.map((n) => n.sid)).toEqual(['menu', 'list', 'result'])
    for (const n of states) {
      expect(n.faint).toBe(true)
      expect(n.src).toBe('never')
      expect(n.lit).toBe(false)
    }
  })

  it('a state the run has not reached shows its recorded frame, marked', () => {
    const d = doc()
    const g = build(d, { list: { frame: 'run/old/abc', run: 'old', seq: 4 } }, prefs)
    update(g, d, 0, { list: { frame: 'run/old/abc', run: 'old', seq: 4 } })
    const list = statesOf(g).find((n) => n.sid === 'list')!
    expect(list.src).toBe('prev')
    expect(list.frame).toBe('run/old/abc')
    expect(list.faint).toBe(true)
    const menu = statesOf(g).find((n) => n.sid === 'menu')!
    expect(menu.src).toBe('now')
    expect(menu.lit).toBe(true)
    expect(menu.faint).toBe(false)
    expect(statesOf(g).find((n) => n.sid === 'result')!.src).toBe('never')
  })

  it('the current state is lit and the last three transitions are ranked', () => {
    const d = doc()
    const g = build(d, {}, prefs)
    update(g, d, 3, {})
    expect(statesOf(g).find((n) => n.sid === 'menu')!.lit).toBe(true)
    const links = g.links1
    const rank = (a: string, b: string) => links.find((l) => l.edge.a === a && l.edge.b === b)!.rank
    expect(rank('menu', 'result')).toBe(0)
    expect(rank('list', 'result')).toBe(1)
    expect(rank('menu', 'list')).toBe(2)
    // counts follow the step
    update(g, d, 1, {})
    expect(links.find((l) => l.edge.a === 'menu' && l.edge.b === 'list')!.edge.count).toBe(1)
    expect(rank('menu', 'result')).toBe(-1)
  })

  it('an incident badge is red until recovered', () => {
    const d = doc()
    d.run!.steps[6].state = 'result'
    const g = build(d, {}, prefs)
    update(g, d, 7, {})
    expect(statesOf(g).find((n) => n.sid === 'result')!.badge).toBe('bad')
    d.run!.incidents[0].recovered = true
    update(g, d, 7, {})
    expect(statesOf(g).find((n) => n.sid === 'result')!.badge).toBe('ok')
  })

  it('the any time group holds the global and unknown-screen events', () => {
    const d = doc()
    const g = build(d, {}, prefs)
    expect(lanesOf(g).map((n) => n.eid)).toEqual(['close_popup'])
    const any = groupsOf(g).find((x) => x.key === 'g:any')!
    expect(any.members.map((n) => n.title)).toEqual(['close_popup'])
  })

  it('states with no edge in or out go to the may-appear group', () => {
    const d = doc()
    d.scenario.states.push({ id: 'popup', title: null, sketch: null, identify: [], perceive: [], events: [] })
    const g = build(d, {}, prefs)
    const maybe = groupsOf(g).find((x) => x.key === 'g:maybe')!
    expect(maybe.members.map((n) => n.title)).toEqual(['popup'])
  })

  it('a saved position wins over the automatic one', () => {
    const d = doc()
    const g = build(d, {}, { positions: { 's:list': { pos: [999, 888] } }, fold: () => null })
    expect([...statesOf(g).find((n) => n.sid === 'list')!.pos]).toEqual([999, 888])
  })
})

describe('state node body (the demo’s)', () => {
  it('keeps the port line in a band above the picture, inset 8, with a 30 px footer', async () => {
    const { pictureRect, BAND, FOOT } = await import('./nodes/StateNode')
    const { PORT_Y, STATE_H } = await import('./level1')
    const [x, y, w, h] = pictureRect(200, STATE_H)
    expect(BAND).toBe(24)
    expect(FOOT).toBe(30)
    expect([x, y, w]).toEqual([8, 24, 184])
    // a 3.6 px ring on the port line clears the picture
    expect(PORT_Y + 3.6).toBeLessThan(y)
    expect(y + h + FOOT).toBe(STATE_H)
  })
})
