// Level 1: the state graph. One node per state, one wire per pair of states, and on the left the
// groups that are not part of the flow: states that may appear at any time (no edge in or out)
// and the any-time group (global events and unknown-screen recovery).
import type { UiRun, UiStep, StateFrames } from '../api/contract'
import { recoveredIndex } from '../domain/keyFrames'
import { ownNodes } from '../domain/ownNodes'
import { GAP_X, GAP_Y, ranks } from '../domain/autoLayout'
import { anyTimeStates, dwellUpTo, firedAt, pairEdges, trail, type PairEdge } from '../domain/edges'
import { frameStateAt } from '../domain/frameRanges'
import { stateHue } from '../domain/timelineBands'
import type { Placed } from '../stores/canvas'
import { FONT, LGraph, LiteGraph, type LGraphNode } from './lg'
import { TITLE_H } from '../domain/viewport'
import { env } from './env'
import { verdictOf, verdictWords } from '../domain/verdict'
import { observedPairs, type Observed } from './observed'
import { foldPhase } from './groupFold'
import { FoldGroup, GROUP_PAD, groupTitleH } from './nodes/FoldGroup'
import { LaneNode } from './nodes/LaneNode'
import { BAND, FOOT, StateNode } from './nodes/StateNode'

export const STATE_W = 200
/** the picture's height by the canvas' size (the demo's PH): 80 on a small canvas, 100 on a short one */
export const picH = (w: number, h: number): number => (w < 600 || h < 450 ? 80 : h < 600 ? 100 : 120)
/** the body: the port band, the picture (120 px until the canvas is measured) and the footer */
export const stateH = (ph: number): number => BAND + ph + FOOT
export const STATE_H = stateH(120)
export const LANE_H = 32
const TH = () => LiteGraph.NODE_TITLE_HEIGHT
const GROUP_GAP = 30
const MEMBER_GAP = 12
/** between any-time events laid in a row */
const ROW_GAP = 12

export type Bezier = [[number, number], [number, number], [number, number], [number, number]]
export type Side = 'r' | 'l' | 'b' | 't'

export interface Link1 {
  edge: PairEdge
  A: StateNode
  B: StateNode
  /** -1: not among the last three transitions; 0 newest .. 2 oldest */
  rank: number
  /** the transition that lit it ran from `a` to `b` (true) or back */
  litForward: boolean
  route: Bezier | null
  sa: Side
  sb: Side
  /** a pair no declared edge joins, that the run moved between: each time, and on which step */
  obs?: Observed['ts']
}

/** where a group of level 1 goes: under column k, a column of its own left or right, or (the
 * any-time events) a row along the bottom */
export type Slot = number | 'L' | 'R' | 'B'

export interface Level1Prefs {
  positions: Record<string, Placed>
  /** the author's own fold of a group, or null */
  fold: (key: string) => boolean | null
}

export class Level1Graph extends LGraph {
  scenarioId = ''
  links1: Link1[] = []
  groups1: FoldGroup[] = []
  /** where the automatic layout puts each node (pos), before the author's own places */
  auto = new Map<LGraphNode, [number, number]>()
  /** nodes the author moved or resized */
  userPos = new Set<LGraphNode>()
  userSize = new Set<LGraphNode>()
  /** pairs the author left overlapping on purpose (one dropped onto the other): neither is moved off */
  okOver = new Set<string>()
  /** the size each node has before the author resizes it */
  base = new Map<LGraphNode, [number, number]>()
  /** the flow's columns, left to right, each top to bottom (its order chosen by orderCols) */
  cols: StateNode[][] = []
  /** the columns as the ranks give them, before any reordering (a reset of the layout goes back to them) */
  rankCols: StateNode[][] = []
  /** the picture's height (picH) */
  ph = 120
  /** the canvas' size, once measured */
  view: { w: number; h: number } | null = null
  /** where the two groups went, chosen for the canvas' size at `placedAt`; null: choose again */
  place: { iso: Slot | null; lane: Slot | null } | null = null
  placedAt: { w: number; h: number } | null = null
  /** the scenario-order of the nodes (litegraph reorders `_nodes` to draw a dragged node on top) */
  order: LGraphNode[] = []
  /** litegraph's own grid snap is off (its Shift+drag snaps each node to the grid on release, so a
   * selection would not move as one): the panel snaps a drag itself, only near a grid line */
  override getSnapToGridSize(): number {
    return 0
  }
}

export const statesOf = (g: LGraph) => g._nodes.filter((n): n is StateNode => n instanceof StateNode)
export const lanesOf = (g: LGraph) => g._nodes.filter((n): n is LaneNode => n instanceof LaneNode)
export const groupsOf = (g: Level1Graph) => g.groups1
export const nodeKey = (n: LGraphNode) => (n instanceof StateNode ? `s:${n.sid}` : n instanceof LaneNode ? `e:${n.eid}` : '')

