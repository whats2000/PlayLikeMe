import { describe, expect, it } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import type { UiRun } from '../api/contract'
import { build, shown } from './level2'
import { build as build1, groupsOf as groupsOf1 } from './level1'
import { level1GroupRef, markItemAt, markLabel } from './markHit'
import type { FoldGroup } from './nodes/FoldGroup'
import { EventGroup } from './nodes/level2Nodes'

// What a mark takes on the canvas: the node under the pointer, else the group whose body holds the
// point (the innermost one), as the demo marks a group (toy fixture only).

const graph = () => {
  const d = structuredClone(toy) as unknown as UiRun
  const st = d.scenario.states.find((s) => s.id === 'list')!
  st.perceive = [{ node: 'core.read_glyphs', params: {}, template: null, as: 'hp', irreversible: false }]
  const g = build(st, d.scenario.global_events, [], null, null)
  // litegraph measures every node at the start of a frame
  for (const n of g._nodes) n.updateArea(undefined as never)
  return g
}
const groupsOf = (g: ReturnType<typeof graph>): FoldGroup[] => [...(g.section ? [g.section] : []), ...g.groups2.filter(shown)]
const at = (g: ReturnType<typeof graph>, x: number, y: number) => markItemAt(g.getNodeOnPos(x, y), groupsOf(g), x, y)
/** a point inside `gr`, under its title bar, that is on no node and in no group inside it */
function bodyPoint(g: ReturnType<typeof graph>, gr: FoldGroup): [number, number] {
  const inner = groupsOf(g).filter((x) => x !== gr && x.size[0] * x.size[1] < gr.size[0] * gr.size[1])
  const inside = (x: FoldGroup, px: number, py: number) => px >= x.pos[0] && px <= x.pos[0] + x.size[0] && py >= x.pos[1] && py <= x.pos[1] + x.size[1]
  for (let y = gr.pos[1] + gr.size[1] - 3; y > gr.pos[1] + 40; y -= 3)
    for (let x = gr.pos[0] + 3; x < gr.pos[0] + gr.size[0] - 3; x += 3)
      if (!g.getNodeOnPos(x, y) && !inner.some((i) => inside(i, x, y))) return [x, y]
  throw new Error('no free point in the group')
}

describe('markItemAt', () => {
  it("a hit in an event group's body, off its nodes, marks the group", () => {
    const g = graph()
    const gr = g.groups2.find((x) => x.eid === 'pick_row_1')!
    const [x, y] = bodyPoint(g, gr)
    expect(at(g, x, y)).toBe(gr)
  })

  it('a hit on a node inside a group still marks the node', () => {
    const g = graph()
    const gr = g.groups2.find((x) => x.eid === 'pick_row_1')!
    const n = gr.members[0]
    const x = n.pos[0] + n.size[0] / 2
    const y = n.pos[1] + n.size[1] / 2
    expect(at(g, x, y)).toBe(n)
  })

  it("the Any time section and the values read every step are marked by a hit in their body", () => {
    const g = graph()
    const sec = g.section!
    expect(sec).toBeTruthy()
    const [sx, sy] = bodyPoint(g, sec)
    expect(at(g, sx, sy)).toBe(sec)
    const pe = g.groups2.find((x) => x.perceive)!
    const [px, py] = bodyPoint(g, pe)
    expect(at(g, px, py)).toBe(pe)
    // a global event's group inside the section is its own target, not the section
    const inner = sec.groups[0]
    const [ix, iy] = bodyPoint(g, inner)
    expect(at(g, ix, iy)).toBe(inner)
    expect(inner).toBeInstanceOf(EventGroup)
  })

  it('a point outside every group and node is nothing', () => {
    const g = graph()
    const right = Math.max(...groupsOf(g).map((x) => x.pos[0] + x.size[0]))
    expect(at(g, right + 500, 0)).toBeNull()
  })
})

describe('markLabel', () => {
  const t = (k: string) => `<${k}>`
  it('names the section and the values read every step as the canvas titles them, not by their ids', () => {
    expect(markLabel({ kind: 'group', state: 'list', id: '@perceive' }, t)).toBe('<canvas.perceive>')
    expect(markLabel({ kind: 'group', state: 'list', id: '@any' }, t)).toBe('<canvas.groupAny>')
  })
  it('names a node by its event, list and place, and an event or state by its id', () => {
    expect(markLabel({ kind: 'node', state: 'list', event: 'pick', list: 'conditions', index: 1 }, t)).toBe('pick · conditions 2')
    expect(markLabel({ kind: 'event', state: 'list', id: 'pick' }, t)).toBe('pick')
    expect(markLabel({ kind: 'state', id: 'menu' }, t)).toBe('menu')
  })
})

describe('level 1: its fold groups are marked as on level 2', () => {
  const graph1 = () => {
    const d = structuredClone(toy) as unknown as UiRun
    d.scenario.states.push({ id: 'popup', title: null, sketch: null, identify: [], perceive: [], events: [] })
    const g = build1(d, {}, { positions: {}, fold: () => null })
    for (const n of g._nodes) n.updateArea(undefined as never)
    return g
  }
  /** a point in `gr` off every node */
  function free(g: ReturnType<typeof graph1>, gr: FoldGroup): [number, number] {
    for (let y = gr.pos[1] + gr.size[1] - 2; y > gr.pos[1]; y -= 2)
      for (let x = gr.pos[0] + 2; x < gr.pos[0] + gr.size[0] - 2; x += 2) if (!g.getNodeOnPos(x, y)) return [x, y]
    throw new Error('no free point')
  }
  it("a hit in the Any time lane or the may-appear group's body marks the group; a hit on a state in it marks the state", () => {
    const g = graph1()
    for (const key of ['g:any', 'g:maybe']) {
      const gr = groupsOf1(g).find((x) => x.key === key)!
      const [x, y] = free(g, gr)
      expect(markItemAt(g.getNodeOnPos(x, y), groupsOf1(g), x, y)).toBe(gr)
      const n = gr.members[0]
      const cx = n.pos[0] + n.size[0] / 2
      const cy = n.pos[1] + n.size[1] / 2
      expect(markItemAt(g.getNodeOnPos(cx, cy), groupsOf1(g), cx, cy)).toBe(n)
    }
  })
  it('a level-1 group has a ref of its own (state "" is level 1) and is named as the canvas titles it', () => {
    expect(level1GroupRef('g:any')).toEqual({ kind: 'group', state: '', id: '@any' })
    expect(level1GroupRef('g:maybe')).toEqual({ kind: 'group', state: '', id: '@maybe' })
    expect(level1GroupRef('l2:list:@any')).toBeNull()
    const t = (k: string) => `<${k}>`
    expect(markLabel({ kind: 'group', state: '', id: '@any' }, t)).toBe('<canvas.groupAny>')
    expect(markLabel({ kind: 'group', state: '', id: '@maybe' }, t)).toBe('<canvas.groupMaybe>')
  })
})
