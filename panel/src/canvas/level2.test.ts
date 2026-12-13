import { describe, expect, it } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import type { UiRule, UiRun } from '../api/contract'
import { build, focusGroup, linkEnds, nodesOf, update, wantFold } from './level2'

const doc = (): UiRun => structuredClone(toy) as unknown as UiRun
const stateOf = (d: UiRun, id: string) => d.scenario.states.find((s) => s.id === id)!
const rulesAt = (d: UiRun, i: number) => d.run!.steps[i].rules as UiRule[]

describe('level 2', () => {
  it('level2 orders groups by priority', () => {
    const d = doc()
    const g = build(stateOf(d, 'list'), d.scenario.global_events, d.scenario.on_unknown, rulesAt(d, 1), 'run/x/f')
    // the global events are checked first, then the state's own events in their order
    expect(g.groups2.map((gr) => gr.eid)).toEqual(['close_popup', 'pick_row_0', 'pick_row_1', 'pick_row_2'])
    expect(g.groups2.map((gr) => gr.prio)).toEqual([1, 2, 3, 4])
    // stacked top to bottom
    const tops = g.groups2.map((gr) => gr.pos[1])
    expect([...tops].sort((a, b) => a - b)).toEqual(tops)
    // the title: <n> <event id> · <verdict>
    expect(g.groups2[1].title).toBe('2 pick_row_0 · verdict.blocked')
  })

  it('a group runs left to right: Frame, conditions, Decide, actions, Expect', () => {
    const d = doc()
    const g = build(stateOf(d, 'list'), d.scenario.global_events, [], rulesAt(d, 1), 'run/x/f')
    const gr = g.groups2.find((x) => x.eid === 'pick_row_1')!
    const cats = gr.members.map((n) => (n as unknown as { cat: string }).cat)
    expect(cats).toEqual(['frame', 'det', 'cond', 'det', 'decide', 'act', 'expect'])
    const xs = (cat: string) => nodesOf(g).filter((n) => n.fg === gr && n.cat === cat).map((n) => n.pos[0])
    expect(Math.max(...xs('frame'))).toBeLessThan(Math.min(...xs('det')))
    expect(Math.max(...xs('det'))).toBeLessThan(Math.min(...xs('decide')))
    expect(Math.max(...xs('decide'))).toBeLessThan(Math.min(...xs('act')))
    expect(Math.max(...xs('act'))).toBeLessThan(Math.min(...xs('expect')))
  })

  it('only nodes evaluated at the step show a large preview; blocked reads at its condition', () => {
    const d = doc()
    const g = build(stateOf(d, 'list'), d.scenario.global_events, [], rulesAt(d, 1), 'run/x/f')
    const of = (eid: string) => nodesOf(g).filter((n) => n.ev === eid)
    // pick_row_1 fired: its frame, both detectors and the click are evaluated
    expect(of('pick_row_1').filter((n) => n.evaluated).map((n) => n.cat)).toEqual(['frame', 'det', 'det', 'act'])
    // pick_row_0 stopped at its second condition: the third was not reached
    const c = of('pick_row_0').filter((n) => n.list === 'conditions')
    expect(c.map((n) => n.check)).toEqual(['true', 'false', 'not_reached'])
    expect(c[2].evaluated).toBe(false)
    // pick_row_2 was not reached: one line each
    expect(of('pick_row_2').some((n) => n.evaluated)).toBe(false)
    const gr = g.groups2.find((x) => x.eid === 'pick_row_0')!
    expect(gr.verdict).toEqual({ kind: 'blocked', at: 1 })
  })

  it('any-time group folds when nothing fired', () => {
    const d = doc()
    const g = build(stateOf(d, 'menu'), d.scenario.global_events, [], rulesAt(d, 0), 'run/x/f')
    const any = g.groups2.find((x) => x.eid === 'close_popup')!
    expect(any.anyTime).toBe(true)
    expect(wantFold(any, null, false)).toBe(true)
    // the state's own event never folds by itself
    expect(wantFold(g.groups2.find((x) => x.eid === 'start')!, null, false)).toBe(false)
    // a step where it fired opens it, and clears the author's own fold
    const fired = rulesAt(d, 0).map((r) => (r.event_id === 'close_popup' ? { ...r, outcome: 'fired' as const, blocker: null } : r))
    update(g, fired, 'run/x/f')
    expect(wantFold(any, true, true)).toBe(false)
    // the author's fold wins until then
    expect(wantFold(any, false, false)).toBe(false)
  })

  it('the group that decided is the one the view goes to: what fired, else the first blocked', () => {
    const d = doc()
    const g = build(stateOf(d, 'list'), d.scenario.global_events, [], rulesAt(d, 1), 'run/x/f')
    expect(focusGroup(g)!.eid).toBe('pick_row_1')
    update(g, rulesAt(d, 1).filter((r) => r.event_id !== 'pick_row_1'), 'run/x/f')
    expect(focusGroup(g)!.eid).toBe('close_popup')
  })

  it('a state never reached shows every event as not reached', () => {
    const d = doc()
    const g = build(stateOf(d, 'result'), d.scenario.global_events, [], null, null)
    expect(g.groups2.every((gr) => gr.verdict?.kind === 'not_reached' || gr.verdict === null)).toBe(true)
    expect(nodesOf(g).some((n) => n.evaluated)).toBe(false)
  })

  it('links of a folded group attach to its title bar', () => {
    const d = doc()
    const g = build(stateOf(d, 'menu'), d.scenario.global_events, [], rulesAt(d, 0), 'run/x/f')
    const gr = g.groups2.find((x) => x.eid === 'start')!
    const l = g.links2.find((x) => x.a.fg === gr)!
    const open = linkEnds(l)
    expect(open.alpha).toBe(1)
    gr.k = 1
    const folded = linkEnds(l)
    const barY = gr.pos[1] + gr.titleH() / 2
    expect(folded.p[1]).toBeCloseTo(barY)
    expect(folded.q[1]).toBeCloseTo(barY)
    expect(folded.alpha).toBe(0)
  })
})