let mctx: CanvasRenderingContext2D | null | undefined
/** text width at the base title size; an estimate where there is no canvas (tests) */
function textW(s: string): number {
  if (mctx === undefined) {
    try {
      mctx = typeof document !== 'undefined' && !/jsdom/i.test(navigator.userAgent) ? document.createElement('canvas').getContext('2d') : null
    } catch {
      mctx = null
    }
  }
  if (!mctx) return s.length * 7.5
  mctx.font = `13px ${FONT}`
  return mctx.measureText(s).width
}

export { anyTimeStates }

/** Build level 1 for a run document. `stateFrames` gives unreached states their recorded frame;
 * `prefs` the author's places and folds. The graph stands on the run's last step. */
export function build(doc: UiRun, stateFrames: StateFrames, prefs: Level1Prefs, view?: { w: number; h: number }): Level1Graph {
  const s = doc.scenario
  const g = new Level1Graph()
  g.scenarioId = s.id
  if (view) {
    g.view = { w: view.w, h: view.h }
    g.ph = picH(view.w, view.h)
  }
  const sh = stateH(g.ph)
  const nodes = new Map<string, StateNode>()
  const maybe = new Set(anyTimeStates(s))
  const w = Math.max(STATE_W, ...s.states.map((x) => Math.ceil(textW(x.id)) + 110))
  s.states.forEach((st, i) => {
    const n = new StateNode(st.id)
    n.sid = st.id
    n.hue = stateHue(i)
    n.anyTime = maybe.has(st.id)
    n.size = [w, sh]
    g.base.set(n, [w, sh])
    g.add(n)
    nodes.set(st.id, n)
  })
  for (const e of pairEdges(s, [])) {
    const A = nodes.get(e.a)
    const B = nodes.get(e.b)
    if (A && B) g.links1.push({ edge: e, A, B, rank: -1, litForward: true, route: null, sa: 'r', sb: 'l' })
  }
  if (maybe.size) {
    const gr = new FoldGroup('', 'g:maybe')
    gr.members = [...maybe].map((id) => nodes.get(id)!)
    for (const n of gr.members) (n as StateNode).fg = gr
    g.add(gr)
    g.groups1.push(gr)
  }
  const lane = [...s.global_events.map((e) => [e.id, 'global'] as const), ...s.on_unknown.map((e) => [e.id, 'unknown'] as const)]
  if (lane.length) {
    const gr = new FoldGroup('', 'g:any')
    const lw = Math.max(STATE_W, ...lane.map(([id]) => Math.ceil(textW(id)) + 90))
    for (const [id, kind] of lane) {
      const n = new LaneNode(id)
      n.eid = id
      n.lane = kind
      n.fg = gr
      n.size = [lw, LANE_H]
      g.base.set(n, [lw, LANE_H])
      g.add(n)
      gr.members.push(n)
    }
    g.add(gr)
    g.groups1.push(gr)
  }
  for (const gr of g.groups1) {
    const f = prefs.fold(gr.key)
    gr.fold = f ?? false
    gr.k = gr.fold ? 1 : 0
  }
  g.order = [...g._nodes]
  // the flow's columns by rank, in the scenario's order inside each
  const rk = ranks(s.states.map((x) => x.id), s.edges, maybe)
  for (const st of s.states) if (!maybe.has(st.id)) (g.rankCols[rk[st.id]] ??= []).push(nodes.get(st.id)!)
  g.rankCols = g.rankCols.filter(Boolean)
  g.cols = g.rankCols.map((c) => [...c])
  // the overlaps the author made on purpose
  const all = [...statesOf(g), ...lanesOf(g)]
  for (let x = 0; x < all.length; x++)
    for (let y = x + 1; y < all.length; y++) {
      const k = overlapKey(all[x], all[y])
      if (prefs.fold(`o:${k}`)) g.okOver.add(k)
    }
  // the states and any-time events the author left collapsed
  for (const n of [...statesOf(g), ...lanesOf(g)])
    if (prefs.fold(`c:${nodeKey(n)}`)) {
      n.folded = true
      n.ck = 1
    }
  for (const n of g._nodes) {
    const p = prefs.positions[nodeKey(n)]
    if (!p) continue
    n.pos = [p.pos[0], p.pos[1]]
    g.userPos.add(n)
    if (p.size) {
      n.size = [p.size[0], p.size[1]]
      g.userSize.add(n)
    }
  }
  orderCols(g)
  update(g, doc, Math.max(0, (doc.run?.steps.length ?? 0) - 1), stateFrames)
  return g
}

/** The canvas is `w` x `h`: the picture takes the height the size asks for (the author's resized
 * states keep theirs), and a change of more than 40 px chooses again where the groups go. True
 * when it laid level 1 out again. */
