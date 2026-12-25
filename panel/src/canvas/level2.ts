// Level 2: inside one state, the wiring of its events. One group per event, stacked top to bottom
// in the order the engine checks them (global events first, then the state's own); inside a
// group, left to right: Frame, the conditions, Decide, the actions, Expect. The level stands on
// one step's decision record (`rules`): each group's title names the event's verdict there.
import type { Check, UiCondition, UiEvent, UiExpect, UiNode, UiRule, UiState } from '../api/contract'
import { frameStateAt } from '../domain/frameRanges'
import { formatDuration } from '../domain/timelineBands'
import { verdictOf, verdictWords, type Verdict } from '../domain/verdict'
import { env } from './env'
import { autoFold, foldPhase, membersGone } from './groupFold'
import { bezierAt, wireCurve, type Bezier } from './level1'
import { FONT, LGraph, LiteGraph } from './lg'
import { GROUP_PAD, groupTitleH } from './nodes/FoldGroup'
import { AnySection, EventGroup, NODE_W, PNode, type Cat, type List, type Region } from './nodes/level2Nodes'

export { AnySection, EventGroup, PNode }

const TH = () => LiteGraph.NODE_TITLE_HEIGHT
/** the values-read-every-step group's name in keys (no event id starts with @) */
const PERCEIVE = '@perceive'
const COL_GAP = 40
const ROW_GAP = 14
const GROUP_GAP = 30
/** the any-time section's padding round its groups, and the gap between them */
const SECTION_PAD = 10
const SECTION_GAP = 12

export interface Link2 {
  a: PNode
  b: PNode
  /** the input slot of b it enters (a leaves from its one output) */
  bi: number
}

/** a node's or a group's move away from its automatic place (graph units) */
export type Off = [number, number]

export class Level2Graph extends LGraph {
  sid = ''
  /** where the author dragged things: offsets from the automatic layout by offKey (panel layout,
   * kept per state; never the script) */
  off = new Map<string, Off>()
  /** what it was built from (level2Key) */
  key = ''
  groups2: EventGroup[] = []
  /** the "Any time" section holding the global events' groups (null: there are none) */
  section: AnySection | null = null
  links2: Link2[] = []
  viewport: [number, number] = [640, 360]
  /** while a draft is reviewed: the height kept free under a node, or at the bottom of a group, for
   * its changes drawn in place (by offKey; graph units) */
  room = new Map<string, number>()
  /** the group the author picked from ☰ (its key): the focus until another is picked; null: the
   * group that decided at the step */
  focus: string | null = null
}

/** a before → after line drawn in place, and the space above and under the lines (graph units) */
export const BA = { line: 20, pad: 5 }
/** the room `lines` before → after lines take */
export const roomFor = (lines: number): number => (lines > 0 ? lines * BA.line + 2 * BA.pad : 0)
/** where an item's before → after lines start (top left, graph units): under a node; in a group,
 * in the room at its bottom, under its nodes */
export function baAt(g: Level2Graph, x: PNode | EventGroup): [number, number] {
  if (x instanceof PNode) return [x.pos[0], x.pos[1] + x.size[1] + BA.pad]
  const room = g.room.get(offKey(x)) ?? 0
  return [x.pos[0] + GROUP_PAD, x.pos[1] + x.size[1] - GROUP_PAD - room + BA.pad]
}

export const nodesOf = (g: LGraph) => g._nodes.filter((n): n is PNode => n instanceof PNode)

let mctx: CanvasRenderingContext2D | null | undefined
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

/** `core.match` reads as `match`; a template is named after it */
function nodeTitle(n: UiNode): string {
  const short = n.node.replace(/^[\w-]+\./, '')
  return n.template ? `${short} · ${n.template}` : short
}

function regionOf(p: Record<string, unknown>): Region | null {
  const r = p.region as Record<string, unknown> | undefined
  if (!r || typeof r !== 'object') return null
  const v = [r.x, r.y, r.w, r.h]
  return v.every((x) => typeof x === 'number') ? (v as Region) : null
}

/** The names of the results `params` reads (`result.<name>`, anywhere in its values), each once. */
export function resultsRead(params: Record<string, unknown>): string[] {
  const names: string[] = []
  const visit = (v: unknown): void => {
    if (typeof v === 'string') {
      const m = /^result\.(\w+)/.exec(v)
      if (m && !names.includes(m[1])) names.push(m[1])
    } else if (v && typeof v === 'object') for (const x of Object.values(v)) visit(x)
  }
  visit(params)
  return names
}

