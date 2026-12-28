import { afterEach, describe, expect, it } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import type { UiRun } from '../api/contract'
import { titleBarH, titleScale } from '../domain/viewport'
import { LiteGraph } from './lg'
import { env } from './env'
import { build, groupsOf, lanesOf, nodeKey, nodeRect, overlapKey, PORT_Y, relayout, routeLinks, setTitleK, statesOf, update, zoomed, type Level1Graph } from './level1'
import { countFont, titleFont } from './nodes/draw'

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

  it('a state whose own frame is dead (every retry failed) falls back to its recorded frame', () => {
    const d = doc()
    const sf = { menu: { frame: 'run/old/m', run: 'old', seq: 2 } }
    const g = build(d, sf, prefs)
    const own = d.run!.steps[0].frame!
    const failed = env.failed
    env.failed = (r) => r === own
    try {
      update(g, d, 0, sf)
      const menu = statesOf(g).find((n) => n.sid === 'menu')!
      expect(menu.src).toBe('prev')
      expect(menu.frame).toBe('run/old/m')
    } finally {
      env.failed = failed
    }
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

  it('a state and an any-time event know which of the scenario\'s own nodes they run', () => {
    const d = doc()
    const own = (node: string) => ({ node, params: {}, template: null, as: null, irreversible: false })
    d.scenario.states[0]!.perceive.push(own('local.next_move'))
    d.scenario.states[0]!.events[0]!.conditions.push(own('local.solved'), own('local.next_move'))
    d.scenario.global_events.push({ ...structuredClone(d.scenario.states[0]!.events[0]!), id: 'close_hint', conditions: [own('local.hint')] })
    const g = build(d, {}, prefs)
    expect(statesOf(g).map((n) => n.codes)).toEqual([['local.next_move', 'local.solved'], [], []])
    expect(lanesOf(g).find((n) => n.eid === 'close_hint')!.codes).toEqual(['local.hint'])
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

  it('an incident reads open on its own step and recovered from the step the run went on at', () => {
    const d = doc()
    d.run!.steps.forEach((s, k) => Object.assign(s, { seq: k, state: k < 7 ? null : 'list', status: k === 3 ? 'paused' : 'running' }))
    // (the daemon names no state it was near: none was recognised before it)
    Object.assign(d.run!.incidents[0], { seq: 3, recovered: true, near: null })
    const g = build(d, {}, prefs)
    // nothing was recognised before it: it is on the first screen recognised after it
    const list = statesOf(g).find((n) => n.sid === 'list')!
    update(g, d, 2, {})
    expect(list.badge).toBeNull()
    update(g, d, 3, {})
    expect(list.badge).toBe('bad')
    expect(list.incidents[0]).toMatchObject({ seq: 3, back: 4 })
    update(g, d, 4, {})
    expect(list.badge).toBe('ok')
  })

  it('a part of the run that recognised nothing before the incident keeps it on the state the daemon names', () => {
    const d = doc()
    // the part held starts after the run last recognised a screen: every step in it is unknown
    d.run!.steps.forEach((s) => (s.state = null))
    Object.assign(d.run!.incidents[0], { near: 'list' })
    const g = build(d, {}, prefs)
    update(g, d, 6, {})
    expect(statesOf(g).find((n) => n.sid === 'list')!.badge).toBe('bad')
    expect(statesOf(g).find((n) => n.sid === 'list')!.incidents.map((x) => x.seq)).toEqual([6])
  })

  it('a state lists the incidents that followed it, newest first, for its ❗ to open', () => {
    const d = doc()
    d.run!.steps[5].state = d.run!.steps[6].state = 'result'
    d.run!.incidents.unshift({ ...d.run!.incidents[0], id: 'earlier', seq: 5 })
    const g = build(d, {}, prefs)
    update(g, d, 7, {})
    const n = statesOf(g).find((x) => x.sid === 'result')!
    expect(n.incidents.map((x) => x.id)).toEqual(['toy-000006-unknown_state', 'earlier'])
    expect(statesOf(g).find((x) => x.sid === 'menu')!.incidents).toEqual([])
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

  it('moving nodes leaves every other node where it was, and a reload lays out the same', () => {
    const d = doc()
    const g = build(d, {}, prefs)
    const at = (gr: Level1Graph) => Object.fromEntries(gr._nodes.map((n) => [nodeKey(n), [n.pos[0], n.pos[1]]]))
    const before = at(g)
    const st = (sid: string) => statesOf(g).find((n) => n.sid === sid)!
    // select menu and result, then drag them 100 down: litegraph draws what it selects on top,
    // so it moves them to the end of the node list
    for (const sid of ['menu', 'result']) {
      const n = st(sid)
      g._nodes.splice(g._nodes.indexOf(n), 1)
      g._nodes.push(n)
      n.pos = [n.pos[0], n.pos[1] + 100]
      g.userPos.add(n)
    }
    relayout(g)
    const after = at(g)
    for (const k of Object.keys(before)) {
      if (k === 's:menu' || k === 's:result') expect(after[k], k).toEqual([before[k][0], before[k][1] + 100])
      else expect(after[k], k).toEqual(before[k])
    }
    // a reload with those two places saved puts every node where it was before the reload
    const positions = { 's:menu': { pos: after['s:menu'] as [number, number] }, 's:result': { pos: after['s:result'] as [number, number] } }
    expect(at(build(d, {}, { positions, fold: () => null }))).toEqual(after)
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

// As in the demo, a zoom changes only the view: the title bars keep the size the last fit gave
// them (setTitleK), so the layout and every wire's sides and ends stay put on their nodes; the
// titles drawn follow the zoom inside their bars.
describe('zooming level 1', () => {
  afterEach(() => {
    setTitleK(null, 1)
    zoomed(1)
  })

  /** each wire's sides and its two ends, from the top-left corner of its node */
  const ends = (g: Level1Graph) => {
    routeLinks(g)
    return g.links1.map((l) => {
      const ra = nodeRect(l.A)
      const rb = nodeRect(l.B)
      const B = l.route!
      return { pair: `${l.edge.a}-${l.edge.b}`, sides: l.sa + l.sb, a: [B[0][0] - ra[0], B[0][1] - ra[1]], b: [B[3][0] - rb[0], B[3][1] - rb[1]] }
    })
  }

  it('keeps every wire end in its place on its node at zooms that would grow the titles', () => {
    const g = build(doc(), {}, prefs)
    // fitted at 98.5 %
    setTitleK(g, titleScale(0.985))
    zoomed(0.985)
    const at = ends(g)
    for (const s of [0.785, 0.6, 0.4, 0.25, 1.5, 2.5, 0.985]) {
      zoomed(s)
      expect({ s, ends: ends(g) }).toEqual({ s, ends: at })
    }
  })

  it('draws the titles larger zoomed out, never past the size their bars were fitted for', () => {
    const g = build(doc(), {}, prefs)
    // fitted at 40 %: bars and titles for that zoom
    setTitleK(g, titleScale(0.4))
    zoomed(0.4)
    expect(titleFont()).toBe(13 * titleScale(0.4))
    // zoomed in, the titles come back to their own size inside the taller bars
    zoomed(1.2)
    expect(titleFont()).toBe(13)
    zoomed(0.6)
    expect(titleFont()).toBe(13 * titleScale(0.6))
    // zoomed out past the fit, they stay at the fitted size
    zoomed(0.25)
    expect(titleFont()).toBe(13 * titleScale(0.4))
    expect(LiteGraph.NODE_TITLE_HEIGHT).toBe(titleBarH(0.4))
  })

  it('a narrow fit grows the titles and their bars; zooming in from it moves no wire end', () => {
    const g = build(doc(), {}, prefs)
    // fitted at 30 %: the bars and the ports below them grow with the titles
    expect(setTitleK(g, titleScale(0.3))).toBe(true)
    zoomed(0.3)
    expect(titleScale(0.3)).toBeGreaterThan(2)
    expect(LiteGraph.NODE_TITLE_HEIGHT).toBe(titleBarH(0.3))
    expect(titleFont() * 0.3).toBeGreaterThanOrEqual(10)
    const at = ends(g)
    for (const e of at) if (e.sides === 'rl') expect([e.a[1], e.b[1]]).toEqual([titleBarH(0.3) + PORT_Y, titleBarH(0.3) + PORT_Y])
    for (const s of [0.5, 0.8, 1, 2.5]) {
      zoomed(s)
      expect({ s, ends: ends(g) }).toEqual({ s, ends: at })
    }
  })

  it('the count on a wire keeps the size the fit gave the titles, at any zoom, as in the demo', () => {
    const g = build(doc(), {}, prefs)
    setTitleK(g, titleScale(0.4))
    for (const s of [0.4, 0.25, 1, 2.5]) {
      zoomed(s)
      expect({ s, fz: countFont() }).toEqual({ s, fz: Math.round(11 * titleScale(0.4)) })
    }
  })
})

describe('level 1, events that keep the state', () => {
  const withKeep = () => {
    const d = doc()
    const list = d.scenario.states.find((s) => s.id === 'list')!
    const base = list.events[0]
    list.events.push({ ...structuredClone(base), id: 'scroll', expect: null }, { ...structuredClone(base), id: 'retry', expect: { ...base.expect!, state: 'list' } })
    d.run!.steps[1].fired = ['scroll']
    return d
  }
  it("a state lists its own events that keep it there (no expect, or expecting itself), not its other events", () => {
    const d = withKeep()
    const g = build(d, {}, prefs)
    update(g, d, 0, {})
    const list = statesOf(g).find((n) => n.sid === 'list')!
    expect(list.keep).toEqual(['scroll', 'retry'])
    expect(list.keepFired).toBeNull()
    expect(statesOf(g).find((n) => n.sid === 'menu')!.keep).toEqual([])
  })
  it('the one that fired at the step is named while the run stands in the state', () => {
    const d = withKeep()
    const g = build(d, {}, prefs)
    update(g, d, 1, {})
    const list = () => statesOf(g).find((n) => n.sid === 'list')!
    expect(list().lit).toBe(true)
    expect(list().keepFired).toBe('scroll')
    update(g, d, 2, {})
    expect(list().keepFired).toBeNull()
  })
})

describe('level 1, litegraph grid snap', () => {
  it("litegraph's own Shift snap is off: the panel's 8 px snap moves the selection as one", () => {
    const d = doc()
    const g = build(d, {}, prefs)
    const ns = statesOf(g)
    ns[0].pos = [3.5, 41.25]
    ns[1].pos = [287.75, 99.125]
    g.snapToGrid(new Set(ns))
    expect(Array.from(ns[0].pos)).toEqual([3.5, 41.25])
    expect(Array.from(ns[1].pos)).toEqual([287.75, 99.125])
  })
})

describe('level 1: a collapsed state', () => {
  const TH = () => LiteGraph.NODE_TITLE_HEIGHT
  it('is its title only, and the state under it in its column moves up into the room', () => {
    const d = doc()
    // menu leads to result too: list and result share the second column
    d.scenario.edges.push({ from: 'menu', event: 'jump', to: 'result' } as never)
    const g = build(d, {}, prefs)
    const list = statesOf(g).find((n) => n.sid === 'list')!
    const result = statesOf(g).find((n) => n.sid === 'result')!
    // the toy's list and result share a column, list on top
    expect(list.pos[0]).toBe(result.pos[0])
    expect(list.pos[1]).toBeLessThan(result.pos[1])
    const y0 = result.pos[1]
    const h0 = list.size[1]
    list.ck = 1
    list.folded = true
    list.applyFold()
    relayout(g)
    const r = nodeRect(list)
    expect(r[3]).toBe(TH())
    expect(r[2]).toBe(list.pillW())
    expect(result.pos[1]).toBeCloseTo(y0 - h0, 5)
  })

  it('its wires meet it at the middle of its title', () => {
    const d = doc()
    const g = build(d, {}, prefs)
    const list = statesOf(g).find((n) => n.sid === 'list')!
    list.ck = 1
    list.folded = true
    list.applyFold()
    relayout(g)
    routeLinks(g)
    const l = g.links1.find((x) => x.A === list || x.B === list)!
    const end = l.A === list ? l.route![0] : l.route![3]
    const side = l.A === list ? l.sa : l.sb
    if (side === 'l' || side === 'r') expect(end[1]).toBeCloseTo(list.pos[1] - TH() / 2, 5)
    else expect(end[1] === list.pos[1] - TH() || end[1] === list.pos[1]).toBe(true)
  })

  it('is built collapsed when the author left it so', () => {
    const d = doc()
    const g = build(d, {}, { positions: {}, fold: (k) => (k === 'c:s:list' ? true : null) })
    const list = statesOf(g).find((n) => n.sid === 'list')!
    expect(list.flags.collapsed).toBe(true)
    expect(nodeRect(list)[3]).toBe(TH())
  })
})

describe('level 1: a collapsed any-time event', () => {
  const TH = () => LiteGraph.NODE_TITLE_HEIGHT
  /** the toy with a second any-time event */
  const two = () => {
    const d = doc()
    d.scenario.global_events.push({ ...structuredClone(d.scenario.global_events[0]), id: 'dismiss' })
    return d
  }
  it('is its title only, a pill, and the event under it in its group moves up', () => {
    const g = build(two(), {}, prefs)
    const lanes = lanesOf(g)
    expect(lanes.length).toBeGreaterThan(1)
    const [a, b] = lanes
    const y0 = b.pos[1]
    const h0 = a.size[1]
    const open = [...a.size]
    a.ck = 1
    a.folded = true
    a.applyFold()
    relayout(g)
    expect(a.flags.collapsed).toBe(true)
    expect(nodeRect(a)[3]).toBe(TH())
    expect(a.size[0]).toBe(Math.min(open[0], a.pillW()))
    expect(b.pos[1]).toBeCloseTo(y0 - h0, 5)
    // a collapsed node does not resize
    expect(a.findResizeDirection(a.pos[0] + a.size[0] - 1, a.pos[1] - 1)).toBeUndefined()
    // and opens back to its size
    a.ck = 0
    a.folded = false
    a.applyFold()
    relayout(g)
    expect([...a.size]).toEqual(open)
    expect(b.pos[1]).toBeCloseTo(y0, 5)
  })
  it('is built collapsed when the author left it so, and its dot is at the left of its title', () => {
    const first = lanesOf(build(two(), {}, prefs))[0]
    const g = build(two(), {}, { positions: {}, fold: (k) => (k === `c:${nodeKey(first)}` ? true : null) })
    const a = lanesOf(g)[0]
    expect(a.folded).toBe(true)
    expect(nodeRect(a)[3]).toBe(TH())
    expect(a.dotHit(a.pos[0] + 15, a.pos[1] - TH() / 2)).toBe(true)
    expect(a.dotHit(a.pos[0] + 60, a.pos[1] - TH() / 2)).toBe(false)
  })
})

describe('level 1: an any-time event says its verdict at the step (the demo\'s lane chip)', () => {
  it('blocked at this step: it says so and is dimmed; a step with no record says none', () => {
    const d = doc()
    const g = build(d, {}, prefs)
    update(g, d, 1, {})
    const a = lanesOf(g)[0]
    expect(a.verdict).toEqual({ kind: 'blocked', at: expect.anything() })
    expect(a.verdictText).toBe('verdict.blocked')
    expect(a.dim).toBe(true)
    d.run!.steps[1].rules![0].outcome = 'fired'
    d.run!.steps[1].fired = ['close_popup']
    update(g, d, 1, {})
    expect(a.verdictText).toBe('verdict.fired')
    expect(a.dim).toBe(false)
    d.run!.steps[5].rules = null
    update(g, d, 5, {})
    expect(a.verdict).toBeNull()
    expect(a.verdictText).toBe('verdict.none')
  })
})

describe('level 1: a node the author dropped onto another keeps the overlap (the demo\'s okOver)', () => {
  it('the node under it is not moved away; without the mark it is', () => {
    const run = (ok: boolean) => {
      const d = doc()
      const g = build(d, {}, prefs)
      const [menu, list] = statesOf(g)
      const y0 = list.pos[1]
      menu.pos = [list.pos[0] + 10, list.pos[1] + 10]
      g.userPos.add(menu)
      if (ok) g.okOver.add(overlapKey(menu, list))
      relayout(g)
      return list.pos[1] === y0
    }
    expect(run(false)).toBe(false)
    expect(run(true)).toBe(true)
  })
  it('is built from the marks the author left', () => {
    const d = doc()
    const g0 = build(d, {}, prefs)
    const [m0, l0] = statesOf(g0)
    const k = overlapKey(m0, l0)
    const g = build(d, {}, { positions: {}, fold: (key) => (key === `o:${k}` ? true : null) })
    expect([...g.okOver]).toEqual([k])
  })
})

describe('level 1 adapts its layout to the canvas (the demo\'s PH, ranks, orderL1, relayoutL1)', () => {
  // a toy scenario: states by id, declared edges from -> to, and whether the any-time group is there
  const scen = (states: string[], edges: [string, string][], lane = true): UiRun => {
    const d = doc()
    const base = d.scenario.states[0]
    d.scenario.states = states.map((id) => ({ ...base, id, events: [] }))
    d.scenario.edges = edges.map(([from, to], i) => ({ from, to, event: `e${i}` }))
    if (!lane) d.scenario.global_events = []
    d.run = null
    return d
  }
  const st = (g: Level1Graph, sid: string) => statesOf(g).find((n) => n.sid === sid)!
  const flowBox = (g: Level1Graph) => {
    const rs = statesOf(g).filter((n) => !n.anyTime).map((n) => nodeRect(n))
    return [Math.min(...rs.map((r) => r[0])), Math.min(...rs.map((r) => r[1])), Math.max(...rs.map((r) => r[0] + r[2])), Math.max(...rs.map((r) => r[1] + r[3]))]
  }

  it('the picture is 80 px on a small canvas, 100 on a short one, 120 otherwise; a resized state keeps its size', async () => {
    const { adapt } = await import('./level1')
    const { BAND, FOOT } = await import('./nodes/StateNode')
    const g = build(doc(), {}, prefs)
    st(g, 'result').size = [333, 222]
    g.userSize.add(st(g, 'result'))
    adapt(g, 500, 900)
    expect(st(g, 'menu').size[1]).toBe(BAND + 80 + FOOT)
    adapt(g, 1200, 440)
    expect(st(g, 'menu').size[1]).toBe(BAND + 80 + FOOT)
    adapt(g, 1200, 500)
    expect(st(g, 'menu').size[1]).toBe(BAND + 100 + FOOT)
    adapt(g, 1200, 800)
    expect(st(g, 'list').size[1]).toBe(BAND + 120 + FOOT)
    expect([...st(g, 'result').size]).toEqual([333, 222])
    // a reset of the layout goes back to the size the canvas asks for, not a fixed one
    const { forgetPlaces } = await import('./level1')
    adapt(g, 500, 900)
    forgetPlaces(g)
    expect(st(g, 'result').size[1]).toBe(BAND + 80 + FOOT)
  })

  it('ranks columns from every root at once: a state two roots reach sits after the nearer one', () => {
    // a -> x -> y and b -> y: y is one step from b, so it shares x's column
    const g = build(scen(['a', 'x', 'y', 'b'], [['a', 'x'], ['x', 'y'], ['b', 'y']], false), {}, prefs)
    expect(st(g, 'a').pos[0]).toBe(st(g, 'b').pos[0])
    expect(st(g, 'y').pos[0]).toBe(st(g, 'x').pos[0])
    expect(st(g, 'x').pos[0]).toBeGreaterThan(st(g, 'a').pos[0])
  })

  it('orders a column so its wires run straight: the order that cuts the wires\' rise wins over file order', () => {
    // r -> b1, r -> b2; b1 -> c2 and b2 -> c1: in file order the two last wires cross
    const g = build(scen(['r', 'b1', 'b2', 'c1', 'c2'], [['r', 'b1'], ['r', 'b2'], ['b1', 'c2'], ['b2', 'c1']], false), {}, prefs)
    // each b and the c it leads to end up side by side, so neither wire rises or falls
    expect(st(g, 'b1').pos[1]).toBe(st(g, 'c2').pos[1])
    expect(st(g, 'b2').pos[1]).toBe(st(g, 'c1').pos[1])
  })

  it('the order does not depend on where the author put nodes, so a reload lays out the same', () => {
    const d = scen(['r', 'b1', 'b2', 'c1', 'c2'], [['r', 'b1'], ['r', 'b2'], ['b1', 'c2'], ['b2', 'c1']], false)
    const plain = build(d, {}, prefs)
    const moved = build(d, {}, { positions: { 's:r': { pos: [0, 900] } }, fold: () => null })
    for (const sid of ['b1', 'b2', 'c1', 'c2']) expect([...st(moved, sid).pos], sid).toEqual([...st(plain, sid).pos])
  })

  it('on a wide, short canvas the any-time group takes a column of its own on the left: height is what is short', async () => {
    const { adapt } = await import('./level1')
    const g = build(doc(), {}, prefs)
    adapt(g, 2400, 460)
    const any = groupsOf(g).find((gr) => gr.key === 'g:any')!
    const f = flowBox(g)
    expect(any.pos[0] + any.size[0]).toBeLessThan(f[0])
    expect(any.pos[1] + any.size[1]).toBeLessThanOrEqual(f[3] + 1)
  })

  it('on a tall, narrow canvas it goes under a column of states and adds no width', async () => {
    const { adapt } = await import('./level1')
    const g = build(doc(), {}, prefs)
    adapt(g, 520, 1600)
    const any = groupsOf(g).find((gr) => gr.key === 'g:any')!
    const f = flowBox(g)
    expect(any.pos[0]).toBeGreaterThanOrEqual(f[0] - 1)
    expect(any.pos[0] + any.size[0]).toBeLessThanOrEqual(f[2] + 1)
    expect(any.pos[1]).toBeGreaterThan(f[1])
  })

  it('with many any-time events on a wide canvas they lie in a row along the bottom', async () => {
    const { adapt } = await import('./level1')
    const d = scen(['a', 'b'], [['a', 'b']])
    d.scenario.global_events = Array.from({ length: 6 }, (_, i) => ({ ...doc().scenario.global_events[0], id: `g${i}` }))
    const g = build(d, {}, prefs)
    adapt(g, 2600, 900)
    const lanes = lanesOf(g)
    expect(new Set(lanes.map((n) => n.pos[1])).size).toBe(1)
    expect(lanes[0].pos[1]).toBeGreaterThan(flowBox(g)[3])
  })

  it('states that may appear at any time stay out of the flow and never overlap it', async () => {
    const { adapt } = await import('./level1')
    const g = build(scen(['a', 'b', 'lonely'], [['a', 'b']]), {}, prefs)
    for (const [w, h] of [[2400, 460], [520, 1600], [1200, 800]] as const) {
      adapt(g, w, h)
      const maybe = groupsOf(g).find((gr) => gr.key === 'g:maybe')!
      const box: [number, number, number, number] = [maybe.pos[0], maybe.pos[1], maybe.size[0], maybe.size[1]]
      for (const n of [st(g, 'a'), st(g, 'b'), ...lanesOf(g)]) {
        const r = nodeRect(n)
        const apart = r[0] >= box[0] + box[2] || r[0] + r[2] <= box[0] || r[1] >= box[1] + box[3] || r[1] + r[3] <= box[1]
        expect(apart, `${w}x${h} ${nodeKey(n)}`).toBe(true)
      }
    }
  })
})
