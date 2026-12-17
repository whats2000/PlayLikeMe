import { describe, expect, it } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import type { UiRule, UiRun } from '../api/contract'
import type { PNode } from './nodes/level2Nodes'
import { build, contentBox, baAt, focusGroup, pickedGroup, previewsFollow, frameFor, ghostBoxes, roomFor, level2Key, linkEnds, nodesOf, offKey, relayout, sectionRule, shown, tabOrder, update, wantFold, wireNear, wireRoute } from './level2'
import { bezierAt, wireCurve } from './level1'
import { beginMove, moveTo, type MoveSession } from './level2Move'
import { LiteGraph, setupLiteGraph } from './lg'
import { env } from './env'

/** a move to (dx, dy), with Shift held (the snap these tests were written for), and whether the
 * pointer, there, asks for a reorder */
const dragBy = (_g: unknown, s: MoveSession, dx: number, dy: number, scale: number) => ({ ...moveTo(s, dx, dy, scale, true), refused: s.reorder })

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
    // the title: <n> · <event id> · <verdict>
    expect(g.groups2[1].title).toBe('2 · pick_row_0 · verdict.blocked')
  })

  it('an event with no declared destination says so after its verdict (the demo\'s 去向未宣告)', () => {
    const d = doc()
    const g = build(stateOf(d, 'list'), d.scenario.global_events, d.scenario.on_unknown, rulesAt(d, 1), 'run/x/f')
    update(g, rulesAt(d, 1), 'run/x/f', { noDest: new Set(['pick_row_0']) })
    expect(g.groups2[1].title).toBe('2 · pick_row_0 · verdict.blocked · canvas.noDest')
    expect(g.groups2[2].title).not.toContain('canvas.noDest')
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

  it('a group picked from ☰ is the focus until another is picked; one gone falls back to the rule', () => {
    const d = doc()
    const g = build(stateOf(d, 'list'), d.scenario.global_events, [], rulesAt(d, 1), 'run/x/f')
    const other = g.groups2.find((x) => x.eid !== 'pick_row_1' && !x.anyTime)!
    g.focus = other.key
    expect(focusGroup(g)).toBe(other)
    // a new step does not take it away
    update(g, rulesAt(d, 1), 'run/x/f')
    expect(focusGroup(g)).toBe(other)
    g.focus = 'l2:list:gone'
    expect(focusGroup(g)!.eid).toBe('pick_row_1')
  })

  it('fit frames only a group picked from ☰: none picked (or one gone) is no group, and fit shows all of level 2', () => {
    const d = doc()
    const g = build(stateOf(d, 'list'), d.scenario.global_events, [], rulesAt(d, 1), 'run/x/f')
    // a group fired, but nothing is picked
    expect(pickedGroup(g)).toBeNull()
    const other = g.groups2.find((x) => x.eid !== 'pick_row_1' && !x.anyTime)!
    g.focus = other.key
    expect(pickedGroup(g)).toBe(other)
    g.focus = 'l2:list:gone'
    expect(pickedGroup(g)).toBeNull()
    g.focus = null
    expect(pickedGroup(g)).toBeNull()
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

describe('level 2, fix round 1', () => {
  it('its key changes when the entered state gains, loses or reshapes an event', () => {
    const d = doc()
    const st = stateOf(d, 'list')
    const k0 = level2Key(st, d.scenario.global_events)
    expect(level2Key(structuredClone(st), d.scenario.global_events)).toBe(k0)
    const added = structuredClone(st)
    added.events.push({ ...structuredClone(st.events[0]), id: 'pick_row_3' })
    expect(level2Key(added, d.scenario.global_events)).not.toBe(k0)
    const fewer = structuredClone(st)
    fewer.events[0].conditions.pop()
    expect(level2Key(fewer, d.scenario.global_events)).not.toBe(k0)
    expect(level2Key(st, [])).not.toBe(k0)
  })

  it('while the next step\'s record is on its way, the previews keep their size (no shrink and regrow)', () => {
    const d = doc()
    const g = build(stateOf(d, 'list'), d.scenario.global_events, [], rulesAt(d, 1), 'run/x/f')
    update(g, rulesAt(d, 1), 'run/x/f')
    const before = nodesOf(g).map((n) => [n.ev, n.cat, n.index, n.target()])
    update(g, null, 'run/x/g', { pending: true })
    expect(nodesOf(g).map((n) => [n.ev, n.cat, n.index, n.target()])).toEqual(before)
    // nor do they widen to the whole frame and zoom back in: crops, boxes and aims stay put too
    const look = (n: ReturnType<typeof nodesOf>[number]) => [n.crop, n.aim, n.boxes.length]
    update(g, rulesAt(d, 1), 'run/x/f')
    const lookBefore = nodesOf(g).map(look)
    update(g, null, 'run/x/g', { pending: true })
    expect(nodesOf(g).map(look)).toEqual(lookBefore)
    // once the record is in, the sizes follow it
    update(g, rulesAt(d, 1), 'run/x/g')
    expect(nodesOf(g).map((n) => [n.ev, n.cat, n.index, n.target()])).toEqual(before)
  })

  it('while the author looks around (still), a step changes the words and opens or folds no preview', () => {
    const d = doc()
    const g = build(stateOf(d, 'list'), d.scenario.global_events, [], null, 'run/x/f')
    update(g, [], 'run/x/f')
    const before = nodesOf(g).map((n) => n.target())
    update(g, rulesAt(d, 1), 'run/x/g', { still: true })
    expect(nodesOf(g).some((n) => n.evaluated)).toBe(true)
    expect(nodesOf(g).map((n) => n.target())).toEqual(before)
    // following again: the previews are the step's
    update(g, rulesAt(d, 1), 'run/x/g')
    expect(nodesOf(g).filter((n) => n.evaluated).every((n) => n.target() === 1)).toBe(true)
  })

  it('a step in the state whose record could not be fetched keeps the pending wording', () => {
    const d = doc()
    const g = build(stateOf(d, 'list'), d.scenario.global_events, [], null, 'run/x/f')
    update(g, null, 'run/x/f', { pending: true })
    for (const gr of g.groups2) {
      expect(gr.verdict).toBeNull()
      expect(gr.title).toContain('l2.pending')
    }
    for (const n of nodesOf(g).filter((x) => x.list === 'conditions' || x.list === 'decide')) expect(n.line).toBe('l2.pending')
  })

  it('offline, a record that could not be fetched says offline rather than … (the demo\'s 離線中)', () => {
    const d = doc()
    const g = build(stateOf(d, 'list'), d.scenario.global_events, [], null, 'run/x/f')
    const on = env.online
    env.online = () => false
    try {
      update(g, null, 'run/x/f', { pending: true })
      for (const gr of g.groups2) expect(gr.title).toContain('canvas.offlineShort')
      for (const n of nodesOf(g).filter((x) => x.list === 'conditions' || x.list === 'decide')) expect(n.line).toBe('canvas.offlineShort')
    } finally {
      env.online = on
    }
  })

  it("a frame that is not the step's own is labelled with its own step and carries no boxes or crops", () => {
    const d = doc()
    const steps = structuredClone(d.run!.steps)
    // menu at steps 0 and 3; step 3's frame was cleared, step 0's kept
    const ranges: [number, number, boolean | null][] = [
      [0, 2, true],
      [3, 3, false],
      [4, steps.length - 1, true],
    ]
    expect(frameFor(steps, ranges, 'menu', 0, null)).toEqual({ frame: steps[0].frame, seq: steps[0].seq, own: true, recorded: false })
    expect(frameFor(steps, ranges, 'menu', 3, null)).toEqual({ frame: steps[0].frame, seq: steps[0].seq, own: false, recorded: false })
    expect(frameFor(steps, [[0, steps.length - 1, false]], 'menu', 3, { frame: 'run/old/f', seq: 9 })).toEqual({
      frame: 'run/old/f',
      seq: 9,
      own: false,
      recorded: true,
    })
    const g = build(stateOf(d, 'menu'), d.scenario.global_events, [], rulesAt(d, 3), steps[0].frame, d.scenario.viewport)
    update(g, rulesAt(d, 3), steps[0].frame, { seq: steps[3].seq, frameSeq: steps[0].seq, own: false })
    const of = (eid: string) => nodesOf(g).filter((n) => n.ev === eid)
    const frame = of('start').find((n) => n.cat === 'frame')!
    expect(frame.boxes).toEqual([])
    expect(frame.line).toBe('l2.earlierFrame')
    expect(frame.dim).toBe(true)
    for (const n of of('start').filter((x) => x.cat === 'det' || x.cat === 'act')) {
      expect(n.crop).toBeNull()
      expect(n.aim).toBeNull()
      expect(n.frame).toBeNull()
    }
  })
})

describe('level 2, typed slots', () => {
  it('every node carries named, typed slots: frame image, a condition bool, Decide one bool per condition, actions act', () => {
    const d = doc()
    const g = build(stateOf(d, 'list'), d.scenario.global_events, [], rulesAt(d, 1), 'run/x/f')
    const gr = g.groups2.find((x) => x.eid === 'pick_row_1')!
    const sig = (n: PNode) => [n.ins.map((s) => `${s.name}:${s.type}`), n.outs.map((s) => `${s.name}:${s.type}`)]
    const ms = gr.members as PNode[]
    const of = (cat: string) => ms.filter((n) => n.cat === cat)
    expect(sig(of('frame')[0])).toEqual([[], ['l2.frame:image']])
    // a detector reads the frame; a plain condition reads nothing; each gives a bool named by its `as`
    for (const n of of('det')) expect(sig(n)[0]).toEqual(['l2.frame:image'])
    expect(sig(of('cond')[0])[0]).toEqual([])
    for (const n of [...of('det'), ...of('cond')]) {
      const as = (n.spec as { as?: string | null }).as ?? ''
      expect(sig(n)[1]).toEqual([`${as}:bool`])
    }
    const conds = ms.filter((n) => n.list === 'conditions').length
    expect(sig(of('decide')[0])).toEqual([Array.from({ length: conds }, (_, i) => `${i + 1}:bool`), [':act']])
    expect(sig(of('act')[0])).toEqual([[':act'], [':act']])
    expect(sig(of('expect')[0])).toEqual([[':act'], []])
  })

  it("a wire runs from its source's output slot to its target's own input slot", () => {
    const d = doc()
    const g = build(stateOf(d, 'list'), d.scenario.global_events, [], rulesAt(d, 1), 'run/x/f')
    const gr = g.groups2.find((x) => x.eid === 'pick_row_1')!
    const D = (gr.members as PNode[]).find((n) => n.cat === 'decide')!
    const into = g.links2.filter((l) => l.b === D)
    expect(into.length).toBeGreaterThan(1)
    into.forEach((l, i) => {
      const e = linkEnds(l)
      expect(e.p).toEqual(l.a.slotPos(false, 0))
      expect(e.q).toEqual(D.slotPos(true, i))
      // inside the node, on its slot row (under the title, not on it)
      expect(e.q[1]).toBeGreaterThan(D.pos[1])
      expect(e.q[0]).toBeGreaterThan(D.pos[0])
    })
  })

  it('a node is tall enough for its slot rows above its preview and its line', () => {
    const d = doc()
    const g = build(stateOf(d, 'list'), d.scenario.global_events, [], rulesAt(d, 1), 'run/x/f')
    for (const n of nodesOf(g)) {
      const rows = Math.max(n.ins.length, n.outs.length)
      expect(n.slotsH()).toBeGreaterThanOrEqual(rows * 20)
      expect(n.sizeAt(0)[1]).toBe(n.slotsH() + 28)
    }
  })
})

// plm2-l2-drag: positions on level 2 are offsets from the automatic layout, per node and group
describe('level 2 drag', () => {
  const listGraph = () => {
    const d = doc()
    return build(stateOf(d, 'list'), d.scenario.global_events, [], rulesAt(d, 1), 'run/x/f')
  }
  const grp = (g: ReturnType<typeof listGraph>, eid: string) => g.groups2.find((x) => x.eid === eid)!
  const node = (g: ReturnType<typeof listGraph>, key: string) => nodesOf(g).find((n) => offKey(n) === key)!
  const KEY = 'n:pick_row_1:actions:0'

  it('a node offset moves it from its automatic place; its frame grows to hold it and pushes the groups below', () => {
    const g = listGraph()
    const n = node(g, KEY)
    const p0 = [n.pos[0], n.pos[1]]
    const gr = grp(g, 'pick_row_1')
    const top0 = gr.pos[1]
    const next0 = grp(g, 'pick_row_2').pos[1]
    g.off.set(KEY, [30, 300])
    relayout(g)
    expect([...n.pos]).toEqual([p0[0] + 30, p0[1] + 300])
    // the frame keeps its top, grows down to its member, and the next group moves down by as much
    expect(gr.pos[1]).toBe(top0)
    expect(gr.pos[1] + gr.size[1]).toBeGreaterThanOrEqual(n.pos[1] + n.size[1])
    expect(grp(g, 'pick_row_2').pos[1]).toBeGreaterThan(next0)
    // dragged left of the frame, the frame grows left: the node never leaves its group
    g.off.set(KEY, [-900, 0])
    relayout(g)
    expect(gr.pos[0]).toBeLessThan(n.pos[0])
  })

  it('a drag moves the pressed node and snaps its corner near a grid line; a node stops under its title', () => {
    const g = listGraph()
    const n = node(g, KEY)
    const d = beginMove(g, n, [n])
    const left0 = d.anchor[0]
    // to 3 graph units right of a grid line: caught (within 5 at 100 %)
    const line = Math.ceil(left0 / 20) * 20 + 40
    const r = dragBy(g, d, line + 3 - left0, 0, 1)
    expect(n.pos[0]).toBeCloseTo(line, 6)
    expect(r.guides).toContainEqual({ x: line })
    // far up: it stops just under its group's title bar, and that is no refusal
    const gr = grp(g, 'pick_row_1')
    const up = dragBy(g, d, 0, -2000, 1)
    expect(up.refused).toBe(false)
    expect(n.pos[1] - 30).toBeCloseTo(gr.pos[1] + 30, 6)
  })

  it('a selected node whose group is also selected moves with its group, not twice', () => {
    const g = listGraph()
    const n = node(g, KEY)
    const gr = grp(g, 'pick_row_1')
    const d = beginMove(g, n, [n, gr])
    expect(d.carried.map((x) => x.key)).toEqual(['g:pick_row_1'])
  })
})

describe('level 2 group drag', () => {
  const listGraph = () => {
    const d = doc()
    return build(stateOf(d, 'list'), d.scenario.global_events, [], rulesAt(d, 1), 'run/x/f')
  }
  const grp = (g: ReturnType<typeof listGraph>, eid: string) => g.groups2.find((x) => x.eid === eid)!

  it('a group title drag carries its nodes; it may go back up to its slot, not past it', () => {
    const g = listGraph()
    const gr = grp(g, 'pick_row_2')
    const n = gr.members[0]
    const [x0, y0] = [gr.pos[0], gr.pos[1]]
    const n0 = [n.pos[0], n.pos[1]]
    const d = beginMove(g, gr, [gr])
    expect(dragBy(g, d, 63, 47, 1).refused).toBe(false)
    const dx = gr.pos[0] - x0
    const dy = gr.pos[1] - y0
    expect(Math.abs(dx - 63)).toBeLessThanOrEqual(5)
    expect(Math.abs(dy - 47)).toBeLessThanOrEqual(5)
    expect([n.pos[0] - n0[0], n.pos[1] - n0[1]]).toEqual([dx, dy])
    // a little above its slot: it stops there, and that is not a reorder yet
    const r = dragBy(g, d, 0, -20, 1)
    expect(r.refused).toBe(false)
    expect(gr.pos[1]).toBe(y0)
  })

  it('pulled more than 28 px above its slot (over the group before it) is a reorder: refused', () => {
    const g = listGraph()
    const gr = grp(g, 'pick_row_2')
    const y0 = gr.pos[1]
    const d = beginMove(g, gr, [gr])
    expect(dragBy(g, d, 0, -27, 1).refused).toBe(false)
    expect(dragBy(g, d, 0, -29, 1).refused).toBe(true)
    // it stays clamped at its slot while held
    expect(gr.pos[1]).toBe(y0)
    // at half zoom the 28 is screen px: 56 graph units
    expect(dragBy(g, beginMove(g, gr, [gr]), 0, -50, 0.5).refused).toBe(false)
    expect(dragBy(g, beginMove(g, gr, [gr]), 0, -60, 0.5).refused).toBe(true)
  })

  it('several selected groups move together; only the first takes the vertical move (the ones below are pushed)', () => {
    const g = listGraph()
    const a = grp(g, 'pick_row_1')
    const b = grp(g, 'pick_row_2')
    const d = beginMove(g, b, [a, b])
    expect(d.carried.map((x) => [x.key, x.followsY])).toEqual([
      ['g:pick_row_2', false],
      ['g:pick_row_1', true],
    ])
    const [ax, ay, bx, by] = [a.pos[0], a.pos[1], b.pos[0], b.pos[1]]
    dragBy(g, d, 41, 33, 1)
    expect(a.pos[0] - ax).toBeCloseTo(b.pos[0] - bx, 6)
    expect(a.pos[1] - ay).toBeCloseTo(b.pos[1] - by, 6)
    expect(a.pos[1]).toBeGreaterThan(ay)
  })
})

describe('level 2 wires: the same wire as level 1', () => {
  it('a wire is level 1\'s curve out of the right of its slot and into the left of the next', () => {
    const r = wireRoute([100, 50], [300, 130])
    expect(r).toEqual(wireCurve([100, 50], 'r', [300, 130], 'l'))
    // it starts and ends exactly at the slots, leaving and entering level
    expect(r[0]).toEqual([100, 50])
    expect(r[3]).toEqual([300, 130])
    expect(r[1][1]).toBe(50)
    expect(r[2][1]).toBe(130)
  })

  it('every wire of a built level is routed from its slot ends', () => {
    const d = doc()
    const g = build(stateOf(d, 'list'), d.scenario.global_events, [], rulesAt(d, 1), 'run/x/f')
    for (const l of g.links2) {
      const e = linkEnds(l)
      const r = wireRoute(e.p, e.q)
      expect(r[0]).toEqual(e.p)
      expect(r[3]).toEqual(e.q)
    }
  })
})

describe('level 2 result inputs (parity C4)', () => {
  /** the list state with a value read every step (perceive) as `hp`, read by pick_row_1's compare */
  const withPerceive = () => {
    const d = doc()
    const st = stateOf(d, 'list')
    st.perceive = [{ node: 'core.read_glyphs', params: { glyphs: 'digits' }, template: null, as: 'hp', irreversible: false }]
    const ev = st.events.find((e) => e.id === 'pick_row_1')!
    ev.conditions[1].params = { left: 'result.hp', op: '>=', right: { min: ['result.hp', 'result.zz'] } }
    return { d, st }
  }

  it("a condition reading a value the state reads every step has an input named after it, of type result", () => {
    const { d, st } = withPerceive()
    const g = build(st, d.scenario.global_events, [], rulesAt(d, 1), 'run/x/f')
    const cmp = nodesOf(g).find((n) => n.ev === 'pick_row_1' && n.list === 'conditions' && n.index === 1)!
    // named once however often it is read; a name nothing reads every step gets no input
    expect(cmp.ins).toEqual([{ name: 'hp', type: 'result' }])
  })

  it('a detector keeps its frame input first, then the values it reads', () => {
    const { d, st } = withPerceive()
    const ev = st.events.find((e) => e.id === 'pick_row_1')!
    ev.conditions[0].params = { ...ev.conditions[0].params, near: 'result.hp' }
    const g = build(st, d.scenario.global_events, [], rulesAt(d, 1), 'run/x/f')
    const det = nodesOf(g).find((n) => n.ev === 'pick_row_1' && n.list === 'conditions' && n.index === 0)!
    expect(det.ins.map((s) => [s.name, s.type])).toEqual([
      ['l2.frame', 'image'],
      ['hp', 'result'],
    ])
    // the frame's wire still enters the frame input, and the node is tall enough for both rows
    const w = g.links2.find((l) => l.b === det)!
    expect(w.bi).toBe(0)
    expect(det.size[1]).toBeGreaterThanOrEqual(det.slotsH())
    expect(det.slotsH()).toBeGreaterThan(2 * 20)
  })

  it('a value read earlier in the same event is not an input (the demo names only the every-step reads)', () => {
    const d = doc()
    const g = build(stateOf(d, 'list'), d.scenario.global_events, [], rulesAt(d, 1), 'run/x/f')
    const cmp = nodesOf(g).find((n) => n.ev === 'pick_row_1' && n.list === 'conditions' && n.index === 1)!
    expect(cmp.ins).toEqual([])
  })
})

describe('level 2 key and result inputs', () => {
  it('its key changes when what a condition reads every step changes, so the inputs are rebuilt', () => {
    const d = doc()
    const st = stateOf(d, 'list')
    const k0 = level2Key(st, d.scenario.global_events)
    const p = structuredClone(st)
    p.perceive = [{ node: 'core.read_glyphs', params: {}, template: null, as: 'v', irreversible: false }]
    expect(level2Key(p, d.scenario.global_events)).not.toBe(k0)
    const r = structuredClone(st)
    r.events[0].conditions[1].params = { left: 'result.w' }
    expect(level2Key(r, d.scenario.global_events)).not.toBe(k0)
  })

  it('its key changes when a value a node shows changes (a version went live), so the nodes show it', () => {
    const d = doc()
    const st = stateOf(d, 'list')
    const k0 = level2Key(st, d.scenario.global_events)
    const c = structuredClone(st)
    c.events[0].conditions[0].params = { ...c.events[0].conditions[0].params, glyphs: 'letters' }
    expect(level2Key(c, d.scenario.global_events)).not.toBe(k0)
    const a = structuredClone(st)
    a.events[0].actions[0].params = { at: 'result.other' }
    expect(level2Key(a, d.scenario.global_events)).not.toBe(k0)
    const t = structuredClone(st)
    t.events[0].conditions[0].template = 'menu_title.png'
    expect(level2Key(t, d.scenario.global_events)).not.toBe(k0)
  })
})

describe('level 2 group headers and the any-time section (parity C2)', () => {
  it("a group's header reads <n> · <event> and its status, toned by the verdict", () => {
    const d = doc()
    const g = build(stateOf(d, 'list'), d.scenario.global_events, [], rulesAt(d, 1), 'run/x/f')
    const [any, p0, p1] = g.groups2
    expect([any.head, any.status, any.tone]).toEqual(['1 · close_popup · canvas.laneGlobal', 'verdict.blocked', 'blocked'])
    expect([p0.head, p0.tone]).toEqual(['2 · pick_row_0', 'blocked'])
    expect([p1.head, p1.status, p1.tone]).toEqual(['3 · pick_row_1', 'verdict.fired', 'fired'])
    expect(p1.title).toBe('3 · pick_row_1 · verdict.fired')
    // a state never reached: every group is not reached
    const n = build(stateOf(d, 'result'), d.scenario.global_events, [], null, null)
    expect(n.groups2.every((gr) => gr.tone === 'not_reached')).toBe(true)
  })

  it('the global events sit in one any-time section above the state\'s own groups', () => {
    const d = doc()
    const g = build(stateOf(d, 'list'), d.scenario.global_events, [], rulesAt(d, 1), 'run/x/f')
    const sec = g.section!
    expect(sec.key).toBe('l2:list:@any')
    expect(sec.groups.map((x) => x.eid)).toEqual(['close_popup'])
    expect(g.groups2[0].outer).toBe(sec)
    expect(g.groups2.slice(1).every((x) => x.outer === null)).toBe(true)
    expect(sec.head).toBe('canvas.groupAny')
    expect(sec.status).toBe('l2.anyNone')
    // the section's box holds its groups, under its own title bar
    const inner = g.groups2[0]
    expect(inner.pos[1]).toBeGreaterThan(sec.pos[1] + sec.titleH())
    expect(inner.pos[0]).toBeGreaterThan(sec.pos[0])
    expect(inner.pos[0] + inner.size[0]).toBeLessThan(sec.pos[0] + sec.size[0])
    expect(inner.pos[1] + inner.size[1]).toBeLessThan(sec.pos[1] + sec.size[1])
    // the state's own groups start under it
    for (const gr of g.groups2.slice(1)) expect(gr.pos[1]).toBeGreaterThan(sec.pos[1] + sec.size[1])
    // no global event: no section
    expect(build(stateOf(d, 'list'), [], [], rulesAt(d, 1), 'run/x/f').section).toBeNull()
  })

  it('a folded section is one title bar: its groups and their nodes are hidden and skipped', () => {
    // the panel's own litegraph settings (a group may be as low as its title bar)
    setupLiteGraph()
    const d = doc()
    const g = build(stateOf(d, 'list'), d.scenario.global_events, [], rulesAt(d, 1), 'run/x/f')
    const sec = g.section!
    const inner = g.groups2[0]
    const below = g.groups2[1].pos[1]
    sec.fold = true
    sec.k = 1
    relayout(g)
    expect(sec.size[1]).toBeCloseTo(sec.titleH())
    expect(shown(inner)).toBe(false)
    expect(inner.members.every((n) => (n as PNode).hidden)).toBe(true)
    expect(g.groups2[1].pos[1]).toBeLessThan(below)
    expect(tabOrder(g).some((x) => x === inner || inner.members.includes(x as PNode))).toBe(false)
    const box = contentBox(g)
    expect(box[1] + box[3]).toBeLessThanOrEqual(Math.max(...g.groups2.slice(1).map((x) => x.pos[1] + x.size[1])) + 0.001)
    // the view never goes to a group the folded section hides
    update(g, rulesAt(d, 1).filter((r) => r.event_id !== 'pick_row_1'), 'run/x/f')
    expect(focusGroup(g)!.eid).toBe('pick_row_0')
  })

  it('the section opens on a step where one of its events fired, naming it, and folds when none did', () => {
    const d = doc()
    const g = build(stateOf(d, 'menu'), d.scenario.global_events, [], rulesAt(d, 0), 'run/x/f')
    const sec = g.section!
    expect(sectionRule(sec, null, false).fold).toBe(true)
    const fired = rulesAt(d, 0).map((r) => (r.event_id === 'close_popup' ? { ...r, outcome: 'fired' as const, blocker: null } : r))
    update(g, fired, 'run/x/f')
    expect(sec.status).toBe('l2.anyFired')
    expect(sec.tone).toBe('fired')
    // it opens and clears the author's own fold on that step; the author's choice wins until then
    expect(sectionRule(sec, true, true)).toEqual({ fold: false, user: null })
    expect(sectionRule(sec, true, false).fold).toBe(true)
  })
})

describe('level 2 wire hit (a click on a wire is not on empty space)', () => {
  it('finds a point on a wire, and not one away from every wire', () => {
    const d = doc()
    const g = build(stateOf(d, 'list'), d.scenario.global_events, [], rulesAt(d, 1), 'run/x/f')
    const l = g.links2.find((x) => linkEnds(x).alpha > 0.01)!
    const e = linkEnds(l)
    const r = wireRoute(e.p, e.q)
    const m = bezierAt(r, 0.5)
    expect(wireNear(g, m[0], m[1], 1)).toBe(true)
    expect(wireNear(g, e.p[0], e.p[1], 1)).toBe(true)
    // a few pixels off the line is still on it; the tolerance is in screen pixels
    const a = bezierAt(r, 0.49)
    const b = bezierAt(r, 0.51)
    const L = Math.hypot(b[0] - a[0], b[1] - a[1])
    const off = [m[0] - ((b[1] - a[1]) / L) * 4, m[1] + ((b[0] - a[0]) / L) * 4]
    expect(wireNear(g, off[0], off[1], 1)).toBe(true)
    expect(wireNear(g, off[0], off[1], 4)).toBe(false)
    expect(wireNear(g, -5000, -5000, 1)).toBe(false)
  })
})

describe('ghosts of new events', () => {
  it('stack under what level 2 draws, from its left edge, one under another', () => {
    const b = ghostBoxes([10, 20, 500, 300], 2)
    expect(b).toHaveLength(2)
    expect(b[0][0]).toBe(10)
    expect(b[0][1]).toBeGreaterThan(320)
    expect(b[1][1]).toBeGreaterThan(b[0][1] + b[0][3])
    expect(ghostBoxes([0, 0, 1, 1], 0)).toEqual([])
  })
})

describe('room for a change drawn in place (review)', () => {
  const TH = 30
  it('a node with room pushes the next node of its column down by it; its line fits above that node', () => {
    const d = doc()
    const g = build(stateOf(d, 'list'), d.scenario.global_events, [], rulesAt(d, 1), 'run/x/f')
    const [a, b] = nodesOf(g).filter((n) => n.ev === 'pick_row_1' && n.list === 'conditions')
    const gap = b.pos[1] - (a.pos[1] + a.size[1])
    const room = roomFor(2)
    g.room.set(`n:${a.ev}:${a.list}:${a.index}`, room)
    relayout(g)
    expect(b.pos[1] - (a.pos[1] + a.size[1])).toBe(gap + room)
    // the lines start under the node and end before the next node's title bar
    const [, y] = baAt(g, a)
    expect(y).toBeGreaterThanOrEqual(a.pos[1] + a.size[1])
    expect(y + room).toBeLessThanOrEqual(b.pos[1] - TH)
  })
  it('a group with room grows at its bottom, and its lines sit inside its frame under its nodes', () => {
    const d = doc()
    const g = build(stateOf(d, 'list'), d.scenario.global_events, [], rulesAt(d, 1), 'run/x/f')
    const gr = g.groups2.find((x) => x.eid === 'pick_row_1')!
    const next = g.groups2.find((x) => x.eid === 'pick_row_2')!
    const [h0, n0] = [gr.size[1], next.pos[1]]
    g.room.set('g:pick_row_1', roomFor(1))
    relayout(g)
    expect(gr.size[1]).toBe(h0 + roomFor(1))
    expect(next.pos[1]).toBe(n0 + roomFor(1))
    const [x, y] = baAt(g, gr)
    expect(x).toBeGreaterThan(gr.pos[0])
    expect(y).toBeGreaterThanOrEqual(Math.max(...gr.members.map((n) => n.pos[1] + n.size[1])))
    expect(y + roomFor(1)).toBeLessThanOrEqual(gr.pos[1] + gr.size[1])
  })
  it('no lines, no room', () => {
    expect(roomFor(0)).toBe(0)
    expect(roomFor(2)).toBeGreaterThan(roomFor(1))
  })
})

describe('level 2: a collapsed node', () => {
  it('is its title only; the node under it in its column moves up, and its group closes the gap', () => {
    setupLiteGraph()
    const d = doc()
    const g = build(stateOf(d, 'list'), d.scenario.global_events, [], rulesAt(d, 1), 'run/x/f')
    const gr = g.groups2.find((x) => x.eid === 'pick_row_1')!
    const conds = nodesOf(g).filter((n) => n.fg === gr && n.list === 'conditions')
    expect(conds.length).toBeGreaterThan(1)
    const [top, next] = conds
    const y0 = next.pos[1]
    const gh0 = gr.size[1]
    const h0 = top.size[1]
    top.ck = 1
    top.folded = true
    relayout(g)
    expect([...top.size]).toEqual([top.pillW(), 0])
    expect(top.flags.collapsed).toBe(true)
    expect(next.pos[1]).toBeCloseTo(y0 - h0, 5)
    expect(gr.size[1]).toBeLessThanOrEqual(gh0)
  })

  it('its wires leave and reach its title', () => {
    setupLiteGraph()
    const d = doc()
    const g = build(stateOf(d, 'list'), d.scenario.global_events, [], rulesAt(d, 1), 'run/x/f')
    const gr = g.groups2.find((x) => x.eid === 'pick_row_1')!
    const D = nodesOf(g).find((n) => n.fg === gr && n.cat === 'decide')!
    D.ck = 1
    D.folded = true
    relayout(g)
    const into = g.links2.find((l) => l.b === D)!
    const e = linkEnds(into)
    expect(e.q).toEqual([D.pos[0], D.pos[1] - LiteGraph.NODE_TITLE_HEIGHT / 2])
  })
})

describe('level 2: previews follow the selection (the demo\'s watchSel)', () => {
  it('a selected node opens its preview; one no longer selected folds back', () => {
    const d = doc()
    const g = build(stateOf(d, 'list'), d.scenario.global_events, [], rulesAt(d, 1), 'run/x/f')
    const [a, b] = nodesOf(g).filter((n) => n.hasPreview() && !n.evaluated)
    previewsFollow(g, (n) => n === a)
    expect([a.manual, b.manual]).toEqual([true, false])
    previewsFollow(g, (n) => n === b)
    expect([a.manual, b.manual]).toEqual([false, true])
    previewsFollow(g, () => true)
    expect(nodesOf(g).every((n) => n.manual)).toBe(true)
  })
})

describe('level 2: the values a state reads every step (the demo\'s 每步讀取 group)', () => {
  /** the list state reading `hp` every step, and `hp2` from it */
  const reading = () => {
    const d = doc()
    const st = stateOf(d, 'list')
    st.perceive = [
      { node: 'core.read_glyphs', params: { region: { x: 1, y: 2, w: 30, h: 10 } }, template: null, as: 'hp', irreversible: false },
      { node: 'core.calc', params: { of: 'result.hp' }, template: null, as: 'hp2', irreversible: false },
    ]
    return { d, st }
  }
  const perceiveOf = (g: ReturnType<typeof build>) => g.groups2.find((gr) => gr.perceive)!

  it('is a group of level 2 like any other, first, above the any-time section, with a Frame and one node per reader', () => {
    const { d, st } = reading()
    const g = build(st, d.scenario.global_events, [], rulesAt(d, 1), 'run/x/f')
    const gr = perceiveOf(g)
    expect(g.groups2[0]).toBe(gr)
    expect(gr.key).toBe('l2:list:@perceive')
    expect(offKey(gr)).toBe('g:@perceive')
    expect(gr.pos[1] + gr.size[1]).toBeLessThanOrEqual(g.section!.pos[1])
    const ns = gr.members as PNode[]
    expect(ns.map((n) => [n.cat, n.list, n.index, n.ev])).toEqual([
      ['frame', 'frame', 0, ''],
      ['det', 'perceive', 0, ''],
      ['cond', 'perceive', 1, ''],
    ])
    expect(ns.map((n) => n.title)).toEqual(['l2.frame', 'read_glyphs', 'calc'])
    // a reader's value is its output; a reader of another's value takes it as an input, wired
    expect(ns[1].outs).toEqual([{ name: 'hp', type: 'result' }])
    expect(ns[2].ins).toEqual([{ name: 'l2.frame', type: 'image' }, { name: 'hp', type: 'result' }])
    expect(g.links2.some((l) => l.a === ns[0] && l.b === ns[1] && l.bi === 0)).toBe(true)
    expect(g.links2.some((l) => l.a === ns[1] && l.b === ns[2] && l.bi === 1)).toBe(true)
    // one column per depth, left to right
    expect(ns[0].pos[0]).toBeLessThan(ns[1].pos[0])
    expect(ns[1].pos[0]).toBeLessThan(ns[2].pos[0])
    // no event: a state with nothing to read has no such group
    expect(build(stateOf(d, 'menu'), [], [], null, null).groups2.some((x) => x.perceive)).toBe(false)
  })

  it('has no verdict: its title is its name; each reader says its output is not recorded, or not reached', () => {
    const { d, st } = reading()
    const g = build(st, d.scenario.global_events, [], rulesAt(d, 1), 'run/x/f')
    const gr = perceiveOf(g)
    expect(gr.verdict).toBeNull()
    expect(gr.title).toBe('canvas.perceive')
    const [F, r0, r1] = gr.members as PNode[]
    expect([r0.line, r0.check, r1.line]).toEqual(['canvas.notLogged', 'none', 'canvas.notLogged'])
    expect(F.check).toBe('true')
    update(g, null, null)
    expect(r0.line).toBe('verdict.not_reached')
    expect(F.check).toBe('none')
    expect(gr.title).toBe('canvas.perceive')
  })

  it('a reader has no preview to open (nothing of it is recorded); its Frame has', () => {
    const { d, st } = reading()
    const g = build(st, d.scenario.global_events, [], rulesAt(d, 1), 'run/x/f')
    const [F, r0] = perceiveOf(g).members as PNode[]
    previewsFollow(g, () => true)
    expect(r0.hasPreview()).toBe(false)
    expect(r0.target()).toBe(0)
    expect(F.hasPreview()).toBe(true)
  })

  it('folds as the author says, like a state\'s own event; folded, its nodes are hidden and Tab skips them', () => {
    const { d, st } = reading()
    const g = build(st, d.scenario.global_events, [], rulesAt(d, 1), 'run/x/f')
    const gr = perceiveOf(g)
    expect(wantFold(gr, null, true)).toBe(false)
    expect(wantFold(gr, true, true)).toBe(true)
    expect(tabOrder(g).slice(0, 4)).toEqual([gr, ...gr.members])
    gr.fold = true
    gr.k = 1
    relayout(g)
    expect((gr.members as PNode[]).every((n) => n.hidden)).toBe(true)
    expect(tabOrder(g)[0]).toBe(gr)
    expect(tabOrder(g)[1]).not.toBe(gr.members[0])
  })

  it('is never the focus while there is an event group: with nothing fired or blocked the first event is', () => {
    const { st } = reading()
    const g = build(st, [], [], null, 'run/x/f')
    expect(focusGroup(g)!.eid).toBe('pick_row_0')
    // a state whose only group it is: that group
    const lone = structuredClone(st)
    lone.events = []
    expect(focusGroup(build(lone, [], [], null, null))!.perceive).toBe(true)
  })

  it('is not listed in ☰ (the events to jump to), as in the demo; every event group is', async () => {
    const { jumpGroups } = await import('./level2')
    const { d, st } = reading()
    const g = build(st, d.scenario.global_events, [], rulesAt(d, 1), 'run/x/f')
    expect(jumpGroups(g).map((gr) => gr.eid)).toEqual(['close_popup', 'pick_row_0', 'pick_row_1', 'pick_row_2'])
  })
})