/** a condition that looks at the frame (it has a region or a template) is a detector */
const isDetector = (c: UiNode) => !!c.template || !!regionOf(c.params)

/** Build level 2 of `state`. `globals` are checked before the state's own events, in every
 * state. `unknown` (the unknown-screen events) act only where no state is recognised, so they
 * have no place inside a state and are not drawn here. `rules` is the decision record of the
 * step the level stands on (null: the state was not reached); `frame` that step's frame. */
export function build(state: UiState, globals: UiEvent[], unknown: UiEvent[], rules: UiRule[] | null, frame: string | null, viewport: [number, number] = [640, 360]): Level2Graph {
  void unknown
  const g = new Level2Graph()
  g.sid = state.id
  g.viewport = viewport
  const evs = [...globals.map((e) => [e, true] as const), ...state.events.map((e) => [e, false] as const)]
  // the values the state reads every step (perceive): a condition reading one shows it as an input
  // named after it (the demo's result slots); they are not drawn here, so no wire comes to it
  const everyStep = new Set(state.perceive.map((p) => p.as).filter((a): a is string => !!a))
  // first, the values the state reads every step: the Frame, then each reader in a column by how
  // many reads it waits on (a reader of another's value takes it as an input, wired)
  if (state.perceive.length) {
    const gr = new EventGroup('', `l2:${state.id}:${PERCEIVE}`)
    gr.perceive = true
    gr.cols = []
    const mk = (cat: Cat, title: string, list: List, index: number, spec: UiNode | null) => {
      const n = new PNode(title)
      n.cat = cat
      n.ev = ''
      n.list = list
      n.index = index
      n.spec = spec
      n.fg = gr
      n.viewport = viewport
      n.w0 = Math.min(280, Math.max(NODE_W - 20, Math.ceil(textW(title)) + 40))
      g.add(n)
      gr.members.push(n)
      return n
    }
    const frameName = env.t('l2.frame')
    const F = mk('frame', frameName, 'frame', 0, null)
    F.outs = [{ name: frameName, type: 'image' }]
    gr.cols[0] = [F]
    const byAs = new Map<string, { n: PNode; depth: number }>()
    state.perceive.forEach((p, i) => {
      const n = mk(isDetector(p) ? 'det' : 'cond', nodeTitle(p), 'perceive', i, p)
      n.ins = [{ name: frameName, type: 'image' }]
      n.outs = [{ name: p.as ?? '', type: 'result' }]
      let depth = 1
      for (const r of resultsRead(p.params)) {
        const src = byAs.get(r)
        if (!src) continue
        n.ins.push({ name: r, type: 'result' })
        g.links2.push({ a: src.n, b: n, bi: n.ins.length - 1 })
        depth = Math.max(depth, src.depth + 1)
      }
      // a deeper reader's frame is the same frame: an input, not a wire across a column
      if (depth === 1) g.links2.push({ a: F, b: n, bi: 0 })
      if (p.as) byAs.set(p.as, { n, depth })
      ;(gr.cols![depth] ??= []).push(n)
    })
    gr.cols = gr.cols.filter(Boolean)
    for (const n of gr.members as PNode[]) n.size = n.sizeAt(0)
    g.add(gr)
    g.groups2.push(gr)
  }
  // the global events sit in one section above the state's own (drawn under its groups)
  if (globals.length) {
    g.section = new AnySection('', `l2:${state.id}:@any`)
    g.add(g.section)
  }
  evs.forEach(([e, any], i) => {
    const gr = new EventGroup('', `l2:${state.id}:${e.id}`)
    gr.eid = e.id
    gr.prio = i + 1
    gr.anyTime = any
    gr.def = e
    if (any && g.section) {
      gr.outer = g.section
      g.section.groups.push(gr)
    }
    const mk = (cat: Cat, title: string, list: List, index: number, spec: UiNode | UiExpect | null) => {
      const n = new PNode(title)
      n.cat = cat
      n.ev = e.id
      n.list = list
      n.index = index
      n.spec = spec
      n.fg = gr
      n.viewport = viewport
      n.w0 = Math.min(280, Math.max(cat === 'decide' || cat === 'expect' ? 140 : NODE_W - 20, Math.ceil(textW(title)) + 40))
      n.size = n.sizeAt(0)
      g.add(n)
      gr.members.push(n)
      return n
    }
    const dets = e.conditions.map(isDetector)
    const F = dets.some(Boolean) ? mk('frame', env.t('l2.frame'), 'frame', 0, null) : null
    const conds = e.conditions.map((c, ci) => mk(dets[ci] ? 'det' : 'cond', nodeTitle(c), 'conditions', ci, c))
    const D = mk('decide', env.t('l2.decide'), 'decide', 0, null)
    const acts = e.actions.map((a, ai) => mk('act', `${ai + 1} · ${nodeTitle(a)}`, 'actions', ai, a))
    const X = e.expect ? mk('expect', env.t('l2.expect'), 'expect', 0, e.expect) : null
    // typed slots, as the demo's connections: the frame (image), each condition's bool (named by
    // its `as`), Decide's one bool per condition, then the act passed along the actions to Expect
    const frameName = env.t('l2.frame')
    if (F) F.outs = [{ name: frameName, type: 'image' }]
    conds.forEach((n, ci) => {
      const reads = resultsRead(e.conditions[ci].params).filter((r) => everyStep.has(r))
      n.ins = [...(dets[ci] ? [{ name: frameName, type: 'image' as const }] : []), ...reads.map((r) => ({ name: r, type: 'result' as const }))]
      n.outs = [{ name: e.conditions[ci].as ?? '', type: 'bool' }]
    })
    D.ins = conds.map((_, ci) => ({ name: String(ci + 1), type: 'bool' }))
    D.outs = [{ name: '', type: 'act' }]
    for (const n of acts) {
      n.ins = [{ name: '', type: 'act' }]
      n.outs = [{ name: '', type: 'act' }]
    }
    if (X) X.ins = [{ name: '', type: 'act' }]
    for (const n of [F, ...conds, D, ...acts, X]) if (n) n.size = n.sizeAt(0)
    conds.forEach((n, ci) => {
      if (F && dets[ci]) g.links2.push({ a: F, b: n, bi: 0 })
      g.links2.push({ a: n, b: D, bi: ci })
    })
    for (const n of acts) g.links2.push({ a: D, b: n, bi: 0 })
    if (X) g.links2.push({ a: acts.at(-1) ?? D, b: X, bi: 0 })
    g.add(gr)
    g.groups2.push(gr)
  })
  update(g, rules, frame)
  return g
}