export function adapt(g: Level1Graph, w: number, h: number): boolean {
  let changed = false
  const ph = picH(w, h)
  if (ph !== g.ph) {
    g.ph = ph
    for (const n of statesOf(g)) {
      const b: [number, number] = [g.base.get(n)?.[0] ?? n.size[0], stateH(ph)]
      g.base.set(n, b)
      if (!g.userSize.has(n)) n.setOpenSize(b[0], b[1])
    }
    changed = true
  }
  g.view = { w, h }
  const p = g.placedAt
  if (!p || Math.abs(w - p.w) > 40 || Math.abs(h - p.h) > 40) {
    g.place = null
    changed = true
  }
  if (changed) relayout(g)
  return changed
}

/** Each column of two to five states takes the order whose wires pass through the fewest other
 * nodes and rise and fall the least (the demo's orderL1). The author's own places take no part,
 * so a reload with them orders the same. */
export function orderCols(g: Level1Graph): void {
  const keepPos = new Map(g._nodes.map((n) => [n, [n.pos[0], n.pos[1]] as [number, number]]))
  const userPos = new Set(g.userPos)
  g.userPos.clear()
  const score = (): number => {
    relayout(g)
    const rects = g._nodes.filter((n) => !isHidden(n)).map((n) => ({ n, r: rectOf(n) }))
    let hits = 0
    let len = 0
    for (const l of g.links1) {
      if (l.obs) continue
      const [a, b] = l.B.pos[0] < l.A.pos[0] ? [l.B, l.A] : [l.A, l.B]
      const ra = rectOf(a)
      const rb = rectOf(b)
      const p0 = [ra[0] + ra[2], ra[1] + TH() + PORT_Y]
      const p3 = [rb[0], rb[1] + TH() + PORT_Y]
      const d = Math.hypot(p3[0] - p0[0], p3[1] - p0[1]) * 0.25
      len += Math.abs(p3[1] - p0[1])
      for (let t = 0.04; t < 0.97; t += 0.04) {
        const u = 1 - t
        const x = u * u * u * p0[0] + 3 * u * u * t * (p0[0] + d) + 3 * u * t * t * (p3[0] - d) + t * t * t * p3[0]
        const y = u * u * u * p0[1] + 3 * u * u * t * p0[1] + 3 * u * t * t * p3[1] + t * t * t * p3[1]
        if (rects.some(({ n, r }) => n !== a && n !== b && x > r[0] - 4 && x < r[0] + r[2] + 4 && y > r[1] - 4 && y < r[1] + r[3] + 4)) hits++
      }
    }
    return hits * 10000 + len
  }
  const perms = <T>(a: T[]): T[][] => (a.length <= 1 ? [a] : a.flatMap((x, i) => perms([...a.slice(0, i), ...a.slice(i + 1)]).map((r) => [x, ...r])))
  for (const col of g.cols) {
    if (col.length < 2 || col.length > 5) continue
    let best = [...col]
    let bs = Infinity
    for (const pm of perms([...col])) {
      col.splice(0, col.length, ...pm)
      const sc = score()
      if (sc < bs) {
        bs = sc
        best = pm
      }
    }
    col.splice(0, col.length, ...best)
  }
  for (const n of userPos) g.userPos.add(n)
  for (const [n, p] of keepPos) if (g.userPos.has(n)) n.pos = p
  relayout(g)
}

/** Grow (or shrink back) every title bar by `k` (the view's titleScale) and lay out again, so the
 * taller bars do not overlap. False when `k` is what it already is. */
export function setTitleK(g: Level1Graph | null, k: number): boolean {
  if (k === env.k && LiteGraph.NODE_TITLE_HEIGHT === Math.round(TITLE_H * k)) return false
  env.k = k
  LiteGraph.NODE_TITLE_HEIGHT = Math.round(TITLE_H * k)
  if (g) {
    g.place = null
    for (const gr of g.groups1) gr.fitTitle()
    relayout(g)
  }
  return true
}

/** The view zoomed to scale `s` (the wheel, the buttons, an animation). Only the drawn titles
 * follow it, inside their bars (titleFont). The bars keep the size the last fit gave them
 * (setTitleK), so nothing is laid out again and every wire keeps its sides and its ends. */
export function zoomed(s: number): void {
  env.scale = s
}

/** Forget the author's places and sizes: every node goes back to its base size and the
 * automatic layout. Returns nothing; the caller animates from the old places. */
export function forgetPlaces(g: Level1Graph): void {
  g.userPos.clear()
  g.userSize.clear()
  g.okOver.clear()
  for (const [n, s] of g.base) {
    if (n instanceof StateNode || n instanceof LaneNode) n.setOpenSize(s[0], s[1])
    else n.size = [s[0], s[1]]
  }
  // the way a first load lays out: columns by rank, the groups placed afresh, the order chosen again
  g.cols = g.rankCols.map((c) => [...c])
  g.place = null
  orderCols(g)
}

