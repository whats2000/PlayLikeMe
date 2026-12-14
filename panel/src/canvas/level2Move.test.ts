import { describe, expect, it } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import type { UiRule, UiRun } from '../api/contract'
import { build, nodesOf, offKey, relayout } from './level2'
import { beginMove, endMove, liftedNodes, moveTo, REORDER_PULL_PX } from './level2Move'

const doc = (): UiRun => structuredClone(toy) as unknown as UiRun
const listGraph = () => {
  const d = doc()
  const st = d.scenario.states.find((s) => s.id === 'list')!
  return build(st, d.scenario.global_events, [], d.run!.steps[1].rules as UiRule[], 'run/x/f')
}
type G = ReturnType<typeof listGraph>
const grp = (g: G, eid: string) => g.groups2.find((x) => x.eid === eid)!
const node = (g: G, key: string) => nodesOf(g).find((n) => offKey(n) === key)!
const ACT = 'n:pick_row_1:actions:0'

describe('a level-2 move session', () => {
  it('a move that comes back where it began is unchanged, and leaves the offsets exactly as they were', () => {
    const g = listGraph()
    // an offset that puts the node's corner midway between grid lines (nothing to snap to there)
    const a = beginMove(g, node(g, ACT), []).anchor
    const mid = (v: number) => 10 - (((v % 20) + 20) % 20) + 20
    const off: [number, number] = [mid(a[0]), mid(a[1])]
    g.off.set(ACT, off)
    relayout(g)
    const s = beginMove(g, node(g, ACT), [])
    moveTo(s, 80, 40, 1, true)
    moveTo(s, 0.2, -0.3, 1, true)
    expect(endMove(s)).toEqual({ outcome: 'unchanged' })
    expect(g.off.get(ACT)).toEqual(off)
  })

  it('a move that goes somewhere is kept', () => {
    const g = listGraph()
    const s = beginMove(g, node(g, ACT), [])
    moveTo(s, 60, 70, 1, true)
    expect(endMove(s)).toEqual({ outcome: 'kept' })
  })

  it('a refused reorder says where every carried thing goes back to; a zero offset is dropped, others untouched', () => {
    const g = listGraph()
    g.off.set('g:pick_row_2', [30, 0])
    g.off.set(ACT, [5, 5])
    const gr = grp(g, 'pick_row_2')
    const s = beginMove(g, gr, [gr])
    moveTo(s, 0, -(REORDER_PULL_PX + 10), 1, true)
    const end = endMove(s)
    expect(end.outcome).toBe('refused')
    const restore = end.outcome === 'refused' ? end.restore : new Map()
    expect(restore.get('g:pick_row_2')).toEqual([30, 0])
    expect(restore.get(ACT)).toEqual([5, 5])
    const fresh = beginMove(g, grp(g, 'pick_row_1'), [])
    moveTo(fresh, 0, -100, 1, true)
    const e2 = endMove(fresh)
    expect(e2.outcome === 'refused' && e2.restore.has('g:pick_row_1')).toBe(false)
  })

  it('only a group can ask for a reorder: a carried node held under its title does not refuse the move', () => {
    const g = listGraph()
    // pick_row_2 was moved down earlier: pulling it up 60 stays within its slot
    g.off.set('g:pick_row_2', [0, 100])
    const gr = grp(g, 'pick_row_2')
    const n = node(g, ACT)
    const s = beginMove(g, gr, [gr, n])
    moveTo(s, 0, -60, 1, true)
    // the node of pick_row_1 is held under its title, the group is not at its slot
    expect(g.off.get(ACT)![1]).toBeGreaterThan(-60)
    expect(s.reorder).toBe(false)
    expect(endMove(s).outcome).toBe('kept')
  })

  it('the y guide does not light while the pressed thing is held at its floor', () => {
    const g = listGraph()
    const gr = grp(g, 'pick_row_2')
    const s = beginMove(g, gr, [gr])
    expect(moveTo(s, 0, -500, 1, true).guides.some((x) => x.y !== undefined)).toBe(false)
  })

  it('a plain move follows the pointer exactly: nothing snaps and no line lights', () => {
    const g = listGraph()
    const n = node(g, ACT)
    const s = beginMove(g, n, [n])
    const left0 = s.anchor[0]
    // 3 units right of a grid line: Shift would catch it
    const line = Math.ceil(left0 / 20) * 20 + 40
    expect(moveTo(s, line + 3 - left0, 0, 1, false).guides).toEqual([])
    expect(n.pos[0]).toBeCloseTo(line + 3, 6)
  })

  it('with Shift the pressed thing snaps near a grid line and lights it; the switch works on the same pointer place', () => {
    const g = listGraph()
    const n = node(g, ACT)
    const s = beginMove(g, n, [n])
    const left0 = s.anchor[0]
    const line = Math.ceil(left0 / 20) * 20 + 40
    expect(moveTo(s, line + 3 - left0, 0, 1, true).guides).toContainEqual({ x: line })
    expect(n.pos[0]).toBeCloseTo(line, 6)
    // Shift released, the pointer still: free again
    expect(moveTo(s, line + 3 - left0, 0, 1, false).guides).toEqual([])
    expect(n.pos[0]).toBeCloseTo(line + 3, 6)
  })

  it('lifts the carried nodes and the members of carried groups', () => {
    const g = listGraph()
    const gr = grp(g, 'pick_row_2')
    const n = node(g, ACT)
    const keys = liftedNodes(beginMove(g, gr, [gr, n])).map(offKey).sort()
    expect(keys).toEqual([...gr.members.map((m) => offKey(m as never)), ACT].sort())
  })
})

describe('the Any time section moves as one (fix round 1, the board)', () => {
  it('its offset is kept under its own key', () => {
    const g = listGraph()
    expect(offKey(g.section!)).toBe('g:@any')
  })

  it('dragging its header carries its groups and pushes the groups below', () => {
    const g = listGraph()
    const sec = g.section!
    const inner = grp(g, 'close_popup')
    const below = grp(g, 'pick_row_0')
    const [s0, i0, b0] = [[...sec.pos], [...inner.pos], [...below.pos]]
    const s = beginMove(g, sec, [sec])
    moveTo(s, 30, 40, 1, false)
    expect(sec.pos[0] - s0[0]).toBeCloseTo(30)
    expect(sec.pos[1] - s0[1]).toBeCloseTo(40)
    expect(inner.pos[0] - i0[0]).toBeCloseTo(30)
    expect(inner.pos[1] - i0[1]).toBeCloseTo(40)
    expect(below.pos[1] - b0[1]).toBeCloseTo(40)
    expect(endMove(s)).toEqual({ outcome: 'kept' })
    expect(g.off.get('g:@any')).toEqual([30, 40])
    // a group of its own selected with it rides with it (it is not moved twice)
    const t = beginMove(g, sec, [sec, inner])
    expect(t.carried.map((c) => c.key)).toEqual(['g:@any'])
    // the members of its groups are lifted
    expect(liftedNodes(t).length).toBe(inner.members.length)
  })

  it('pulled well above its slot it is held there and the move is refused', () => {
    const g = listGraph()
    const sec = g.section!
    const y0 = sec.pos[1]
    const s = beginMove(g, sec, [sec])
    moveTo(s, 0, -(REORDER_PULL_PX + 12), 1, false)
    expect(sec.pos[1]).toBeCloseTo(y0)
    expect(endMove(s).outcome).toBe('refused')
  })
})