export interface UpdateOptions {
  /** the step is in this state but its record is not here (being fetched, or the fetch failed):
   * say so rather than "not reached" */
  pending?: boolean
  /** the frame is a recorded one (an earlier run), not this run's */
  recorded?: boolean
  /** the seq of the step the level stands on */
  seq?: number | null
  /** events that can leave the screen with nowhere declared to go (noDest): their title says so */
  noDest?: ReadonlySet<string>
  /** false: the frame is not that step's own (an earlier step's or a recorded run's). It is dimmed,
   * named by its own step, and the step's boxes and crops are not drawn on it. Default true. */
  own?: boolean
  /** the seq of the step the frame is from, when it is not the step's own */
  frameSeq?: number | null
  /** the seq of the last step before this one where a node was evaluated, for its one line */
  lastSeen?: (event: string, list: List, index: number) => number | null
  /** the author is looking around: the step's words and checks change, no preview opens or folds */
  still?: boolean
}

const short = (n: string) => n.replace(/^[\w-]+\./, '')
function params(p: Record<string, unknown>): string {
  return Object.entries(p)
    .filter(([k]) => k !== 'region')
    .map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
    .join(' ')
}

function condLine(c: UiCondition | undefined, rule: UiRule | undefined, v: Verdict | null, i: number): string {
  const t = env.t
  if (!rule) return t(v ? `verdict.${v.kind}` : env.online() ? 'l2.pending' : 'canvas.offlineShort')
  if (!c) return t('check.not_reached')
  const what =
    c.score !== null && c.bar !== null
      ? `${c.score.toFixed(3)} / ${c.bar} · ${t(`check.${c.check}`)}`
      : `${t(`check.${c.check}`)}${c.value !== null && !/^(True|False|None)$/.test(c.value) ? ` · ${c.value}` : ''}`
  if (v?.kind === 'blocked' && v.at === i) {
    const [k, a] = verdictWords(v)
    return `${t(k, a)} · ${what}`
  }
  return what
}