const rectOf = (n: LGraphNode): [number, number, number, number] => [n.pos[0], n.pos[1] - TH(), n.size[0], n.size[1] + TH()]
const hit = (a: readonly number[], b: readonly number[], gap: number) =>
  a[0] < b[0] + b[2] + gap && a[0] + a[2] + gap > b[0] && a[1] < b[1] + b[3] + gap && a[1] + a[3] + gap > b[1]

/** Lay level 1 out from the nodes' sizes and the groups' fold. Nodes the author placed keep their
 * place; an automatically placed node they now cover moves down. Groups fit their members. */
export function relayout(g: Level1Graph): void {
  // in the scenario's order, not `_nodes`': litegraph moves what it selects to the end of that to
  // draw it on top, and the layout's first state is its first column, so selecting and dragging
  // nodes moved others that were never touched (and a reload put them back)
  const states = g.order.filter((n): n is StateNode => n instanceof StateNode)
  // a collapsed (or folding) state is its title, its pill as wide as the title size asks
  for (const n of [...states, ...lanesOf(g)]) if (n.ck > 0 || n.full) n.applyFold()
  const inGroup = new Set(g.groups1.flatMap((gr) => gr.members))
  const flow = states.filter((n) => !inGroup.has(n))
  const sw = Math.max(STATE_W, ...flow.map((n) => n.size[0]))
  const cols = g.cols.map((c) => c.filter((n) => !inGroup.has(n))).filter((c) => c.length)
  const placed: LGraphNode[] = []
  const place = (n: LGraphNode, x: number, y: number) => {
    g.auto.set(n, [x, y])
    if (g.userPos.has(n)) return
    n.pos = [x, y]
    placed.push(n)
  }
  // a state's room in its column: a collapsed one leaves its room to those below; one the author
  // resized keeps the room its automatic size takes
  const roomH = (n: StateNode) => (n.ck > 0 ? n.size[1] : g.userSize.has(n) ? (g.base.get(n)?.[1] ?? n.size[1]) : n.size[1]) + TH()
  const colH = cols.map((c) => c.reduce((y, n) => y + roomH(n), 0) + GAP_Y * (c.length - 1))
  // a group is as wide as its widest member, or its title at the current size (arrow, bold text)
  for (const gr of g.groups1) gr.minW = Math.ceil(26 * env.k + textW(gr.title) * 1.08 * env.k + 12)
  const iso = g.groups1.find((gr) => gr.key === 'g:maybe') ?? null
  const lane = g.groups1.find((gr) => gr.key === 'g:any') ?? null
  const gap = (n: LGraphNode) => (n instanceof LaneNode ? MEMBER_GAP / 2 : MEMBER_GAP)
  const shut = (gr: FoldGroup, full: number) => full + (groupTitleH() - full) * foldPhase(gr).shrink
  const colBox = (gr: FoldGroup): [number, number] => {
    const ms = gr.members
    const inner = ms.reduce((y, n) => y + n.size[1] + TH() + gap(n), 0) - (ms.length ? gap(ms[ms.length - 1]) : 0)
    return [Math.max(gr.minW, ...ms.map((n) => n.size[0] + 2 * GROUP_PAD)), shut(gr, inner + groupTitleH() + 6 + GROUP_PAD)]
  }
  const rowBox = (gr: FoldGroup): [number, number] => {
    const ms = gr.members
    const w = ms.reduce((x, n) => x + n.size[0] + ROW_GAP, 0) - ROW_GAP + 2 * GROUP_PAD
    return [Math.max(gr.minW, w), shut(gr, Math.max(0, ...ms.map((n) => n.size[1] + TH())) + groupTitleH() + 6 + GROUP_PAD)]
  }
  // where the groups go: the place that lets the whole fit the canvas largest (the demo's
  // relayoutL1 option search); before the canvas is measured, a column of their own on the left
  if (!g.place) {
    g.place = { iso: iso ? 'L' : null, lane: lane ? 'L' : null }
    g.placedAt = g.view ? { ...g.view } : null
    if (g.view) {
      const v = g.view
      const iB = iso ? colBox(iso) : [0, 0]
      const lB = lane ? colBox(lane) : [0, 0]
      const lR = lane ? rowBox(lane) : [0, 0]
      const ks = cols.map((_, k) => k)
      const iOpts: (Slot | null)[] = iso ? ['L', ...ks, 'R'] : [null]
      const lOpts: (Slot | null)[] = lane ? ['L', ...ks, 'R', 'B'] : [null]
      let bs = -Infinity
      for (const ki of iOpts)
        for (const kl of lOpts) {
          const ws = new Map<Slot, number>()
          const hs = new Map<Slot, number>()
          const add = (k: Slot | null, w: number, h: number) => {
            if (k === null) return
            ws.set(k, Math.max(ws.get(k) ?? 0, w))
            hs.set(k, hs.has(k) ? hs.get(k)! + GROUP_GAP + h : h)
          }
          cols.forEach((_, k) => add(k, sw, colH[k]))
          add(ki, iB[0], iB[1])
          if (kl !== 'B') add(kl, lB[0], lB[1])
          let W = [...ws.values()].reduce((x, w) => x + w, 0) + GAP_X * Math.max(0, ws.size - 1)
          let H = Math.max(0, ...hs.values())
          if (kl === 'B') {
            W = Math.max(W, lR[0])
            H += GROUP_GAP + lR[1]
          }
          const sc = Math.min((v.w - 88) / Math.max(1, W), (v.h - 88) / Math.max(1, H))
          if (sc > bs + 1e-3) {
            bs = sc
            g.place = { iso: ki, lane: kl }
          }
        }
    }
  }
  const { iso: ki, lane: kl } = g.place
  const slots: Slot[] = [...(ki === 'L' || kl === 'L' ? ['L' as const] : []), ...cols.map((_, k) => k), ...(ki === 'R' || kl === 'R' ? ['R' as const] : [])]
  // a group stacked down a column from `top`, or laid in a row; returns its bottom
  const stack = (gr: FoldGroup, x: number, top: number): number => {
    let y = top + groupTitleH() + 6
    for (const n of gr.members) {
      place(n, x + GROUP_PAD, y + TH())
      y += n.size[1] + TH() + gap(n)
    }
    fitGroup(gr)
    return gr.pos[1] + gr.size[1]
  }
  const row = (gr: FoldGroup, x: number, top: number): void => {
    let rx = x + GROUP_PAD
    for (const n of gr.members) {
      place(n, rx, top + groupTitleH() + 6 + TH())
      rx += n.size[0] + ROW_GAP
    }
    fitGroup(gr)
  }
  // the flow's first column at x 0; a column of the groups' own on the left stands before it
  const width = (k: Slot) => {
    const here = typeof k === 'number' ? sw : 0
    return Math.max(here, ki === k && iso ? colBox(iso)[0] : 0, kl === k && lane ? colBox(lane)[0] : 0, 40)
  }
  let x = slots[0] === 'L' ? -(width('L') + GAP_X) : 0
  let bottom = 0
  for (const k of slots) {
    const w = width(k)
    let y = 0
    if (typeof k === 'number')
      for (const n of cols[k]) {
        place(n, x + (w - sw) / 2, y + TH())
        y += roomH(n) + GAP_Y
      }
    let b = typeof k === 'number' ? y - GAP_Y : 0
    for (const [gr, at] of [[iso, ki], [lane, kl]] as const)
      if (gr && at === k) {
        const top = b > 0 ? b + GROUP_GAP : 0
        b = stack(gr, x + (w - colBox(gr)[0]) / 2, top)
      }
    bottom = Math.max(bottom, b)
    x += w + GAP_X
  }
  if (lane && kl === 'B') row(lane, slots[0] === 'L' ? -(width('L') + GAP_X) : 0, bottom + GROUP_GAP)
  // an automatic node the author's nodes now cover moves down, below them
  const fixed = [...g.userPos, ...g.userSize].filter((n) => !isHidden(n))
  if (fixed.length) {
    const done: LGraphNode[] = [...fixed]
    for (const n of placed) {
      if (isHidden(n)) continue
      for (let guard = 0; guard < 40; guard++) {
        const a = rectOf(n)
        const o = done.find((f) => f !== n && hit(a, rectOf(f), 16) && !g.okOver.has(overlapKey(n, f)))
        if (!o) break
        const b = rectOf(o)
        n.pos = [n.pos[0], n.pos[1] + (b[1] + b[3] + 16 - a[1])]
      }
      done.push(n)
    }
    for (const gr of g.groups1) fitGroup(gr)
  }
}