/** Stand the level on a step: each group's verdict, each node's line, check and preview. */
export function update(g: Level2Graph, rules: UiRule[] | null, frame: string | null, o: UpdateOptions = {}): void {
  const t = env.t
  const byId = new Map((rules ?? []).map((r) => [r.event_id, r]))
  for (const gr of g.groups2) {
    if (gr.perceive) {
      updateReads(gr, rules, frame, o)
      continue
    }
    const rule = byId.get(gr.eid)
    const v: Verdict | null = rules ? verdictOf(rule, gr.def ?? ({ enabled: true } as UiEvent)) : o.pending ? null : { kind: 'not_reached' }
    gr.verdict = v
    gr.firedNow = v?.kind === 'fired'
    gr.lit = gr.firedNow
    const [k, a] = o.pending && !rules ? [env.online() ? 'l2.pending' : 'canvas.offlineShort', {}] : verdictWords(v)
    gr.head = `${gr.prio} · ${gr.eid}${gr.anyTime ? ` · ${t('canvas.laneGlobal')}` : ''}`
    gr.status = t(k as string, a as Record<string, unknown>) + (o.noDest?.has(gr.eid) ? ` · ${t('canvas.noDest')}` : '')
    gr.tone = v ? v.kind : 'pending'
    gr.title = `${gr.head} · ${gr.status}`
    const fired = gr.firedNow
    const own = o.own !== false && !o.recorded
    const regions = own ? (rule?.conditions ?? []).filter((c) => c.region).map((c) => ({ region: c.region as Region, check: c.check })) : []
    const seen = (n: PNode) => {
      const s = !n.evaluated && o.lastSeen ? o.lastSeen(gr.eid, n.list, n.index) : null
      return s !== null && s !== undefined ? ` · #${s}` : ''
    }
    for (const m of gr.members) {
      const n = m as PNode
      // the record is on its way: keep each preview as it was (its size, crop, boxes and aim) until
      // it says otherwise, or every step of a live run would fold the previews and unfold them, or
      // widen a crop to the whole frame and zoom back in, a moment later
      const held = o.pending ? { evaluated: n.evaluated, crop: n.crop, aim: n.aim, boxes: n.boxes } : null
      n.lit = fired
      // a crop of the step's evidence only on the step's own frame
      n.frame = own || n.cat === 'frame' ? frame : null
      n.dim = !own
      n.recorded = !!o.recorded && n.cat === 'frame'
      n.boxes = []
      n.crop = null
      n.aim = null
      n.score = null
      n.bar = null
      n.evaluated = false
      if (n.cat === 'frame') {
        // the frame counts as looked at only for an event the engine got to
        const looked = !!frame && !!rule && v?.kind !== 'not_reached'
        n.check = looked ? 'true' : 'none'
        n.boxes = regions
        n.line = !frame
          ? t('canvas.noFrame')
          : o.recorded
            ? t('l2.recordedFrame')
            : !own
              ? t('l2.earlierFrame', { n: o.frameSeq ?? '' })
              : o.seq !== null && o.seq !== undefined
                ? `#${o.seq}`
                : t('l2.frame')
        n.evaluated = looked
      } else if (n.cat === 'det' || n.cat === 'cond') {
        const c = rule?.conditions.find((x) => x.index === n.index)
        n.check = c ? c.check : rules ? 'not_reached' : 'none'
        n.score = c?.score ?? null
        n.bar = c?.bar ?? null
        n.crop = own ? (c?.region ?? regionOf((n.spec as UiNode).params)) : null
        n.evaluated = n.cat === 'det' && !!c && c.check !== 'not_reached' && !!frame && own
        n.line = condLine(c, rule, v, n.index)
        n.line += seen(n)
      } else if (n.cat === 'decide') {
        n.check = !rule ? 'none' : fired ? 'true' : v?.kind === 'blocked' ? 'false' : v?.kind === 'error' ? 'error' : 'not_reached'
        const [vk, va] = verdictWords(v)
        n.line = o.pending && !rules ? t(env.online() ? 'l2.pending' : 'canvas.offlineShort') : t(vk, va)
      } else if (n.cat === 'act') {
        const a = n.spec as UiNode
        n.check = fired ? 'true' : 'none'
        n.line = `${short(a.node)} ${params(a.params)}`.trim()
        const at = a.params.at
        const src = typeof at === 'string' && at.startsWith('result.') ? rule?.conditions.find((c) => c.as === at.slice(7) && c.region) : undefined
        if (src?.region && own) {
          const off = (a.params.offset ?? { x: 0, y: 0 }) as { x?: number; y?: number }
          n.crop = src.region
          n.aim = [src.region[0] + src.region[2] / 2 + (off.x ?? 0), src.region[1] + src.region[3] / 2 + (off.y ?? 0)]
        }
        n.evaluated = fired && !!n.aim && !!frame && own
        if (!fired) n.line += seen(n)
      } else {
        const x = n.spec as UiExpect
        n.check = fired ? 'true' : 'none'
        n.line = `→ ${x.state} · ${formatDuration(x.timeout_ms)}`
      }
      if (held) Object.assign(n, held)
    }
  }
  const sec = g.section
  if (sec) {
    // the section names the global event that fired at the step, else says none did
    const fired = sec.groups.find((x) => x.firedNow)
    sec.head = t('canvas.groupAny')
    sec.status = fired ? t('l2.anyFired', { e: fired.eid }) : t('l2.anyNone')
    sec.tone = fired ? 'fired' : 'not_reached'
    sec.title = `${sec.head} · ${sec.status}`
    sec.members = sec.groups.flatMap((x) => x.members)
  }
  relayout(g)
  if (!o.still) for (const n of nodesOf(g)) n.auto = n.evaluated
}

/** The values read every step at this step: no verdict, its name for a title; the Frame as the
 * step's frame; each reader's output is not in the record (or the state was not reached). */
function updateReads(gr: EventGroup, rules: UiRule[] | null, frame: string | null, o: UpdateOptions): void {
  const t = env.t
  const never = !rules && !o.pending
  gr.verdict = null
  gr.firedNow = false
  gr.lit = false
  gr.head = t('canvas.perceive')
  gr.status = ''
  gr.tone = 'not_reached'
  gr.title = gr.head
  const own = o.own !== false && !o.recorded
  for (const m of gr.members) {
    const n = m as PNode
    n.lit = false
    n.dim = !own
    n.recorded = !!o.recorded && n.cat === 'frame'
    n.boxes = []
    n.crop = null
    n.aim = null
    n.score = null
    n.bar = null
    if (n.cat === 'frame') {
      n.frame = frame
      const looked = !!frame && !never
      n.check = looked ? 'true' : 'none'
      n.evaluated = looked
      n.line = !frame
        ? t('canvas.noFrame')
        : o.recorded
          ? t('l2.recordedFrame')
          : !own
            ? t('l2.earlierFrame', { n: o.frameSeq ?? '' })
            : o.seq !== null && o.seq !== undefined
              ? `#${o.seq}`
              : t('l2.frame')
    } else {
      n.frame = null
      n.check = 'none'
      n.evaluated = false
      n.line = t(never ? 'verdict.not_reached' : 'canvas.notLogged')
    }
  }
}

/** What level 2 is built from: the events it draws and everything each shows (conditions,
 * actions, expect, their params and templates) and the values the state reads every step. When it
 * changes (a reload, or a version went live) the level is built again. */
export function level2Key(state: UiState, globals: UiEvent[]): string {
  return JSON.stringify([state.id, state.identify, state.perceive, globals, state.events])
}

type FrameStep = { seq: number; state: string | null; frame: string | null }
/** The frame level 2 shows for step `k` of state `sid`: the step's own when kept, else the latest
 * kept earlier frame of the state, else its recorded frame (an earlier run). `own` says whether
 * the step's evidence (boxes, crops) belongs on it. */
export function frameFor(
  steps: readonly FrameStep[],
  ranges: readonly [number, number, boolean | null][],
  sid: string,
  k: number,
  recorded: { frame: string; seq: number } | null,
): { frame: string | null; seq: number | null; own: boolean; recorded: boolean } {
  for (let j = k; j >= 0; j--)
    if (steps[j].state === sid && steps[j].frame && frameStateAt(ranges, j) === 'kept') return { frame: steps[j].frame, seq: steps[j].seq, own: j === k, recorded: false }
  if (recorded) return { frame: recorded.frame, seq: recorded.seq, own: false, recorded: true }
  return { frame: null, seq: null, own: false, recorded: false }
}

/** The key a node's or a group's offset is kept under: `n:<event>:<list>:<index>`, `g:<event>`,
 * and the Any time section's `g:@any`. */