/** the name of a pair of nodes, the same either way round (an overlap the author made) */
export const overlapKey = (a: LGraphNode, b: LGraphNode): string => [nodeKey(a), nodeKey(b)].sort().join('|')
/** the nodes the author's node `n` now overlaps */
export const overlapsOf = (g: Level1Graph, n: LGraphNode): LGraphNode[] =>
  [...statesOf(g), ...lanesOf(g)].filter((f) => f !== n && !isHidden(f) && hit(rectOf(n), rectOf(f), 0))
const isHidden = (n: LGraphNode) => (n instanceof StateNode || n instanceof LaneNode) && n.hidden

/** The group's box: its members plus padding, the title above; folding shrinks it to the title. */
export function fitGroup(gr: FoldGroup): void {
  if (!gr.members.length) return
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const n of gr.members) {
    const r = rectOf(n)
    x0 = Math.min(x0, r[0])
    y0 = Math.min(y0, r[1])
    x1 = Math.max(x1, r[0] + r[2])
    y1 = Math.max(y1, r[1] + r[3])
  }
  const th = groupTitleH()
  const full = y1 - y0 + th + 6 + GROUP_PAD
  // the box shrinks only once its contents are gone (foldPhase)
  const h = full + (th - full) * foldPhase(gr).shrink
  gr.pos = [x0 - GROUP_PAD, y0 - th - 6]
  gr.size = [Math.max(x1 - x0 + 2 * GROUP_PAD, gr.minW), h]
}

/** Update the graph for step `index`: what each state shows, the counts and the trail. */
/** `still`: the run stood still then, so no state is the current one and nothing just happened */
export function update(g: Level1Graph, doc: UiRun, index: number, stateFrames: StateFrames, still = false): void {
  const s = doc.scenario
  const run = doc.run
  const steps: UiStep[] = run?.steps ?? []
  const i = Math.min(Math.max(0, index), steps.length - 1)
  const upTo = i >= 0 ? steps.slice(0, i + 1) : []
  const cur = i >= 0 && !still ? steps[i].state : null
  const before = run?.before
  const dw = dwellUpTo(steps, i, before)
  const ranges = run?.frame_ranges ?? []

  // the latest kept frame of each state up to the step, and the last known state before each step
  const lastFrame = new Map<string, number>()
  const visited = new Set<string>(Object.keys(before?.dwell_ms ?? {}))
  for (let k = 0; k <= i; k++) {
    const st = steps[k].state
    if (!st) continue
    visited.add(st)
    if (steps[k].frame && frameStateAt(ranges, k) === 'kept') lastFrame.set(st, k)
  }
  const firstOf = new Map<number, number>()
  steps.forEach((x, k) => {
    if (!firstOf.has(x.seq)) firstOf.set(x.seq, k)
  })
  const incidents = run?.incidents ?? []
  const incidentState = (seq: number): string | null => {
    const j = firstOf.get(seq)
    // one before the steps held: the daemon says where it was
    if (j === undefined) return i >= 0 && seq < steps[i].seq ? (incidents.find((x) => x.seq === seq)?.near ?? null) : null
    if (j > i) return null
    for (let k = j; k >= 0; k--) if (steps[k].state) return steps[k].state
    // nothing recognised before it in the part held: the daemon says what the run last recognised
    const near = incidents.find((x) => x.seq === seq)?.near
    if (near) return near
    // nothing recognised before it at all: the first screen recognised after it, already on the
    // incident's own step (no other node can say it happened)
    for (let k = j + 1; k < steps.length; k++) if (steps[k].state) return steps[k].state
    return null
  }
  const backAt = new Map(incidents.map((x) => [x.id, recoveredIndex(steps, x)]))
  /** as of the step shown: on the incident's own step it is still open */
  const overBy = (x: (typeof incidents)[number]) => {
    const b = backAt.get(x.id)!
    if (!firstOf.has(x.seq)) return x.back !== null && steps[i].seq >= x.back
    return x.recovered && i >= (b >= 0 ? b : firstOf.get(x.seq)! + 1)
  }
  const firedNow = new Set(i >= 0 && !still ? firedAt(steps[i]) : [])
  const byId = new Map(s.states.map((x) => [x.id, x]))

  for (const n of statesOf(g)) {
    const sid = n.sid
    const k = lastFrame.get(sid)
    const sf = stateFrames[sid]
    n.lit = cur === sid
    n.faint = !visited.has(sid)
    // its own frame, unless that one is dead (every retry failed) and a recorded one is there
    if (k !== undefined && !(sf && steps[k].frame && env.failed(steps[k].frame!))) {
      n.src = 'now'
      n.frame = steps[k].frame
      n.fseq = steps[k].seq
      n.prev = null
    } else if (sf) {
      n.src = 'prev'
      n.frame = sf.frame
      n.fseq = null
      n.prev = { run: sf.run, seq: sf.seq }
    } else {
      n.src = 'never'
      n.frame = null
      n.fseq = null
      n.prev = null
    }
    n.dwell = visited.has(sid) ? (dw.by[sid] ?? 0) : null
    n.share = dw.total > 0 ? (dw.by[sid] ?? 0) / dw.total : 0
    const mine = incidents.filter((x) => incidentState(x.seq) === sid).sort((a, b) => b.seq - a.seq)
    n.incidents = mine.map((x) => ({ id: x.id, seq: x.seq, kind: x.kind, reason: x.reason, back: steps[backAt.get(x.id)!]?.seq ?? x.back ?? null }))
    n.badge = mine.length ? (mine.every(overBy) ? 'ok' : 'bad') : null
    n.codes = ownNodes(byId.get(sid))
    // the events that keep the state (no expect, or expecting the state itself): listed in the node,
    // not wired; the one that fired at the step is named while the run stands here
    n.keep = (byId.get(sid)?.events ?? []).filter((e) => !e.expect || e.expect.state === sid).map((e) => e.id)
    n.keepFired = n.lit ? (n.keep.find((id) => firedNow.has(id)) ?? null) : null
  }

  const counts = new Map<string, number>()
  for (const of of Object.values(before?.fired ?? {})) for (const [id, n] of Object.entries(of)) counts.set(id, (counts.get(id) ?? 0) + n)
  for (const st of upTo) for (const id of firedAt(st)) counts.set(id, (counts.get(id) ?? 0) + 1)
  const now = firedNow
  // each any-time event's verdict at this step (none when the step's record is not here), dimmed
  // unless it fired
  const rules = i >= 0 && !still ? steps[i].rules : null
  const defs = new Map([...s.global_events, ...s.on_unknown].map((e) => [e.id, e]))
  for (const n of lanesOf(g)) {
    n.count = counts.get(n.eid) ?? 0
    n.firedNow = now.has(n.eid)
    const def = defs.get(n.eid)
    n.codes = ownNodes(def)
    n.verdict = rules && def ? verdictOf(rules.find((r) => r.event_id === n.eid), def) : null
    const [k, a] = verdictWords(n.verdict)
    n.verdictText = env.t(k, a)
    n.dim = !n.firedNow
  }
  for (const gr of g.groups1) gr.lit = gr.members.some((m) => m instanceof LaneNode && m.firedNow)

  // the changes no declared edge joins (over the whole run, as the demo): dashed wires of their own
  const seen = observedPairs(s, steps, run?.moves)
  const nodes = new Map(statesOf(g).map((n) => [n.sid, n]))
  g.links1 = g.links1.filter((l) => !l.obs || seen.some((o) => o.a === l.edge.a && o.b === l.edge.b))
  for (const o of seen) {
    const A = nodes.get(o.a)
    const B = nodes.get(o.b)
    if (!A || !B) continue
    const l = g.links1.find((x) => x.obs && x.edge.a === o.a && x.edge.b === o.b)
    const count = o.ts.reduce((n, w) => n + w.n, 0)
    if (l) {
      l.obs = o.ts
      l.edge = { a: o.a, b: o.b, count, events: [] }
    } else g.links1.push({ edge: { a: o.a, b: o.b, count, events: [] }, A, B, rank: -1, litForward: true, route: null, sa: 'r', sb: 'l', obs: o.ts })
  }
  const edges = new Map(pairEdges(s, upTo, before?.fired).map((e) => [`${e.a}\u0000${e.b}`, e]))
  const tr = still ? [] : trail(steps, i)
  for (const l of g.links1) {
    if (!l.obs) l.edge = edges.get(`${l.edge.a}\u0000${l.edge.b}`) ?? l.edge
    const r = tr.findIndex((t) => (t.from === l.edge.a && t.to === l.edge.b) || (t.from === l.edge.b && t.to === l.edge.a))
    l.rank = r
    l.litForward = r >= 0 ? tr[r].from === l.edge.a : true
  }
}