export const offKey = (x: PNode | EventGroup | AnySection): string =>
  x instanceof PNode ? `n:${x.ev}:${x.list}:${x.index}` : x instanceof EventGroup ? `g:${x.perceive ? PERCEIVE : x.eid}` : SECTION_KEY
/** the Any time section's offset key (no event id is '@any') */
const SECTION_KEY = 'g:@any'

/** Lay level 2 out from the nodes' current sizes, the groups' fold and the author's offsets: each
 * group stands in its slot under the one before (moved by its own offset), its nodes at their
 * automatic places plus theirs; a frame always holds its own nodes, growing to where they were
 * dragged, and pushes the groups below down. */
export function relayout(g: Level2Graph): void {
  let y = 0
  const at = (k: string): Off => g.off.get(k) ?? [0, 0]
  const room = (k: string): number => g.room.get(k) ?? 0
  const sec = g.section
  for (const gr of g.groups2) {
    // the any-time section where its first group would stand: its title bar, its groups inside
    // it, then its frame round them; its slot moved by its own offset, its groups with it
    if (gr.outer) {
      if (!sec || gr !== sec.groups[0]) continue
      sec.minW = Math.ceil(26 * env.k + textW(sec.title) * 1.08 * env.k + 12)
      const so = at(offKey(sec))
      const top: Off = [so[0], y + so[1]]
      let iy = top[1] + groupTitleH() + SECTION_PAD
      for (const x of sec.groups) iy = place(x, top[0] + SECTION_PAD, iy, at, room) + SECTION_GAP
      fitSection(sec, top, iy - SECTION_GAP + SECTION_PAD)
      y = sec.pos[1] + sec.size[1] + GROUP_GAP
      continue
    }
    y = place(gr, 0, y, at, room) + GROUP_GAP
  }
  // the section's band runs as wide as the groups under it (its own groups may be folded narrow)
  if (sec) for (const gr of g.groups2) if (!gr.outer) sec.size = [Math.max(sec.size[0], gr.pos[0] + gr.size[0] - sec.pos[0]), sec.size[1]]
}

/** Lay one group out with its slot's top-left at (`left`, `y`), moved by its offset; returns where
 * its frame ends. */
function place(gr: EventGroup, left: number, y: number, at: (k: string) => Off, room: (k: string) => number): number {
  gr.minW = Math.ceil(26 * env.k + textW(gr.title) * 1.08 * env.k + 12)
  const go = at(offKey(gr))
  const cols: PNode[][] = gr.cols ? gr.cols.map((c) => [...c]) : []
  const order: List[] = ['frame', 'conditions', 'decide', 'actions', 'expect']
  if (!gr.cols)
    for (const l of order) {
      const c = gr.members.filter((n) => (n as PNode).list === l) as PNode[]
      if (c.length) cols.push(c)
    }
  const slotTop = y + go[1]
  const top = slotTop + groupTitleH() + 6
  let x = left + go[0] + GROUP_PAD
  for (const col of cols) {
    let cy = top
    let w = 0
    for (const n of col) {
      const no = at(offKey(n))
      n.applyFold()
      n.pos = [x + no[0], cy + TH() + no[1]]
      cy += n.size[1] + room(offKey(n)) + TH() + ROW_GAP
      w = Math.max(w, n.size[0])
    }
    x += w + COL_GAP
  }
  fitFrame(gr, left + go[0], slotTop, room)
  return gr.pos[1] + gr.size[1]
}

/** The section's frame: from its slot (`at`, the origin moved by its offset) down to `bottom` and
 * round its groups wherever they were dragged; folding shrinks it to its title bar, as a group's. */
function fitSection(sec: AnySection, at: Off, bottom: number): void {
  let x0 = at[0]
  let x1 = at[0]
  let y1 = bottom
  for (const gr of sec.groups) {
    x0 = Math.min(x0, gr.pos[0] - SECTION_PAD)
    x1 = Math.max(x1, gr.pos[0] + gr.size[0] + SECTION_PAD)
    y1 = Math.max(y1, gr.pos[1] + gr.size[1] + SECTION_PAD)
  }
  const th = groupTitleH()
  const full = y1 - at[1]
  sec.pos = [x0, at[1]]
  sec.size = [Math.max(x1 - x0, sec.minW), full + (th - full) * foldPhase(sec).shrink]
}