/** The any-time group fired at this step (one of its events acted). */
export const anyFiredNow = (g: Level1Graph) => lanesOf(g).some((n) => n.firedNow)

// ---------------------------------------------------------------- wires

const SIDES: Record<Side, [number, number]> = { r: [1, 0], l: [-1, 0], b: [0, 1], t: [0, -1] }

/** where a wire meets a state's side: the first slot line, just under the title bar (litegraph's
 * slot 0), so the count between two neighbours sits at title height */
export const PORT_Y = 14

function sidePoint(r: readonly number[], s: Side): [number, number] {
  // on a collapsed state (its title only) the middle of its title; folding, on the way there
  const y = r[1] + Math.min(TH() + PORT_Y, Math.max(TH() / 2, r[3] - TH() / 2))
  if (s === 'r') return [r[0] + r[2], y]
  if (s === 'l') return [r[0], y]
  if (s === 'b') return [r[0] + r[2] / 2, r[1] + r[3]]
  return [r[0] + r[2] / 2, r[1]]
}

export function bezierAt(B: Bezier, t: number): [number, number] {
  const m = 1 - t
  return [
    m * m * m * B[0][0] + 3 * m * m * t * B[1][0] + 3 * m * t * t * B[2][0] + t * t * t * B[3][0],
    m * m * m * B[0][1] + 3 * m * m * t * B[1][1] + 3 * m * t * t * B[2][1] + t * t * t * B[3][1],
  ]
}

/** a wire's curve from P, leaving side `sa`, to Q, entering side `sb` (level 2 uses it too) */
export function wireCurve(P: [number, number], sa: Side, Q: [number, number], sb: Side): Bezier {
  const da = SIDES[sa]
  const db = SIDES[sb]
  let d1: number
  let d2: number
  if (sa === sb) {
    const horiz = sa === 'l' || sa === 'r'
    const across = horiz ? Math.abs(Q[1] - P[1]) : Math.abs(Q[0] - P[0])
    d1 = d2 = Math.max(48, across * 0.3)
    const dp = da[0] * P[0] + da[1] * P[1]
    const dq = da[0] * Q[0] + da[1] * Q[1]
    if (dp < dq) d1 += dq - dp
    else d2 += dp - dq
  } else {
    const reach = (s: Side) => Math.max(30, ((s === 'l' || s === 'r' ? Math.abs(Q[0] - P[0]) : Math.abs(Q[1] - P[1])) / 2))
    d1 = reach(sa)
    d2 = reach(sb)
  }
  return [P, [P[0] + da[0] * d1, P[1] + da[1] * d1], [Q[0] + db[0] * d2, Q[1] + db[1] * d2], Q]
}

/** Route every wire: the pair of sides that keeps it clear of other nodes, right-to-left when
 * nothing is in the way, over or under when something is. */
export function routeLinks(g: Level1Graph): void {
  const rects = g._nodes.filter((n) => !isHidden(n)).map((n) => ({ n, r: rectOf(n) }))
  for (const l of g.links1) {
    const ra = rectOf(l.A)
    const rb = rectOf(l.B)
    const ca = [ra[0] + ra[2] / 2, ra[1] + ra[3] / 2]
    const cb = [rb[0] + rb[2] / 2, rb[1] + rb[3] / 2]
    let best: { sc: number; B: Bezier; sa: Side; sb: Side } | null = null
    for (const sa of 'rlbt' as unknown as Side[])
      for (const sb of 'rlbt' as unknown as Side[]) {
        const da = SIDES[sa]
        const db = SIDES[sb]
        if (sa !== sb && (da[0] * (cb[0] - ca[0]) + da[1] * (cb[1] - ca[1]) <= 0 || db[0] * (ca[0] - cb[0]) + db[1] * (ca[1] - cb[1]) <= 0)) continue
        const P = sidePoint(ra, sa)
        const Q = sidePoint(rb, sb)
        if (sa !== sb && (da[0] * (Q[0] - P[0]) + da[1] * (Q[1] - P[1]) < 0 || db[0] * (P[0] - Q[0]) + db[1] * (P[1] - Q[1]) < 0)) continue
        const B = wireCurve(P, sa, Q, sb)
        let hits = 0
        let len = 0
        let pv = P
        for (let t = 0.03; t < 0.98; t += 0.03) {
          const q = bezierAt(B, t)
          len += Math.hypot(q[0] - pv[0], q[1] - pv[1])
          pv = q
          for (const { n, r } of rects) {
            if (n === l.A || n === l.B) continue
            if (q[0] > r[0] - 14 && q[0] < r[0] + r[2] + 14 && q[1] > r[1] - 14 && q[1] < r[1] + r[3] + 14) hits++
          }
        }
        const pen = (sa === 'r' && sb === 'l') || (sa === 'l' && sb === 'r') ? 0 : sa === sb ? 160 : 60
        const sc = hits * 1e4 + len + pen
        if (!best || sc < best.sc) best = { sc, B, sa, sb }
      }
    l.route = best ? best.B : null
    l.sa = best?.sa ?? 'r'
    l.sb = best?.sb ?? 'l'
  }
}

/** The wire under graph point (x, y), within `px` screen px (6 by default), or whose count label is there. */
export function linkAt(g: Level1Graph, x: number, y: number, scale: number, px = 6): Link1 | null {
  const tol = px / scale
  let best: Link1 | null = null
  let bd = Infinity
  for (const l of g.links1) {
    if (!l.route) continue
    const m = bezierAt(l.route, 0.5)
    if (Math.abs(x - m[0]) < 14 && Math.abs(y - m[1]) < 10) return l
    for (let t = 0; t <= 1; t += 0.02) {
      const q = bezierAt(l.route, t)
      const d = Math.hypot(q[0] - x, q[1] - y)
      if (d < tol && d < bd) {
        bd = d
        best = l
      }
    }
  }
  return best
}

/** Everything drawn, in graph space. */
export function contentBox(g: Level1Graph): [number, number, number, number] {
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  const add = (r: readonly number[]) => {
    x0 = Math.min(x0, r[0])
    y0 = Math.min(y0, r[1])
    x1 = Math.max(x1, r[0] + r[2])
    y1 = Math.max(y1, r[1] + r[3])
  }
  for (const n of g._nodes) if (!isHidden(n)) add(rectOf(n))
  for (const gr of g.groups1) add([gr.pos[0], gr.pos[1], gr.size[0], gr.size[1]])
  return x0 > x1 ? [0, 0, 100, 100] : [x0, y0, x1 - x0, y1 - y0]
}

/** A node's rectangle with its title, in graph space. */
export const nodeRect = rectOf