/** whether a group can be seen: not inside a folded section (its own fold leaves its title) */
export const shown = (gr: EventGroup): boolean => !gr.outer || !membersGone(gr.outer)

/** The section's fold at this step: open on a step where one of its events fired, folded when none
 * did; the author's own choice wins until the next step where one fires. */
export function sectionRule(sec: AnySection, user: boolean | null, stepChanged: boolean): { fold: boolean; user: boolean | null } {
  return autoFold({ user, firedNow: sec.groups.some((x) => x.firedNow), stepChanged })
}

/** A group's frame: from its slot (left, top) to its members plus padding, grown left or down to
 * wherever they were dragged; folding shrinks it to the title (foldPhase). */
function fitFrame(gr: EventGroup, left: number, top: number, room: (k: string) => number): void {
  let x0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const n of gr.members) {
    x0 = Math.min(x0, n.pos[0])
    x1 = Math.max(x1, n.pos[0] + n.size[0])
    y1 = Math.max(y1, n.pos[1] + n.size[1] + (n instanceof PNode ? room(offKey(n)) : 0))
  }
  if (x0 > x1) return
  const th = groupTitleH()
  const l = Math.min(left, x0 - GROUP_PAD)
  const full = y1 + room(offKey(gr)) + GROUP_PAD - top
  gr.pos = [l, top]
  gr.size = [Math.max(x1 + GROUP_PAD - l, gr.minW), full + (th - full) * foldPhase(gr).shrink]
}

/** The fold of a group at this step: a global event's group opens when it fired and folds when it
 * did not (the author's own choice wins until it fires again); a state's event follows the author. */
export function foldRule(gr: EventGroup, user: boolean | null, stepChanged: boolean): { fold: boolean; user: boolean | null } {
  if (!gr.anyTime) return { fold: user ?? false, user }
  return autoFold({ user, firedNow: gr.firedNow, stepChanged })
}
export const wantFold = (gr: EventGroup, user: boolean | null, stepChanged: boolean) => foldRule(gr, user, stepChanged).fold

/** The group picked from ☰, if it is still there: what fit frames (none picked, fit shows all of level 2). */
export function pickedGroup(g: Level2Graph): EventGroup | null {
  return (g.focus ? g.groups2.find((gr) => gr.key === g.focus) : undefined) ?? null
}

/** The group level 2 is about (where entering it looks): the one the author picked from ☰, else the one that decided at this
 * step (the one that fired, else the first blocked), else the first. */
export function focusGroup(g: Level2Graph): EventGroup | null {
  const picked = pickedGroup(g)
  if (picked) return picked
  // never one the section is folding away (its fold, not how far it has got); the values read every
  // step only when there is no event group at all (the demo's)
  const evs = jumpGroups(g)
  const gs = evs.filter((gr) => !gr.outer || !gr.outer.fold)
  return gs.find((gr) => gr.verdict?.kind === 'fired') ?? gs.find((gr) => gr.verdict?.kind === 'blocked') ?? gs[0] ?? (evs.length ? null : (g.groups2[0] ?? null))
}

/** The groups ☰ lists to jump to: every event's, not the values read every step (the demo's). */
export const jumpGroups = (g: Level2Graph): EventGroup[] => g.groups2.filter((gr) => !gr.perceive)

const lerp = (a: number, b: number, t: number) => a + (b - a) * t

/** Where a wire starts and ends (graph space) and how strongly it is drawn. A wire leaves its
 * source's output slot and enters its target's input slot; the end at a node inside a folding group
 * slides onto the group's title bar, and a wire whose both ends are inside it fades with it. */
export function linkEnds(l: Link2): { p: [number, number]; q: [number, number]; alpha: number } {
  const end = (n: PNode, right: boolean): [number, number] => {
    const pt = n.slotPos(!right, right ? 0 : l.bi)
    const gr = n.fg
    const f = gr ? foldPhase(gr).fade : 0
    if (!gr || f <= 0) return pt
    const bar: [number, number] = [Math.min(gr.pos[0] + gr.size[0], Math.max(gr.pos[0], pt[0])), gr.pos[1] + gr.titleH() / 2]
    return [lerp(pt[0], bar[0], f), lerp(pt[1], bar[1], f)]
  }
  const same = !!l.a.fg && l.a.fg === l.b.fg
  const k = Math.max(l.a.fg ? foldPhase(l.a.fg).fade : 0, l.b.fg ? foldPhase(l.b.fg).fade : 0)
  return { p: end(l.a, true), q: end(l.b, false), alpha: same ? 1 - k : 1 }
}

type Pt = [number, number]
/** A wire's route from slot `p` to slot `q`: level 1's curve, out of the right and into the left,
 * so both levels draw one kind of wire. The ends are `p` and `q` themselves, so the route never
 * moves where a wire meets its slots. */
export function wireRoute(p: Pt, q: Pt): Bezier {
  return wireCurve(p, 'r', q, 'l')
}

/** Whether graph point (x, y) is on a drawn wire, within 6 screen px. */
export function wireNear(g: Level2Graph, x: number, y: number, scale: number): boolean {
  return !!wireAt(g, x, y, scale)
}

/** The drawn wire graph point (x, y) is on, within `px` screen px (6 by default); the first one
 * when wires meet. */
export function wireAt(g: Level2Graph, x: number, y: number, scale: number, px = 6): Link2 | null {
  const tol = px / scale
  for (const l of g.links2) {
    const e = linkEnds(l)
    if (e.alpha <= 0.01) continue
    const r = wireRoute(e.p, e.q)
    let a = r[0] as readonly number[]
    for (let k = 1; k <= 48; k++) {
      const b = bezierAt(r, k / 48)
      // distance to the chord a-b
      const vx = b[0] - a[0]
      const vy = b[1] - a[1]
      const L2 = vx * vx + vy * vy || 1
      const t = Math.max(0, Math.min(1, ((x - a[0]) * vx + (y - a[1]) * vy) / L2))
      if (Math.hypot(x - a[0] - t * vx, y - a[1] - t * vy) <= tol) return l
      a = b
    }
  }
  return null
}

/** Everything drawn, in graph space. */
export function contentBox(g: Level2Graph): [number, number, number, number] {
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const gr of [...(g.section ? [g.section] : []), ...g.groups2.filter(shown)]) {
    x0 = Math.min(x0, gr.pos[0])
    y0 = Math.min(y0, gr.pos[1])
    x1 = Math.max(x1, gr.pos[0] + gr.size[0])
    y1 = Math.max(y1, gr.pos[1] + gr.size[1])
  }
  return x0 > x1 ? [0, 0, 100, 100] : [x0, y0, x1 - x0, y1 - y0]
}

/** The tab order: each group, then its nodes. */
export function tabOrder(g: Level2Graph): (EventGroup | PNode)[] {
  const out: (EventGroup | PNode)[] = []
  for (const gr of g.groups2) {
    if (!shown(gr)) continue
    out.push(gr)
    if (!membersGone(gr)) out.push(...(gr.members as PNode[]))
  }
  return out
}

/** The seq of the last step at or before `k` (among those with a record) where `event`'s node
 * `list[index]` was evaluated; scans back at most `limit` steps. */
export function lastEvaluated(
  steps: readonly { seq: number; rules: UiRule[] | null; fired: string[] }[],
  k: number,
  event: string,
  list: List,
  index: number,
  limit = 5000,
): number | null {
  for (let j = k; j >= 0 && j > k - limit; j--) {
    const r = steps[j].rules?.find((x) => x.event_id === event)
    if (!r) continue
    if (list === 'conditions') {
      const c = r.conditions.find((x) => x.index === index)
      if (c && (c.check as Check) !== 'not_reached') return steps[j].seq
    } else if (list === 'actions') {
      if (r.outcome === 'fired') return steps[j].seq
    }
  }
  return null
}

/** a new event's ghost on level 2 (graph units) */
export const GHOST = { w: 300, h: 72, gap: 22, below: 44 }
/** Where `n` ghosts of new events go: under what level 2 draws (`content`), from its left edge,
 * one under another. */
export function ghostBoxes(content: readonly number[], n: number): [number, number, number, number][] {
  const top = content[1] + content[3] + GHOST.below
  return Array.from({ length: n }, (_, i) => [content[0], top + i * (GHOST.h + GHOST.gap), GHOST.w, GHOST.h])
}

/** The previews follow the selection (the demo's watchSel): a selected node opens its preview by
 * hand, every other one folds back to its line (an evaluated one stays open regardless). */
export function previewsFollow(g: Level2Graph, selected: (n: PNode) => boolean): void {
  for (const n of nodesOf(g)) n.manual = selected(n)
}
