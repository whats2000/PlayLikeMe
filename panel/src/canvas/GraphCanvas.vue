<script setup lang="ts">
// The canvas host: one LGraphCanvas showing level 1 (the state graph) or, inside a state, level 2
// (its event wiring). On level 1 litegraph does the pointer work (wheel zoom at the pointer, pan
// on empty space or Space+drag, node drag, Ctrl/Shift+click, Ctrl+drag box select, Ctrl+A, corner
// resize); on level 2 litegraph only zooms and draws: a drag on a node or a group's title moves
// it (useLevel2Pointer), on empty space pans; a click selects and opens a preview. This host maps the selection into the stores, snaps a drag near grid lines while Shift is held, folds
// groups, draws the wires, animates the view and moves between the levels.
import Button from 'primevue/button'
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { UiRule, UiRun, UiScenario, UiStep } from '../api/contract'
import Breadcrumb, { type JumpGroup } from '../components/Breadcrumb.vue'
import CanvasControls from '../components/CanvasControls.vue'
import CanvasMenu from '../components/CanvasMenu.vue'
import { addSurface, moved as marksMoved, type MarkTarget, type Rect as ClientRect, type Seen } from '../domain/markTarget'
import { createStepHold } from '../domain/stepHold'
import { formatDuration } from '../domain/timelineBands'
import { clampScale, easeOut, fitView, GRID, lerpView, snapNear, titleScale, toGraph, wheelZoomLog, zoomAbout, type Box, type View } from '../domain/viewport'
import { MAX_SCALE, MIN_SCALE } from '../domain/viewport'
import { levelKey, useCanvas, type Level } from '../stores/canvas'
import { useCode } from '../stores/code'
import CanvasEmpty from './CanvasEmpty.vue'
import { useConnection } from '../stores/connection'
import { useInspector } from '../stores/inspector'
import { useLayout } from '../stores/layout'
import { useRun } from '../stores/run'
import { refKey, useSelection, type Ref as SelRef } from '../stores/selection'
import { env, imageCache, readPalette } from './env'
import { codeHit, codeSpan, type Coded } from './nodes/codeMark'
import { autoFold, createGroupFold, FOLD_MS, foldPhase } from './groupFold'
import { createNodeFold, NODE_FOLD_MS } from './nodeFold'
import { askStateFrames, createFramesLoader } from './stateFrames'
import * as L1 from './level1'
import { arrowAt, startAt, wireBody, type ArrowHead } from './wireEnds'
import * as L2 from './level2'
import { level1GroupRef, markItemAt, markLabel, wireAt1, wireAt2, wireTarget1, wireTarget2 } from './markHit'
import { CanvasPointer, LGraph, LGraphCanvas, LGraphNode, LiteGraph, MONO, setupLiteGraph } from './lg'
import { canvasMenu, codeMenu, type MenuEntry, type MenuTarget } from './menu'
import { FoldGroup } from './nodes/FoldGroup'
import { DUR, motionMs, scaled, viewMs } from './motion'
import { noDestEvents } from './noDest'
import { flashesAt } from './flashRule'
import { castShadow, countFont, nodeEdge, rr } from './nodes/draw'
import { LaneNode } from './nodes/LaneNode'
import { EventGroup, PNode, SLOT_DOT_R } from './nodes/level2Nodes'
import { StateNode } from './nodes/StateNode'
import type { CanvasHost } from './host'
import { liftedNodes, type MoveSession } from './level2Move'
import { useLevel2Pointer } from './useLevel2Pointer'
import { useLevelTransition } from './useLevelTransition'
import { litegraphKey, useViewOnlyKeys } from './useViewOnlyKeys'
import { keyHtml, keyless, useOneTip, vTooltip } from '../directives/tooltip'
import { beforeAfter, cornerIsSettings, ghostsIn } from '../domain/review'
import { useOpenIncident } from '../composables/useOpenIncident'
import { incidentWords } from '../domain/statusWords'
import { useReview } from '../stores/review'
import { useToasts } from '../stores/toasts'
import { useMarks } from '../stores/marks'
import { useTrust } from '../stores/trust'

const { t, locale } = useI18n()
const run = useRun()
const store = useCanvas()
const sel = useSelection()
const marks = useMarks()
const code = useCode()
const trust = useTrust()
const layout = useLayout()
const ins = useInspector()
const conn = useConnection()
const review = useReview()
const toasts = useToasts()
const openIncident = useOpenIncident()

const root = ref<HTMLDivElement | null>(null)
const cv = ref<HTMLCanvasElement | null>(null)
const miniEl = ref<HTMLCanvasElement | null>(null)
const controls = ref<InstanceType<typeof CanvasControls> | null>(null)
const zoom = ref(1)
const tip = reactive({ text: '', x: 0, y: 0, on: false })
/** what ⋯ › Reset layout does here: level 1's, or level 2's with nothing / something moved */
const resetFor = ref<'l1' | 'none' | 'some'>('l1')
/** the "layout only" note was shown (after the first kept level-2 move of this page's session) */
let layoutNoteShown = false
/** the zoom the readout names while the level changes: the level being reached */
const readout = ref<number | null>(null)
/** level 2: the step it stands on when not the current one, and its groups for ☰ */
const crumb = reactive({ stepRef: null as string | null, groups: [] as JumpGroup[] })
/** level 2 on a step that is not in this state: where the run is, and the next time it comes here */
const off = reactive({ on: false, text: '', jump: -1, label: '' })
const menuEl = ref<InstanceType<typeof CanvasMenu> | null>(null)
const menuEntries = ref<MenuEntry[]>([])
const shotEl = ref<HTMLCanvasElement | null>(null)

let lgc: LGraphCanvas | null = null
let g: L1.Level1Graph | null = null
/** level 2 of the state shown, when one is */
let g2: L2.Level2Graph | null = null
/** the level on screen (the store's `level` is where the author asked to be) */
let at: Level = { kind: 'states' }
const atL2 = () => at.kind === 'state' && !!g2
/** a level change is playing: input waits for it */
let busy = false
let pending: (() => void)[] = []
let wheelQ: { n: number; x: number; y: number } | null = null
/** when the canvas last came back up to level 1 (a Backspace pressed again right away is quiet) */
let leftAt = -1e9
/** the step level 2 stands on */
let l2k = -1
/** level 2 keeps the step before until the new one's record is here; what it stands on, and whether
 * the step changed since it was last drawn */
const l2Hold = createStepHold<UiRule[]>()
let l2Of: { g: L2.Level2Graph | null; run: string | undefined } = { g: null, run: undefined }
let stepMoved = false
/** Level 2 goes along with the run (each step's deciding group comes into view, groups and previews
 * open and fold) until the author moves the view or something on it. Then the words go on changing
 * and the picture stays put, until 繼續跟隨 or the state is entered again. */
const free = ref(false)
function takeView(): void {
  if (atL2() && !busy) free.value = true
}
/** the level 2 the folds were last set for: a new one is laid out even while the view is free */
let foldedFor: L2.Level2Graph | null = null
const still = () => free.value && foldedFor === g2
/** what stays put on screen while level 2 follows: the group that decided last, until another one
 * does. Groups and previews open and fold round it. */
let anchor: FoldGroup | null = null
/** the author just opened, folded or picked something here: until the next step what they pressed
 * stays under the pointer, rather than being pushed away from the anchor */
let byHand = false
/** Lay level 2 out again (`lay`) with the anchor's title where it is on screen, also while the view moves. */
function anchored(lay: () => void): void {
  const gg = g2
  const it = anchor instanceof EventGroup && anchor.outer?.fold ? anchor.outer : anchor
  if (!gg || !it || !atL2() || busy || free.value || byHand || l2p.active()) return lay()
  const [x, y] = it.pos
  lay()
  const dx = it.pos[0] - x
  const dy = it.pos[1] - y
  if (!dx && !dy) return
  const by = (v: View): View => ({ s: v.s, tx: v.tx - dx * v.s, ty: v.ty - dy * v.s })
  if (tween) {
    tween.from = by(tween.from)
    tween.to = by(tween.to)
  }
  // still where the last fit put it: a resize fits again
  if (lastFit?.key === levelKey(at)) lastFit.v = by(lastFit.v)
  setView(by(getView()))
}
// the recorded frames of the scenario shown; a scenario switch starts from none
const frames = createFramesLoader(askStateFrames, () => step())
let structKey = ''
/** the scenario the state graph was built from: a rebuild of the same one may keep level 2 open */
let builtId = ''
let size = { w: 0, h: 0 }
let shown = false
let tween: { from: View; to: View; t0: number; dur: number; done?: () => void } | null = null
let raf = 0
let guides: { x?: number; y?: number }[] = []
let focusNode: LGraphNode | FoldGroup | null = null
let space = false
/** Space is held: litegraph takes the key itself (read_only while it is down) and stops it, so `space` is never set by a real key */
const spaceDown = (): boolean => space || !!lgc?.read_only
let lastIndex = -1
let posSig = ''
let flash: { link: L1.Link1; fromA: boolean; t0: number } | null = null
/** ☰'s jump: the group it brought into view rings for 700 ms (fading), once the view is nearly there */
let gflash: { gr: EventGroup; t0: number } | null = null
const GFLASH_MS = 700
let sliding = false

const TH = () => LiteGraph.NODE_TITLE_HEIGHT
const dirty = () => lgc?.setDirty(true, true)
const scn = () => run.doc?.scenario.id ?? ''
/** what is shown: its box, its groups, and laying it out again */
const curBox = (): Box => (atL2() ? withGhosts(L2.contentBox(g2!)) : g ? L1.contentBox(g) : [0, 0, 100, 100])
/** level 2's box grown to take in the ghosts of new events a review draws under it */
function withGhosts(b: Box): Box {
  const gs = ghosts()
  if (!gs.length) return b
  const last = gs[gs.length - 1].box
  return [b[0], b[1], Math.max(b[2], last[2]), last[1] + last[3] - b[1]]
}
/** the level's groups; on level 2 the any-time section first, then every event group (those the
 * folded section hides too: see L2.shown) */
const curGroups = (): FoldGroup[] => (atL2() ? [...(g2!.section ? [g2!.section] : []), ...g2!.groups2] : (g?.groups1 ?? []))
/** a group drawn and hit: not one a folded section hides */
const groupShown = (x: FoldGroup) => !(x instanceof EventGroup) || L2.shown(x)
function relayoutCur(): void {
  if (atL2()) anchored(() => L2.relayout(g2!))
  else layL1()
  dirty()
}
/** Lay level 1 out again. While nodes are dragged or resized only their wires follow: the layout
 * would put a node the author has not placed before back where it was, under their pointer. The
 * release lays it out (afterUp). */
function layL1(): void {
  if (!g) return
  if (!handled()) L1.relayout(g)
  L1.routeLinks(g)
}
/** Grow the title bars for the zoom (see L1.setTitleK) and lay the level shown out again. */
function applyK(k: number): boolean {
  if (!atL2()) return L1.setTitleK(g, k)
  if (!L1.setTitleK(null, k)) return false
  anchored(() => {
    for (const gr of curGroups()) gr.fitTitle()
    L2.relayout(g2!)
  })
  return true
}

// ---------------------------------------------------------------- view

function getView(): View {
  const ds = lgc!.ds
  return { s: ds.scale, tx: ds.offset[0] * ds.scale, ty: ds.offset[1] * ds.scale }
}
function setView(v: View): void {
  const ds = lgc!.ds
  ds.scale = v.s
  ds.offset = [v.tx / v.s, v.ty / v.s]
  L1.zoomed(v.s)
  zoom.value = v.s
  dirty()
}
function kick(): void {
  if (!raf) raf = requestAnimationFrame(tick)
}
function tick(): void {
  raf = 0
  const now = performance.now()
  if (tween) {
    const tw = tween
    const k = Math.min(1, (now - tw.t0) / tw.dur)
    setView(lerpView(tw.from, tw.to, easeOut(k)))
    if (k >= 1) {
      tween = null
      tw.done?.()
    }
  }
  if (nodeAnim.size) stepNodes(now)
  if (tween || nodeAnim.size || (flash && now - flash.t0 < flashMs()) || (gflash && now - gflash.t0 < GFLASH_MS)) kick()
  dirty()
}
/** stop the view where it is (its promise, if any, still resolves) */
function stopTween(): void {
  const d = tween?.done
  tween = null
  d?.()
}
function tweenTo(to: View, ms = viewMs()): void {
  hideTip()
  stopTween()
  if (ms <= 0) {
    setView(to)
    return
  }
  tween = { from: getView(), to, t0: performance.now(), dur: ms }
  kick()
}
/** the same, resolved when the view is there */
function tweenP(to: View, ms: number): Promise<void> {
  if (ms <= 0) {
    stopTween()
    setView(to)
    return Promise.resolve()
  }
  return new Promise((done) => {
    tweenTo(to, ms)
    tween!.done = done
  })
}
/** where the view is going: the end of a running animation, else where it is */
const target = (): View => (tween ? tween.to : getView())

/** The view that fits `boxOf()`. Titles grow when zoomed out and the layout grows with them, so
 * the box is measured again at the titles' size for that view until the two agree. */
function fitTarget(boxOf: () => readonly number[], margin = 44): View {
  let to = fitView(boxOf() as [number, number, number, number], size.w, size.h, margin)
  for (let i = 0; i < 4 && applyK(titleScale(to.s)); i++)
    to = fitView(boxOf() as [number, number, number, number], size.w, size.h, margin)
  return to
}
function fitBox(boxOf: () => readonly number[], animate: boolean, margin = 44): void {
  if (size.w < 60 || size.h < 60) return
  const to = fitTarget(boxOf, margin)
  if (animate) tweenTo(to)
  else {
    stopTween()
    setView(to)
  }
}
/** the author asked for the fit: the view is theirs from now on */
function fitByHand(): void {
  takeView()
  fitAll(true)
}
function fitAll(animate: boolean): void {
  if (!g && !g2) return
  if (size.w < 60 || size.h < 60) return
  // level 2 frames the group picked from ☰; none picked, all of it
  const focus = atL2() ? L2.pickedGroup(g2!) : null
  const to = focus ? groupTarget(focus) : fitTarget(curBox, 44)
  lastFit = { key: levelKey(at), v: to }
  if (animate) tweenTo(to)
  else {
    stopTween()
    setView(to)
  }
}
/** the view the last fit went to, on its level: while the view is still there it counts as fitted
 * , and the window's resize fits again; once the author moves it, a resize leaves it where it is */
let lastFit: { key: string; v: View; again?: () => View } | null = null
const fittedNow = (): boolean => {
  const f = lastFit
  if (!f || f.key !== levelKey(at)) return false
  return near(target(), f.v)
}
const near = (a: View, b: View) => Math.abs(a.s - b.s) < 1e-3 && Math.abs(a.tx - b.tx) < 1.5 && Math.abs(a.ty - b.ty) < 1.5
let refitTimer: ReturnType<typeof setTimeout> | undefined
/** a resize's refit is waiting for the size to settle (the view is about to move) */
let refitDue = false
let lastLeft: number | null = null
/** the window was resized and what follows from it is not over (the inspector may still be moving to
 * its other side for it): a resize now is the window's. Any other is a pane's: the inspector opening,
 * closing, moving or being sized, the event log. Over when `windowRest` finds all of it at rest,
 * never after a set time: a slow computer needs longer. */
let windowOn = false
/** A pane covered the selected thing and the view was panned to show it: where the view was, and where
 * the pan left it, both by the screen (the canvas' left edge moves with an inspector docked left).
 * The inspector's pan, then the report's on top of it: shutting the report gives its own back,
 * closing the inspector both - if the view is still where the last one left it. */
interface Loan {
  by: 'inspector' | 'report'
  key: string
  back: View
  at: View
}
let loans: Loan[] = []
/** when the canvas was last pressed or let go */
let pressedAt = -Infinity
const pressedNow = (): void => void (pressedAt = performance.now())
/** the pan that gives it back */
let giving: { from: View; to: View; t0: number; dur: number; done?: () => void } | null = null
/** a pane is being sized over a selected thing that was in view: shown again once the size settles */
let coverTimer: ReturnType<typeof setTimeout> | undefined
/** the inspector is opening: once it is out, the view may pan to what it shows (busy until then) */
let revealDue = false
/** the window's size at the last resize */
let lastWin = { w: 0, h: 0 }
const itemRect = (x: LGraphNode | FoldGroup): readonly number[] =>
  x instanceof FoldGroup ? [x.pos[0], x.pos[1], x.size[0], x.size[1]] : L1.nodeRect(x)
/** `.`: just the selection when there is one, else everything */
function fitSelOrAll(): void {
  takeView()
  const ns = selItems()
  if (!ns.length) return fitAll(true)
  fitBox(() => {
    let x0 = Infinity
    let y0 = Infinity
    let x1 = -Infinity
    let y1 = -Infinity
    for (const n of ns) {
      const r = itemRect(n)
      x0 = Math.min(x0, r[0])
      y0 = Math.min(y0, r[1])
      x1 = Math.max(x1, r[0] + r[2])
      y1 = Math.max(y1, r[1] + r[3])
    }
    return [x0, y0, x1 - x0, y1 - y0]
  }, true, 40)
}
/** − / +: x1.25 about the middle, animated; a click during the animation goes on from its end */
function zoomBy(f: number): void {
  takeView()
  const b = target()
  tweenTo(zoomAbout(b, b.s * f, size.w / 2, size.h / 2))
}
function zoom100(): void {
  takeView()
  tweenTo(zoomAbout(target(), 1, size.w / 2, size.h / 2))
}

// ---------------------------------------------------------------- graph

const isHidden = (n: LGraphNode) => (n instanceof StateNode || n instanceof LaneNode || n instanceof PNode) && n.hidden
/** how far a node in a folding group has faded: 0 drawn .. 1 gone (its group's first step) */
const fadeOf = (n: LGraphNode): number => {
  const fg = (n as StateNode | LaneNode | PNode).fg
  return fg ? foldPhase(fg).fade : 0
}
/** a level-1 wire fades with whichever end is fading */
const linkAlpha = (l: { A: LGraphNode; B: LGraphNode }) => 1 - Math.max(fadeOf(l.A), fadeOf(l.B))
const refOf = (n: LGraphNode | FoldGroup): SelRef | null => {
  if (n instanceof StateNode) return { kind: 'state', id: n.sid }
  if (n instanceof LaneNode) return { kind: 'event', state: '', id: n.eid }
  if (n instanceof PNode && g2) return { kind: 'node', state: g2.sid, event: n.ev, list: n.list, index: n.index }
  // the values read every step and the Any time section are no event: the inspector lists their members
  if (n instanceof EventGroup && g2 && n.perceive) return { kind: 'group', state: g2.sid, id: '@perceive' }
  if (n instanceof EventGroup && g2) return { kind: 'event', state: n.anyTime ? '' : g2.sid, id: n.eid }
  if (n instanceof L2.AnySection && g2) return { kind: 'group', state: g2.sid, id: '@any' }
  return null
}
function selectedNodes(): LGraphNode[] {
  if (!lgc) return []
  return [...lgc.selectedItems].filter((x): x is LGraphNode => x instanceof LGraphNode && !isHidden(x))
}
/** the selection: nodes, and on level 2 event groups */
function selItems(): (LGraphNode | FoldGroup)[] {
  if (!lgc) return []
  return [...lgc.selectedItems].filter(
    (x): x is LGraphNode | FoldGroup => (x instanceof LGraphNode && !isHidden(x)) || ((x instanceof EventGroup || x instanceof L2.AnySection) && atL2()),
  )
}

const fold = createGroupFold({
  save: (key, v) => store.setFold(scn(), key, v),
  relayout: () => {
    if (sliding) return
    relayoutCur()
  },
  motionMs: () => scaled(FOLD_MS),
})

/** a node's own collapse: its body folds up into its title (the dot at the left of the title) */
const nodeFold = createNodeFold({
  relayout: () => {
    if (sliding) return
    relayoutCur()
  },
  motionMs: () => scaled(NODE_FOLD_MS),
})
/** where a node's collapse is kept: level 1's `c:<node>`, level 2's `l2:<state>:c:<node>` */
const collapseKey = (n: StateNode | LaneNode | PNode): string => (!(n instanceof PNode) ? `c:${L1.nodeKey(n)}` : `l2:${g2?.sid ?? ''}:c:${L2.offKey(n)}`)
/** The dot at the left of a node's title: collapse it, or expand it; the choice is kept. */
function toggleNode(n: StateNode | LaneNode | PNode): void {
  const folded = !n.folded
  store.setFold(scn(), collapseKey(n), folded ? true : null)
  hideTip()
  byHand = true
  nodeFold.set(n, folded, true)
}

/** noDestEvents, worked out again only when the scenario or the run's steps change */
let noDestMemo: { sc: UiScenario; steps: readonly UiStep[]; n: number; out: Set<string> } | null = null
function noDestOf(sc: UiScenario, steps: readonly UiStep[], landed: Record<string, string[]> | undefined): Set<string> {
  const m = noDestMemo
  if (m && m.sc === sc && m.steps === steps && m.n === steps.length) return m.out
  noDestMemo = { sc, steps, n: steps.length, out: noDestEvents(sc, steps, landed) }
  return noDestMemo.out
}

// ---------------------------------------------------------------- level 2: previews open and close

/** a level-2 node's preview opening or closing (the demo's DUR, 200 ms) */
const PREVIEW_MS = DUR
const nodeAnim = new Map<PNode, { from: number; to: number; t0: number }>()
/** Move each level-2 node towards its preview state (open when evaluated or opened by hand). */
function animateNodes(animate: boolean): void {
  if (!g2) return
  const ms = animate ? scaled(PREVIEW_MS) : 0
  const now = performance.now()
  for (const n of L2.nodesOf(g2)) {
    const to = n.target()
    if (ms <= 0) {
      n.m = to
      nodeAnim.delete(n)
      continue
    }
    const a = nodeAnim.get(n)
    if ((a && a.to === to) || (!a && n.m === to)) continue
    nodeAnim.set(n, { from: n.m, to, t0: now })
  }
  if (ms <= 0) L2.relayout(g2)
  else kick()
  dirty()
}
function stepNodes(now: number): void {
  const ms = scaled(PREVIEW_MS)
  for (const [n, a] of nodeAnim) {
    const k = ms > 0 ? Math.min(1, (now - a.t0) / ms) : 1
    n.m = a.from + (a.to - a.from) * easeOut(k)
    if (k >= 1) nodeAnim.delete(n)
  }
  if (g2) anchored(() => L2.relayout(g2!))
}

function keyOf(s: UiScenario): string {
  return JSON.stringify([s.id, s.states.map((x) => x.id), s.edges, s.global_events.map((e) => e.id), s.on_unknown.map((e) => e.id)])
}

function paint(): void {
  env.pal = readPalette()
  rvColor = getComputedStyle(document.documentElement).getPropertyValue('--review').trim() || rvColor
  // the selection ring is litegraph's outline: the accent, as the design's (its default is white)
  LiteGraph.NODE_BOX_OUTLINE_COLOR = env.pal.sel
  if (!lgc) return
  lgc.clear_background_color = env.pal.bg
  for (const gr of [g, g2]) if (gr) for (const n of gr._nodes) (n as StateNode | LaneNode | PNode).paint?.()
  dirty()
}

function rebuild(d: UiRun): void {
  if (!lgc) return
  // a level change is playing: the state graph is built again once it has ended, from the
  // document as it is then, so the canvas, the store's level and the breadcrumb stay together
  // (and the state being entered stays open when it is still there)
  if (busy) {
    if (!pending.some((f) => f === rebuildLater)) pending.push(rebuildLater)
    return
  }
  // the same scenario's state graph changed (a new version went live) while a state's level 2 is
  // open and that state is still there: level 2 stays open, rebuilt, over the new state graph
  const sid = at.kind === 'state' ? at.id : null
  const keep = !!g && !!g2 && !busy && sid !== null && builtId === d.scenario.id && d.scenario.states.some((x) => x.id === sid)
  // otherwise a new scenario (or a changed one) starts on its state graph
  if (!keep) dropLevel2()
  const id = d.scenario.id
  frames.want(id)
  g = L1.build(d, frames.get(id), { positions: store.positions(d.scenario), fold: (k) => store.foldOf(id, k) }, size.w >= 60 && size.h >= 60 ? (builtId === id && g?.view ? g.view : size) : undefined)
  structKey = keyOf(d.scenario)
  builtId = id
  // folds of groups the scenario no longer has are forgotten
  store.keepFolds(id, g.groups1.map((gr) => gr.key))
  store.keepStates(id, d.scenario.states.map((x) => x.id))
  // and collapses of states and any-time events it no longer has
  store.keepFolds(id, [...L1.statesOf(g), ...L1.lanesOf(g)].map((n) => `c:${L1.nodeKey(n)}`), 'c:')
  // and overlaps of nodes it no longer has
  store.keepFolds(id, [...g.okOver].map((k) => `o:${k}`), 'o:')
  titleGroups1()
  if (keep) {
    rebuild2(d)
    return
  }
  lgc.setGraph(g)
  paint()
  lastIndex = -1
  step()
  shown = false
  if (size.w >= 60 && size.h >= 60) {
    fitAll(false)
    shown = true
  }
}

/** a state-graph change that came in during a level change, done when it has ended */
function rebuildLater(): void {
  const d = run.doc
  if (d && lgc && (!g || keyOf(d.scenario) !== structKey)) rebuild(d)
}

function titleGroups1(): void {
  if (g) for (const gr of g.groups1) gr.title = t(gr.key === 'g:any' ? 'canvas.groupAny' : 'canvas.groupMaybe')
}

/** Another language: the canvas' own words are worded again (group titles, level 2's fixed node
 * titles, every line and verdict); the view, the selection, the folds and the step stay. The names
 * the author wrote are drawn as they are. */
/** whether titles say what runs the scenario's own code, and that it waits to be trusted */
const codeMarks = () => (code.marked ? (trust.waits(run.doc?.scenario.id) ? 'waits' : 'own') : null)
function reword(): void {
  if (!lgc) return
  titleGroups1()
  if (g2) for (const n of L2.nodesOf(g2)) if (n.cat === 'frame' || n.cat === 'decide' || n.cat === 'expect') n.title = t(`l2.${n.cat}`)
  step()
  dirty()
}

/** The group folds for this step: the any-time group follows its rule, others the author. */
function applyFolds(stepChanged: boolean, animate: boolean): void {
  if (!g) return
  const id = scn()
  for (const gr of g.groups1) {
    const user = store.foldOf(id, gr.key)
    let want = user ?? false
    if (gr.key === 'g:any' && run.doc?.run) {
      const r = autoFold({ user, firedNow: L1.anyFiredNow(g), stepChanged })
      if (r.user !== user) store.setFold(id, gr.key, r.user)
      want = r.fold
    }
    if (want !== gr.fold) fold.set(gr, want, animate)
  }
}

/** Show the run at its current step. */
function step(): void {
  if (atL2()) return step2()
  const d = run.doc
  if (!g || !d) return
  const i = run.index
  const prev = lastIndex
  // a load that failed (offline) is asked again on the next step
  frames.want(d.scenario.id)
  L1.update(g, d, i, frames.get(d.scenario.id), run.still !== null)
  foldsDue ||= prev >= 0 && prev !== i
  // (a group that folded would hide the node being dragged: it waits for the release)
  if (!handled()) {
    applyFolds(foldsDue, prev >= 0)
    foldsDue = false
  }
  layL1()
  // a transition that just happened is drawn from its source to its target: on a step onto it, and
  // on a jump (a log row, the timeline, several steps at once) that lands on it or one step past it
  const newest = g.links1.find((l) => l.rank === 0)
  if (newest && flashesAt(d.run?.steps ?? [], prev, i) && motionMs() > 0) {
    flash = { link: newest, fromA: newest.litForward, t0: performance.now() }
    kick()
  }
  lastIndex = i
  dirty()
}

// ---------------------------------------------------------------- level 2 at the current step

/** Stand level 2 on the step: the last step of the run so far that was in this state. */
function step2(): void {
  const d = run.doc
  const gg = g2
  if (!d || !gg) return
  const steps = d.run?.steps ?? []
  const i = Math.min(run.index, steps.length - 1)
  const stepChanged = lastIndex >= 0 && lastIndex !== i
  const sid = gg.sid
  let k = -1
  for (let j = i; j >= 0; j--)
    if (steps[j].state === sid) {
      k = j
      break
    }
  // the step's own frame, else the latest kept earlier one of the state, else its recorded frame;
  // only the step's own carries its boxes and crops
  const sf = frames.get(d.scenario.id)[sid]
  const fr = L2.frameFor(steps, d.run?.frame_ranges ?? [], sid, k, sf ? { frame: sf.frame, seq: sf.seq } : null)
  const frame = fr.frame
  const seq = k >= 0 ? steps[k].seq : null
  const opts: L2.UpdateOptions = {
    recorded: fr.recorded,
    own: fr.own,
    frameSeq: fr.seq,
    seq,
    noDest: noDestOf(d.scenario, steps, d.run?.landed),
    lastSeen: (ev, list, idx) => (k > 0 ? L2.lastEvaluated(steps, k - 1, ev, list, idx) : null),
  }
  lastIndex = i
  stepMoved ||= stepChanged
  const draw = (rules: UiRule[] | null, pending: boolean) => {
    if (g2 !== gg) return
    const moved = stepMoved
    stepMoved = false
    l2k = k
    if (moved) byHand = false
    if (moved && !still()) for (const n of L2.nodesOf(gg)) n.manual = false
    anchored(() => L2.update(gg, rules, frame, { ...opts, pending, still: still() }))
    afterL2(moved, !busy)
  }
  const same = env.online() && l2Of.g === gg && l2Of.run === d.run?.id
  l2Of = { g: gg, run: d.run?.id }
  if (k < 0) {
    l2Hold.drop()
    draw(null, false)
    return
  }
  // an uneventful step's record comes on demand: the step before stays until it is here, or a live
  // run would blink at every step. (A failed fetch keeps the pending wording: the step was in this
  // state, so "not reached" would be false; the next snapshot from the daemon asks again)
  l2Hold.stand({ record: steps[k].rules, ask: () => run.rulesAt(k), same, draw })
}

/** After level 2 stood on a step: folds, previews, the breadcrumb, and (on a new step) the view
 * goes to the group that decided. */
function afterL2(stepChanged: boolean, animate: boolean): void {
  const gg = g2
  const d = run.doc
  if (!gg || !d) return
  const id = scn()
  for (const gr of still() ? [] : [...(gg.section ? [gg.section] : []), ...gg.groups2]) {
    const user = store.foldOf(id, gr.key)
    const r = gr instanceof L2.AnySection ? L2.sectionRule(gr, user, stepChanged) : L2.foldRule(gr, user, stepChanged)
    if (r.user !== user) store.setFold(id, gr.key, r.user)
    if (r.fold !== gr.fold) fold.set(gr, r.fold, animate)
  }
  foldedFor = gg
  animateNodes(animate)
  const steps = d.run?.steps ?? []
  const i = Math.min(run.index, steps.length - 1)
  const focus = L2.focusGroup(gg)
  crumbGroups()
  crumb.stepRef = l2k < 0 ? t('canvas.stepNever') : l2k !== i ? `#${steps[l2k].seq}` : null
  const here = steps[i]
  if (here && here.state !== gg.sid) {
    let nx = -1
    for (let j = i + 1; j < steps.length; j++)
      if (steps[j].state === gg.sid) {
        nx = j
        break
      }
    off.text = t('canvas.offHere', { n: here.seq, s: here.state ?? t(run.still !== null ? 'timeline.still' : 'canvas.unknownScreen') })
    off.jump = nx
    off.label = nx >= 0 ? t('canvas.offJump', { m: steps[nx].seq }) : ''
    off.on = true
  } else off.on = false
  // a new step brings the group that decided into view (none decided, or the author is looking
  // around or holds something: the view stays)
  const decided = focus && (focus.verdict?.kind === 'fired' || focus.verdict?.kind === 'blocked')
  // (one of a level 2 built again since is not on this one)
  if (!anchor || (anchor !== gg.section && !gg.groups2.some((x) => x === anchor))) anchor = focus
  if (stepChanged && animate && decided && size.w >= 60 && !free.value && !l2p.active()) goToGroup(focus)
  syncReset()
  dirty()
}
/** 繼續跟隨: level 2 is laid out for the step it stands on and the view goes to the group that decided. */
function followAgain(): void {
  const gg = g2
  if (!gg || !atL2() || busy) return
  free.value = false
  // the group picked from ☰ was the author's way of looking elsewhere
  gg.focus = null
  for (const n of L2.nodesOf(gg)) {
    n.manual = false
    n.auto = n.evaluated
  }
  afterL2(true, true)
  const gr = L2.focusGroup(gg)
  if (gr) goToGroup(gr)
  // the button goes: the keyboard stays on the canvas
  cv.value?.focus({ preventScroll: true })
}

/** Following: the view goes to the group, which is what stays put from now on. */
function goToGroup(gr: FoldGroup): void {
  anchor = gr
  byHand = false
  tweenTo(groupTarget(gr))
}

const boxOf = (gr: FoldGroup): Box => [gr.pos[0], gr.pos[1], gr.size[0], gr.size[1]]
/** A group's box where it stands now, at the size it has once every group and preview that is
 * opening or folding is done: the view goes there once, not to a size that is about to change. */
function settledBox(gr: FoldGroup): Box {
  const gg = g2
  if (!gg || (!fold.busy() && !nodeAnim.size)) return boxOf(gr)
  const groups = [...(gg.section ? [gg.section] : []), ...gg.groups2]
  const nodes = L2.nodesOf(gg)
  const ks = groups.map((x) => x.k)
  const ms = nodes.map((n) => n.m)
  for (const x of groups) x.k = x.fold ? 1 : 0
  for (const n of nodes) n.m = n.target()
  L2.relayout(gg)
  const [w, h] = gr.size
  groups.forEach((x, i) => (x.k = ks[i]))
  nodes.forEach((n, i) => (n.m = ms[i]))
  L2.relayout(gg)
  return [gr.pos[0], gr.pos[1], w, h]
}
/** The view that shows a group: its whole width when it fits (else from its left edge), at 80 to
 * 100 %, its title below the breadcrumb. */
function groupView(b: Box): View {
  const M = 36
  const top = 56
  const s = clampScale(Math.min(1, Math.max(0.8, Math.min((size.w - 2 * M) / b[2], (size.h - top - M) / b[3]))))
  const tx = b[2] * s <= size.w - 2 * M ? size.w / 2 - (b[0] + b[2] / 2) * s : M - b[0] * s
  const ty = b[3] * s <= size.h - top - M ? top + (size.h - top - M - b[3] * s) / 2 - b[1] * s : top - b[1] * s
  return { s, tx, ty }
}
function groupTarget(gr: FoldGroup): View {
  let v = groupView(settledBox(gr))
  for (let i = 0; i < 4 && applyK(titleScale(v.s)); i++) v = groupView(settledBox(gr))
  return v
}

// ---------------------------------------------------------------- entering and leaving a state, level 2's pointer, view-only keys

/** what the composables share with this host: its variables, by accessor, and its helpers */
const host: CanvasHost = {
  get lgc() {
    return lgc
  },
  get g() {
    return g
  },
  get g2() {
    return g2
  },
  set g2(v) {
    g2 = v
  },
  get at() {
    return at
  },
  set at(v) {
    at = v
  },
  get busy() {
    return busy
  },
  set busy(v) {
    busy = v
    if (!v && sizeMissed) {
      sizeMissed = false
      refitSoon()
    }
  },
  get pending() {
    return pending
  },
  set pending(v) {
    pending = v
  },
  get wheelQ() {
    return wheelQ
  },
  set wheelQ(v) {
    wheelQ = v
  },
  get leftAt() {
    return leftAt
  },
  set leftAt(v) {
    leftAt = v
  },
  get lastIndex() {
    return lastIndex
  },
  set lastIndex(v) {
    lastIndex = v
  },
  get picked() {
    return picked
  },
  set picked(v) {
    picked = v
  },
  get syncing() {
    return syncing
  },
  set syncing(v) {
    syncing = v
  },
  get space() {
    return space
  },
  get spaceDown() {
    return spaceDown()
  },
  get size() {
    return size
  },
  cv,
  shotEl,
  readout,
  getView,
  setView,
  target,
  stopTween,
  takeView,
  tweenP,
  fitTarget,
  groupTarget,
  fitted: () => fittedNow(),
  markFit: (v, again) => {
    lastFit = { key: levelKey(at), v, again }
  },
  applyK,
  graphPoint,
  dirty,
  step,
  step2,
  paint,
  boxOf,
  itemAt,
  fromCanvas,
  animateNodes,
  clearLevel2: () => {
    nodeAnim.clear()
    free.value = false
    foldedFor = null
    anchor = null
    resetFor.value = 'l1'
    off.on = false
    crumb.groups = []
    crumb.stepRef = null
  },
  calmInput: () => {
    hideTip()
    controls.value?.close()
    menuEl.value?.hide()
    focusNode = null
    press = null
    drag = null
    l2p.reset()
    guides = []
  },
  hideTip,
  showToast,
  toggleNodeFold: (n) => toggleNode(n),
  openCode: (n) => openCode(n),
  foldArrowHit: (gr, gx, gy) => fold.arrowHit(boxOf(gr), TH(), gx, gy, getView().s),
  toggleFold: (gr) => {
    byHand = true
    fold.toggle(gr)
  },
  setGuides: (gs) => {
    guides = gs
  },
  liftL2,
  saveL2,
  slideL2,
  movedL2: () => {
    if (layoutNoteShown) return
    layoutNoteShown = true
    showToast(t('canvas.layoutOnly'), resetL2, t('canvas.resetLayout'))
  },
}
const l2p = useLevel2Pointer(host)
const { goTo, dropLevel2, rebuild2, l2KeyOf } = useLevelTransition(host)
const { refuse, onWinKey, onKeyCapture } = useViewOnlyKeys(host)

// ---------------------------------------------------------------- drawing

const flashMs = () => motionMs() * 1.5

function drawBg(ctx: CanvasRenderingContext2D): boolean {
  const d = devicePixelRatio || 1
  const v = getView()
  ctx.setTransform(d, 0, 0, d, 0, 0)
  ctx.fillStyle = env.pal.bg
  ctx.fillRect(0, 0, size.w, size.h)
  let stepPx = GRID * v.s
  while (stepPx < 12) stepPx *= 2
  const ox = ((v.tx % stepPx) + stepPx) % stepPx
  const oy = ((v.ty % stepPx) + stepPx) % stepPx
  ctx.fillStyle = env.pal.dot
  const r = v.s > 0.6 ? 1.3 : 1
  for (let x = ox; x < size.w; x += stepPx) for (let y = oy; y < size.h; y += stepPx) ctx.fillRect(x - r / 2, y - r / 2, r, r)
  return true
}

function pathOf(B: L1.Bezier, reverse = false): Path2D {
  const p = new Path2D()
  const q = reverse ? [B[3], B[2], B[1], B[0]] : B
  p.moveTo(q[0][0], q[0][1])
  p.bezierCurveTo(q[1][0], q[1][1], q[2][0], q[2][1], q[3][0], q[3][1])
  return p
}
const LIT = [1, 0.55, 0.28]
/** a wire end's ring (graph px) */
const RING_R = 3.6

function arrowHead(ctx: CanvasRenderingContext2D, h: ArrowHead): void {
  const d = h.dir
  ctx.beginPath()
  ctx.moveTo(h.tip[0], h.tip[1])
  ctx.lineTo(h.base[0] - d[1] * 4.5, h.base[1] + d[0] * 4.5)
  ctx.lineTo(h.base[0] + d[1] * 4.5, h.base[1] - d[0] * 4.5)
  ctx.closePath()
  ctx.fill()
}

interface WireCut {
  key: string
  /** the wire as drawn: it stops at each arrowhead's base (none when the heads meet: a wire shorter than them) */
  B: L1.Bezier | null
  /** the head at the B end (events run a → b), and at the A end (b → a) */
  toB: ArrowHead | null
  toA: ArrowHead | null
}
const cuts = new WeakMap<L1.Bezier, WireCut>()

/** a wire's arrowheads point the way it runs where it ends, and the wire stops at their base */
function wireCut(l: L1.Link1, route: L1.Bezier): WireCut {
  // (an observed wire points the way the run went)
  const fwd = l.obs ? l.obs.some((x) => x.from === l.edge.a) : l.edge.events.some((e) => e.from === l.edge.a)
  const back = l.obs ? l.obs.some((x) => x.from === l.edge.b) : l.edge.events.some((e) => e.from === l.edge.b)
  const key = `${+fwd}${+back}`
  const had = cuts.get(route)
  if (had && had.key === key) return had
  const toB = fwd ? arrowAt(route) : null
  const toA = back ? arrowAt([route[3], route[2], route[1], route[0]]) : null
  const cut = { key, B: wireBody(route, toA ? 1 - toA.t : 0, toB ? toB.t : 1), toB, toA }
  cuts.set(route, cut)
  return cut
}

/** the wires, under the nodes (graph space) */
function drawLinks(ctx: CanvasRenderingContext2D): void {
  if (!g) return
  const P = env.pal
  const now = performance.now()
  for (const l of g.links1) {
    if (!l.route || isHidden(l.A) || isHidden(l.B)) continue
    const fa = linkAlpha(l)
    if (fa <= 0) continue
    const unfired = l.edge.count === 0
    const lit = l.rank >= 0
    const fl = flash && flash.link === l ? Math.min(1, (now - flash.t0) / flashMs()) : null
    const drawing = fl !== null && fl < 1
    const cut = wireCut(l, l.route)
    // a wire shorter than its heads has no body: only its heads and rings are drawn
    if (!cut.B) continue
    const path = pathOf(cut.B)
    ctx.save()
    ctx.globalAlpha = fa
    ctx.lineCap = 'round'
    ctx.strokeStyle = P.link
    if (unfired) {
      ctx.globalAlpha = fa * 0.5
      ctx.lineWidth = 1.6
      ctx.setLineDash([5, 5])
    } else {
      ctx.lineWidth = 2.2
      // a change no declared edge joins: dashed, longer dashes than an unfired wire's
      if (l.obs) ctx.setLineDash([7, 5])
    }
    ctx.stroke(path)
    ctx.restore()
    if (lit && !drawing) {
      ctx.save()
      ctx.strokeStyle = P.ok
      ctx.globalAlpha = fa * LIT[l.rank]
      ctx.lineWidth = l.rank === 0 ? 3.5 : 3
      ctx.lineCap = 'round'
      ctx.stroke(path)
      ctx.restore()
    }
    if (drawing && fl !== null) {
      const len = routeLen(cut.B!)
      ctx.save()
      ctx.globalAlpha = fa
      ctx.strokeStyle = P.ok
      ctx.lineWidth = 3.5
      ctx.lineCap = 'round'
      ctx.setLineDash([len * easeOut(fl) + 0.01, 1e6])
      ctx.stroke(pathOf(cut.B!, !flash!.fromA))
      ctx.restore()
    }
  }
}

/** the wires' ends and direction, above the nodes (a ring half under a node's edge reads as a
 * cut-off port): a hollow ring at each end and an arrow at each end some event runs towards */
function drawLinkEnds(ctx: CanvasRenderingContext2D): void {
  if (!g) return
  const P = env.pal
  const now = performance.now()
  for (const l of g.links1) {
    if (!l.route || isHidden(l.A) || isHidden(l.B)) continue
    const unfired = l.edge.count === 0
    const lit = l.rank >= 0
    const drawing = !!flash && flash.link === l && (now - flash.t0) / flashMs() < 1
    const B = l.route
    const col = lit && !drawing ? P.ok : P.link
    const fa = linkAlpha(l)
    if (fa <= 0) continue
    ctx.save()
    ctx.globalAlpha = fa * (unfired ? 0.5 : lit && !drawing ? Math.max(0.55, LIT[l.rank]) : 1)
    ctx.fillStyle = P.node
    ctx.strokeStyle = unfired ? P.faint : col
    ctx.lineWidth = 1.6
    for (const q of [B[0], B[3]]) {
      ctx.beginPath()
      ctx.arc(q[0], q[1], RING_R, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
    }
    ctx.fillStyle = col
    const cut = wireCut(l, B)
    if (cut.toB) arrowHead(ctx, cut.toB)
    if (cut.toA) arrowHead(ctx, cut.toA)
    ctx.restore()
  }
}

function routeLen(B: L1.Bezier): number {
  let len = 0
  let pv = B[0] as readonly number[]
  for (let k = 1; k <= 24; k++) {
    const q = L1.bezierAt(B, k / 24)
    len += Math.hypot(q[0] - pv[0], q[1] - pv[1])
    pv = q
  }
  return len
}

/** counts on the wires (above the nodes, always readable), snap guides and the Tab focus ring */
function drawOverlay(ctx: CanvasRenderingContext2D): void {
  if (!lgc) return
  // a redraw may have panned or zoomed: badges over the canvas measure again
  marksMoved()
  if (atL2()) return drawOverlay2(ctx)
  if (!g) return
  const P = env.pal
  drawLinkEnds(ctx)
  for (const l of g.links1) {
    if (!l.route || isHidden(l.A) || isHidden(l.B)) continue
    const fa = linkAlpha(l)
    if (fa <= 0) continue
    const m = L1.bezierAt(l.route, 0.5)
    const unfired = l.edge.count === 0
    if (unfired) {
      ctx.save()
      ctx.globalAlpha = fa * 0.7
      ctx.fillStyle = P.node
      ctx.strokeStyle = P.link
      ctx.lineWidth = 1.2
      ctx.beginPath()
      ctx.arc(m[0], m[1], 4, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
      ctx.restore()
      continue
    }
    if (l.obs) continue
    const txt = String(l.edge.count)
    const fz = countFont()
    const bh = fz + 7
    ctx.save()
    ctx.globalAlpha = fa
    ctx.font = `600 ${fz}px ${MONO}`
    const w = Math.max(bh, ctx.measureText(txt).width + 10)
    const solid = l.rank === 0
    const outl = l.rank > 0
    ctx.fillStyle = solid ? P.ok : P.node
    rr(ctx, m[0] - w / 2, m[1] - bh / 2, w, bh, bh / 2)
    ctx.fill()
    ctx.strokeStyle = solid || outl ? P.ok : P.border
    ctx.lineWidth = outl ? 1.6 : 1.2
    ctx.stroke()
    ctx.fillStyle = solid ? '#fff' : P.text
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(txt, m[0], m[1] + 0.5)
    ctx.restore()
  }
  drawMarks(ctx)
  drawGuides(ctx)
  drawFocus(ctx)
}
function drawGroupFlash(ctx: CanvasRenderingContext2D, s: number): void {
  const f = gflash
  if (!f) return
  const now = performance.now()
  if (now < f.t0) return kick()
  const k = Math.min(1, (now - f.t0) / GFLASH_MS)
  if (k >= 1 || g2?.groups2.indexOf(f.gr) === -1) {
    gflash = null
    return
  }
  const gr = f.gr
  ctx.save()
  ctx.strokeStyle = env.pal.sel
  ctx.globalAlpha = 1 - k
  ctx.lineWidth = (3 + 5 * (1 - k)) / s
  rr(ctx, gr.pos[0] - 3, gr.pos[1] - 3, gr.size[0] + 6, gr.size[1] + 6, 10)
  ctx.stroke()
  ctx.restore()
  kick()
}

// ---------------------------------------------------------------- review marks

/** the review's purple (`--review`), read with the palette */
let rvColor = '#8250df'
/** a mark's label: a button over the canvas (hover for before → after, Tab and Enter reach it) */
type MarkBtn = { key: string; x: number; y: number; text: string; tip: string; i: number; now: boolean }
const markBtns = shallowRef<MarkBtn[]>([])
let markSig = ''
/** what the level shown draws that a change can be on, with its ref */
function markable(): [LGraphNode | FoldGroup, SelRef][] {
  const out: [LGraphNode | FoldGroup, SelRef][] = []
  const add = (it: LGraphNode | FoldGroup) => {
    const r = refOf(it)
    // (a group that is no event carries no change of its own)
    if (r && r.kind !== 'group') out.push([it, r])
  }
  if (atL2()) {
    for (const gr of g2!.groups2) if (groupShown(gr)) add(gr)
    for (const n of L2.nodesOf(g2!)) if (!isHidden(n)) add(n)
  } else if (g) for (const n of g._nodes) if ((n instanceof StateNode || n instanceof LaneNode) && !isHidden(n)) add(n)
  return out
}
/** level 2 while reviewing: a ghost for each event the draft adds to the state, under the rest */
function ghosts(): { box: [number, number, number, number]; i: number; ref: SelRef }[] {
  if (!review.active || !atL2()) return []
  const sid = g2!.sid
  const is = ghostsIn(sid, review.changes)
  const boxes = L2.ghostBoxes(L2.contentBox(g2!), is.length)
  return is.map((i, k) => ({ box: boxes[k], i, ref: { kind: 'event', state: sid, id: review.changes[i].event ?? '' } }))
}
/** the frame round a marked thing: dashed purple; the change shown now solid, with a glow */
function drawFrame(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, now: boolean, px: (v: number) => number): void {
  if (now) {
    ctx.globalAlpha = 0.25
    ctx.strokeStyle = rvColor
    ctx.lineWidth = px(8)
    ctx.setLineDash([])
    rr(ctx, x, y, w, h, px(12))
    ctx.stroke()
    ctx.globalAlpha = 1
  }
  ctx.strokeStyle = rvColor
  ctx.lineWidth = px(2)
  ctx.setLineDash(now ? [] : [px(6), px(4)])
  rr(ctx, x, y, w, h, px(12))
  ctx.stroke()
  ctx.setLineDash([])
}
/** the most before → after lines drawn under one thing (the tip has them all) */
const BA_LINES = 3
/** the before → after lines level 2 draws in place for the changes `on`: at most BA_LINES, then a
 * "+n" line for the rest */
function baLines(on: number[]): { lines: ReturnType<typeof beforeAfter>; more: number } {
  const all = beforeAfter(on.map((i) => review.changes[i]), t('rv.none'))
  return { lines: all.slice(0, BA_LINES), more: Math.max(0, all.length - BA_LINES) }
}
/** Level 2 draws a change where it is, in the room the layout kept for it under the node (or at the
 * bottom of the group): each changed value as its label, the old value struck through on a red
 * ground and the new one bold on a green ground. Graph units, clipped to `w`, so it scales with
 * the nodes and never reaches the next one. */
function drawBeforeAfter(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, on: number[]): void {
  const { lines, more } = baLines(on)
  if (!lines.length) return
  const P = env.pal
  const lh = L2.BA.line
  const fz = 11
  ctx.save()
  ctx.beginPath()
  ctx.rect(x, y, w, lh * (lines.length + (more ? 1 : 0)))
  ctx.clip()
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  const chip = (text: string, cx: number, cy: number, ground: string, color: string, weight: number, strike: boolean): number => {
    ctx.font = `${weight} ${fz}px ${MONO}`
    const tw = ctx.measureText(text).width
    ctx.save()
    ctx.fillStyle = ground
    ctx.globalAlpha = strike ? 0.15 : 0.2
    rr(ctx, cx, cy - lh / 2 + 2, tw + 6, lh - 4, 3)
    ctx.fill()
    ctx.restore()
    ctx.fillStyle = color
    ctx.fillText(text, cx + 3, cy)
    if (strike) {
      ctx.strokeStyle = color
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(cx + 3, cy)
      ctx.lineTo(cx + 3 + tw, cy)
      ctx.stroke()
    }
    return tw + 6
  }
  lines.forEach((f, k) => {
    const cy = y + lh * (k + 0.5)
    ctx.font = `500 ${fz}px system-ui, sans-serif`
    ctx.fillStyle = P.sub
    const label = `${f.label} `
    ctx.fillText(label, x, cy)
    let cx = x + ctx.measureText(label).width
    cx += chip(clip(f.before), cx, cy, P.bad, P.sub, 500, true) + 3
    chip(clip(f.after), cx, cy, P.ok, P.text, 700, false)
  })
  if (more) {
    ctx.font = `500 ${fz}px ${MONO}`
    ctx.fillStyle = P.sub
    ctx.fillText(`+${more}`, x, y + lh * (lines.length + 0.5))
  }
  ctx.restore()
}
/** Keep room in level 2's layout for the changes drawn in place, while a draft is reviewed (none
 * otherwise); lays level 2 out again only when what needs room changes. */
let roomSig = ''
function syncRoom(): void {
  if (!g2) return
  const want = new Map<string, number>()
  if (review.active)
    for (const [it, r] of markable()) {
      if (!(it instanceof PNode || it instanceof EventGroup)) continue
      const { lines, more } = baLines(review.marksOn(r, true))
      if (lines.length) want.set(L2.offKey(it), L2.roomFor(lines.length + (more ? 1 : 0)))
    }
  const sig = JSON.stringify([...want])
  if (sig === roomSig && g2.room.size === want.size) return
  roomSig = sig
  g2.room = want
  L2.relayout(g2)
  dirty()
}
const clip = (v: string) => (v.length > 24 ? `${v.slice(0, 23)}…` : v)
/** a new event's ghost: a dashed purple group marked 新, with what the draft says it does */
function drawGhost(ctx: CanvasRenderingContext2D, b: readonly number[], i: number): void {
  const c = review.changes[i]
  const P = env.pal
  ctx.save()
  ctx.globalAlpha = 0.08
  ctx.fillStyle = rvColor
  rr(ctx, b[0], b[1], b[2], b[3], 10)
  ctx.fill()
  ctx.globalAlpha = 1
  ctx.strokeStyle = rvColor
  ctx.lineWidth = 1.6
  ctx.setLineDash([6, 4])
  rr(ctx, b[0], b[1], b[2], b[3], 10)
  ctx.stroke()
  ctx.setLineDash([])
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  const tag = t('rv.ghost')
  ctx.font = `700 12px system-ui, sans-serif`
  const tw = ctx.measureText(tag).width + 12
  ctx.fillStyle = rvColor
  rr(ctx, b[0] + 10, b[1] + 10, tw, 18, 9)
  ctx.fill()
  ctx.fillStyle = P.dark ? '#10131a' : '#fff'
  ctx.fillText(tag, b[0] + 16, b[1] + 19.5)
  ctx.fillStyle = P.text
  ctx.font = `600 12.5px ${MONO}`
  ctx.fillText(clipTo(ctx, c.event ?? '', b[2] - tw - 30), b[0] + tw + 18, b[1] + 19.5)
  ctx.fillStyle = P.sub
  ctx.font = `500 11.5px system-ui, sans-serif`
  ctx.fillText(clipTo(ctx, c.summary.text, b[2] - 20), b[0] + 10, b[1] + 46)
  ctx.restore()
}
/** `text` cut to fit `w` (graph units) in the font set */
function clipTo(ctx: CanvasRenderingContext2D, text: string, w: number): string {
  if (ctx.measureText(text).width <= w) return text
  let n = text.length
  while (n > 1 && ctx.measureText(`${text.slice(0, n)}…`).width > w) n--
  return `${text.slice(0, n)}…`
}
/** While a draft is reviewed, everything it changes carries a dashed purple frame and a label
 * ("Changed 2", "New 1", a button over the canvas); the change shown now is solid and glows. On
 * level 2 the change is drawn in place: before → after under what it changes, and a new event as a
 * ghost group under the rest. Sizes are screen pixels unless said. */
function drawMarks(ctx: CanvasRenderingContext2D): void {
  const btns: MarkBtn[] = []
  if (review.active && !busy) {
    const v = getView()
    const px = (n: number) => n / v.s
    const l2 = atL2()
    /** the label of a frame (graph box x, y, w, h): on its top right corner, kept inside the canvas
     * while any of the frame is on screen; none when the frame is off it */
    const label = (r: SelRef, on: number[], x: number, y: number, w: number, h: number) => {
      const [l, t0, rt, b] = [x * v.s + v.tx, y * v.s + v.ty, (x + w) * v.s + v.tx, (y + h) * v.s + v.ty]
      if (rt < 0 || b < 0 || l > size.w || t0 > size.h) return
      btns.push({
        key: refKey(r),
        x: Math.round(Math.min(rt, size.w - 6)),
        y: Math.round(Math.max(12, Math.min(t0, size.h - 12))),
        text: review.markText(r, l2),
        tip: review.tipFor(r, l2),
        i: on[0],
        now: on.includes(review.at),
      })
    }
    ctx.save()
    for (const [it, r] of markable()) {
      // on level 2 each thing carries only its own changes: a node's change is marked on the node
      const on = review.marksOn(r, l2)
      if (!on.length) continue
      const b = itemRect(it)
      // level 2's frame stays inside the gaps between nodes at any zoom: graph units, in the room
      const pad = l2 ? 6 : px(10)
      const inL2 = l2 && (it instanceof PNode || it instanceof EventGroup) ? it : null
      const room = inL2 ? (g2!.room.get(L2.offKey(inL2)) ?? 0) : 0
      if (inL2 && room && !(inL2 instanceof EventGroup && inL2.fold)) {
        const [bx, by] = L2.baAt(g2!, inL2)
        const w = it instanceof EventGroup ? it.size[0] - 2 * (bx - it.pos[0]) : Math.max(b[2], 0)
        drawBeforeAfter(ctx, bx, by, w, on)
      }
      const x = b[0] - pad
      const y = b[1] - pad
      const w = b[2] + 2 * pad
      const h = b[3] + 2 * pad + (it instanceof PNode ? room : 0)
      drawFrame(ctx, x, y, w, h, on.includes(review.at), px)
      label(r, on, x, y, w, h)
    }
    for (const gh of ghosts()) {
      const b = gh.box
      drawGhost(ctx, b, gh.i)
      const pad = px(8)
      drawFrame(ctx, b[0] - pad, b[1] - pad, b[2] + 2 * pad, b[3] + 2 * pad, review.at === gh.i, px)
      label(gh.ref, [gh.i], b[0] - pad, b[1] - pad, b[2] + 2 * pad, b[3] + 2 * pad)
    }
    ctx.restore()
  }
  const sig = JSON.stringify(btns)
  if (sig !== markSig) {
    markSig = sig
    markBtns.value = btns
  }
}

/** the grid lines a drag snapped to (dashed, the accent) */
function drawGuides(ctx: CanvasRenderingContext2D): void {
  if (!lgc || !guides.length) return
  const P = env.pal
  const s = getView().s
  const va = lgc.visible_area
  ctx.save()
  ctx.strokeStyle = P.sel
  ctx.lineWidth = 1 / s
  ctx.setLineDash([4 / s, 3 / s])
  for (const gd of guides) {
    ctx.beginPath()
    if (gd.x !== undefined) {
      ctx.moveTo(gd.x, va[1])
      ctx.lineTo(gd.x, va[1] + va[3])
    } else if (gd.y !== undefined) {
      ctx.moveTo(va[0], gd.y)
      ctx.lineTo(va[0] + va[2], gd.y)
    }
    ctx.stroke()
  }
  ctx.restore()
}

/** the state the run stands in: a soft 6 px green halo just outside its ring (the demo's), which
 * fades with its group when that folds. Drawn under the nodes, so the selection ring litegraph
 * draws with the node stays its own blue on top of it. */
function drawHalo(ctx: CanvasRenderingContext2D): void {
  if (!g) return
  for (const n of L1.statesOf(g)) {
    // a collapsed state shows a dot in its title instead
    if (!n.lit || isHidden(n) || n.ck > 0) continue
    const fa = 1 - fadeOf(n)
    if (fa <= 0) continue
    ctx.save()
    ctx.strokeStyle = env.pal.ok
    ctx.globalAlpha = 0.35 * fa
    ctx.lineWidth = 6
    rr(ctx, n.pos[0] - 5, n.pos[1] - TH() - 5, n.size[0] + 10, n.size[1] + TH() + 10, LiteGraph.ROUND_RADIUS + 5)
    ctx.stroke()
    ctx.restore()
  }
}

/** the Tab focus ring (dashed; the selection is the solid one) */
function drawFocus(ctx: CanvasRenderingContext2D): void {
  const P = env.pal
  const s = getView().s
  if (focusNode && document.activeElement === cv.value && !(focusNode instanceof LGraphNode && isHidden(focusNode))) {
    const r = itemRect(focusNode)
    ctx.save()
    ctx.strokeStyle = P.sel
    ctx.lineWidth = 1.6 / s
    ctx.setLineDash([5 / s, 3 / s])
    rr(ctx, r[0] - 5, r[1] - 5, r[2] + 10, r[3] + 10, LiteGraph.ROUND_RADIUS + 4)
    ctx.stroke()
    ctx.restore()
  }
}

/** level 2: its wires (graph space), drawn as level 1 draws its own: the same curve (L2.wireRoute)
 * and a head at the end the flow runs to, pointing the way the wire runs. A slot sits inside its
 * node, so the wire is drawn above the nodes to reach it: it leaves the edge of the source slot's
 * dot, stops at the head's base, and the tip meets the edge of the target slot's dot; both dots stay
 * whole */
function drawLinks2(ctx: CanvasRenderingContext2D): void {
  if (!g2) return
  const P = env.pal
  for (const l of g2.links2) {
    const e = L2.linkEnds(l)
    if (e.alpha <= 0.01) continue
    const lit = l.a.lit && l.b.lit
    const route = L2.wireRoute(e.p, e.q)
    const head = arrowAt(route, SLOT_DOT_R)
    ctx.save()
    ctx.globalAlpha = e.alpha * (lit ? 1 : 0.85)
    ctx.strokeStyle = ctx.fillStyle = lit ? P.ok : P.link
    ctx.lineWidth = lit ? 2.6 : 1.6
    ctx.lineCap = 'round'
    const body = wireBody(route, startAt(route, SLOT_DOT_R), head.t)
    if (body) ctx.stroke(pathOf(body))
    arrowHead(ctx, head)
    ctx.restore()
  }
}

/** level 2 above the nodes: its wires, the selected groups' (and the Any time section's) outline
 * and the focus ring */
function drawOverlay2(ctx: CanvasRenderingContext2D): void {
  if (!lgc || !g2) return
  drawLinks2(ctx)
  const s = getView().s
  for (const it of lgc.selectedItems) {
    if (!(it instanceof EventGroup || it instanceof L2.AnySection)) continue
    ctx.save()
    ctx.strokeStyle = env.pal.sel
    ctx.lineWidth = 2 / s
    rr(ctx, it.pos[0] - 3, it.pos[1] - 3, it.size[0] + 6, it.size[1] + 6, 10)
    ctx.stroke()
    ctx.restore()
  }
  drawGroupFlash(ctx, s)
  drawMarks(ctx)
  drawGuides(ctx)
  drawFocus(ctx)
}

/** every frame: follow moves the author or litegraph made (wires follow live, the readout too) */
function onFrame(ctx: CanvasRenderingContext2D): void {
  if (!lgc) return
  if (atL2() && !busy) syncRoom()
  const s = lgc.ds.scale
  if (s !== env.scale) {
    L1.zoomed(s)
    zoom.value = s
  }
  if (atL2()) {
    if (store.minimap) drawMini()
    return
  }
  if (!g) return
  const sig = g._nodes.map((n) => `${n.pos[0] | 0},${n.pos[1] | 0},${n.size[0] | 0},${n.size[1] | 0}`).join(';')
  if (sig !== posSig) {
    posSig = sig
    for (const gr of g.groups1) L1.fitGroup(gr)
    L1.routeLinks(g)
    lgc.setDirty(false, true)
  }
  ctx.save()
  lgc.ds.toCanvasContext(ctx)
  drawLinks(ctx)
  drawHalo(ctx)
  ctx.restore()
  if (store.minimap) drawMini()
}

// ---------------------------------------------------------------- selection

let picked: LGraphNode | FoldGroup | null = null
let syncing = false
/** Never select what a folded group hides (Ctrl+A, a box, a fold after selecting), nor a group
 * among other items: a selected group carries its members, hidden ones too, when the selection
 * is dragged. */
function dropHidden(): void {
  if (!lgc) return
  if (atL2()) {
    for (const it of [...lgc.selectedItems]) if ((it instanceof LGraphNode && isHidden(it)) || (it instanceof EventGroup && !L2.shown(it))) lgc.deselect(it)
    return
  }
  const many = lgc.selectedItems.size > 1
  for (const it of [...lgc.selectedItems])
    if ((it instanceof LGraphNode && isHidden(it)) || (it instanceof FoldGroup && many)) lgc.deselect(it)
}
/** the canvas is being made to show the store's selection: its own changes are not reports */
let mirroring = false
function fromCanvas(): void {
  // a level change clears the canvas' selection; the author's stays
  if (busy || mirroring || heldSel) return
  byHand = true
  dropHidden()
  const ns = selItems()
  const refs = ns.map(refOf).filter((r): r is SelRef => !!r)
  syncing = true
  sel.set(refs, picked && ns.includes(picked) ? refOf(picked) : null)
  syncing = false
  followSel()
}
/** the selection the previews last followed (level 2) */
let followedSel = ''
/** Level 2's previews follow the selection when it changes (however it changed: a click, Ctrl+A,
 * a box, the inspector); a second click on the one selected node still opens or folds it alone. */
function followSel(): void {
  if (!atL2() || !g2 || !lgc) return
  const on = L2.nodesOf(g2).filter((n) => lgc!.selectedItems.has(n))
  const key = `${g2.sid}|${on.map((n) => L2.offKey(n)).join(',')}`
  if (key === followedSel) return
  followedSel = key
  L2.previewsFollow(g2, (n) => on.includes(n))
  animateNodes(true)
}
watch(
  () => sel.items,
  (items) => {
    if (syncing || busy) return
    mirror(items)
  },
)
/** make the canvas select what the store has */
function mirror(items: SelRef[]): void {
  const gr = atL2() ? g2 : g
  if (!lgc || !gr) return
  const want = new Set(items.map(refKey))
  const have = new Set(
    selItems()
      .map(refOf)
      .filter((r): r is SelRef => !!r)
      .map(refKey),
  )
  if (want.size === have.size && [...want].every((k) => have.has(k))) return
  // (deselecting reports an empty selection on the way: the store's must not be lost to it)
  mirroring = true
  try {
    lgc.deselectAll()
    for (const n of [...gr._nodes, ...curGroups()]) {
      const r = refOf(n)
      if (r && want.has(refKey(r)) && !(n instanceof LGraphNode && isHidden(n)) && !(n instanceof FoldGroup && !groupShown(n))) lgc.select(n)
    }
  } finally {
    mirroring = false
  }
  followSel()
  dirty()
}

// ---------------------------------------------------------------- pointer

interface Press {
  x: number
  y: number
  node: LGraphNode | null
  mods: boolean
  btn: number
  /** Space was held at the press (a pan, never a click) */
  space: boolean
  /** where it was pressed, in graph units */
  at: [number, number]
  /** set on release: litegraph took this press as a drag (see dragged) */
  moved: boolean
  /** the state whose |→ was pressed: it is entered on release, unless the press became a drag */
  enter: StateNode | null
  /** the press closed the right-click menu: as a click it does nothing more */
  quiet: boolean
  /** the node whose title dot was pressed: it collapses or expands on release, unless the press became a drag */
  dot: StateNode | LaneNode | null
  /** the state whose ❗ was pressed: the timeline goes to its newest incident's step on release, unless the press became a drag */
  badge: StateNode | null
  /** the node whose </> was pressed: its code opens on release, unless the press became a drag */
  code: StateNode | LaneNode | null
}
interface Drag {
  start: Map<LGraphNode, [number, number]>
  g0: [number, number]
  lead: LGraphNode | null
  moved: LGraphNode[] | null
  resized: LGraphNode | null
  /** the corner pressed, if the press is a resize (litegraph's own pointer.resizeDirection is gone by
   * the time a move reaches us) */
  dir: string
  /** where the pointer is now (client px): a Shift press places the drag again where it stands */
  last: { clientX: number; clientY: number }
}
let press: Press | null = null
let drag: Drag | null = null
/** a drag just let go, until afterUp has kept its places */
let landing: Drag | null = null
/** steps went by while nodes were dragged: the groups fold for them on release */
let foldsDue = false
/** level-1 nodes are being dragged or resized, or were just let go: their places are the author's
 * (litegraph's own flags end with a cancelled pointer, which `drag` outlives) */
const handled = (): boolean => !!landing || (!!(drag?.moved || drag?.resized) && !!(lgc?.isDragging || lgc?.resizing_node))
/** the selection when a press closed the right-click menu (litegraph's click must not change it) */
let heldSel: unknown[] | null = null

function graphPoint(e: { clientX: number; clientY: number }): [number, number] {
  const r = cv.value!.getBoundingClientRect()
  return toGraph(getView(), e.clientX - r.left, e.clientY - r.top)
}

/** graph point (x, y) is on a wire end's ring (level 1) or a node's slot (level 2) */
function portAt(x: number, y: number): boolean {
  const near = (p: readonly number[]) => Math.abs(x - p[0]) <= 15 && Math.abs(y - p[1]) <= 10
  if (atL2()) {
    if (!g2) return false
    for (const n of L2.nodesOf(g2)) {
      if (n.hidden || n.ck > 0) continue
      for (let i = 0; i < n.ins.length; i++) if (near(n.slotPos(true, i))) return true
      for (let i = 0; i < n.outs.length; i++) if (near(n.slotPos(false, i))) return true
    }
    return false
  }
  if (!g) return false
  // a collapsed node's wires end at its title, beside its |→, its </> and its dot: those are buttons and come first
  if (L1.statesOf(g).some((n) => n.enterHit(x, y) || n.dotHit(x, y) || codeHit(n, x, y)) || L1.lanesOf(g).some((n) => n.dotHit(x, y) || codeHit(n, x, y))) return false
  for (const l of g.links1) {
    if (!l.route || isHidden(l.A) || isHidden(l.B)) continue
    if (near(l.route[0]) || near(l.route[3])) return true
  }
  return false
}
/** an observed wire's tooltip: each direction, how often it happened, and on which steps */
function obsTip(ts: NonNullable<L1.Link1['obs']>): string {
  // the latest few: it may have happened thousands of times, most of them on steps not held
  const said = (o: (typeof ts)[number]) => [...(o.n > Math.min(o.seqs.length, OBS_STEPS) ? ['…'] : []), ...o.seqs.slice(-OBS_STEPS)].join(', ')
  return ts.map((o) => t('canvas.obsTip', { a: o.from, b: o.to, n: o.n, s: said(o) })).join('\n')
}
const OBS_STEPS = 12
function onDownCapture(e: PointerEvent): void {
  if (!lgc || e.target !== cv.value) return
  const swallow = () => {
    e.preventDefault()
    e.stopImmediatePropagation()
    cv.value?.focus({ preventScroll: true })
  }
  // a click while the level changes waits for it to end
  if (busy) {
    swallow()
    if (e.button === 0) queueClick(e)
    return
  }
  if (!g && !g2) return
  hideTip()
  focusNode = null
  // with the ⋯ menu open a click on the canvas only closes the menu
  if (controls.value?.isOpen()) {
    swallow()
    controls.value.close()
    return
  }
  // likewise the right-click menu (PrimeVue keeps it open for a click on the canvas itself): the
  // press closes it, and as a click does nothing more; as a drag it still moves or pans
  const quiet = !!menuEl.value?.isOpen()
  if (quiet) menuEl.value!.hide()
  // a wire end's ring (level 1) or a node's slot (level 2) is where wiring will be edited: this
  // version only views, and says so
  if (e.button === 0 && !spaceDown() && !quiet && portAt(...graphPoint(e))) {
    swallow()
    refuse()
    return
  }
  if (atL2()) {
    swallow()
    return l2p.down(e, quiet)
  }
  if (!g) return
  dropHidden()
  const [gx, gy] = graphPoint(e)
  const s = getView().s
  // |→ on a state's title enters it on release; the press stays litegraph's, so a drag from it moves the state
  const enter = e.button === 0 && !space ? (L1.statesOf(g).find((n) => n.enterHit(gx, gy)) ?? null) : null
  if (e.button === 0 && !space)
    for (const gr of g.groups1) {
      if (quiet) break
      if (fold.arrowHit([gr.pos[0], gr.pos[1], gr.size[0], gr.size[1]], TH(), gx, gy, s)) {
        swallow()
        fold.toggle(gr)
        return
      }
      // a folded group stays where the layout puts it: dragging it would move what it hides
      const onTitle = gx >= gr.pos[0] && gx <= gr.pos[0] + gr.size[0] && gy >= gr.pos[1] && gy <= gr.pos[1] + TH()
      if (gr.fold && onTitle) {
        swallow()
        return
      }
    }
  if (tween && e.button === 0) stopTween()
  const node = space ? null : g.getNodeOnPos(gx, gy)
  picked = node
  /** what a title's own button does waits for the release */
  const button = e.button === 0 && !space && !quiet && !enter
  press = {
    x: e.clientX, y: e.clientY, node, mods: e.ctrlKey || e.metaKey || e.shiftKey, btn: e.button, space: spaceDown(), at: [gx, gy], moved: false, enter, quiet,
    dot: button ? ([...L1.statesOf(g), ...L1.lanesOf(g)].find((n) => n.dotHit(gx, gy)) ?? null) : null,
    badge: button && node instanceof StateNode && node.badgeHit(gx, gy) ? node : null,
    code: button && (node instanceof StateNode || node instanceof LaneNode) && codeHit(node, gx, gy) ? node : null,
  }
  // what litegraph selects on a click that only closes the menu is put back on release
  heldSel = quiet ? [...lgc.selectedItems] : null
  drag = { start: new Map(g._nodes.map((n) => [n, [n.pos[0], n.pos[1]]])), g0: [gx, gy], lead: node, moved: null, resized: null, dir: (node?.findResizeDirection(gx, gy) as string | undefined) ?? '', last: { clientX: e.clientX, clientY: e.clientY } }
}

function onMove(e: PointerEvent): void {
  if (l2p.active()) return l2p.move(e)
  if (!e.buttons) return hover(e)
  hideTip()
  if (!drag || !lgc || !g || !(e.buttons & 1) || space) return
  const s = getView().s
  if (lgc.resizing_node) {
    const n = lgc.resizing_node
    // a corner resize snaps only while Shift is held, as litegraph does (owner, 2026-12-14)
    const dir = e.shiftKey ? drag.dir : ''
    let [x, y] = [n.pos[0], n.pos[1]]
    let [w, h] = [n.size[0], n.size[1]]
    // the node's own minimum (a lane's is 140 x 30, a state's 150 x 100), as litegraph clamps
    const [mw, mh] = n.computeSize()
    const out: { x?: number; y?: number }[] = []
    if (dir.includes('E')) {
      const r = snapNear(x + w, s)
      w = Math.max(mw, r.v - x)
      if (r.line !== null) out.push({ x: r.line })
    }
    if (dir.includes('W')) {
      const right = x + w
      const r = snapNear(x, s)
      x = Math.min(r.v, right - mw)
      w = right - x
      if (r.line !== null) out.push({ x: r.line })
    }
    if (dir.includes('S')) {
      const r = snapNear(y + h, s)
      h = Math.max(mh, r.v - y)
      if (r.line !== null) out.push({ y: r.line })
    }
    if (dir.includes('N')) {
      const bottom = y + h
      const r = snapNear(y - TH(), s)
      y = Math.min(r.v + TH(), bottom - mh)
      h = bottom - y
      if (r.line !== null) out.push({ y: r.line })
    }
    n.pos = [x, y]
    n.size = [w, h]
    guides = out
    drag.resized = n
    dirty()
    return
  }
  if (!lgc.isDragging) return
  if (!drag.moved) {
    drag.moved = g._nodes.filter((n) => {
      if (isHidden(n)) return false
      const p = drag!.start.get(n)!
      return p[0] !== n.pos[0] || p[1] !== n.pos[1]
    })
    if (!drag.moved.length) {
      drag.moved = null
      return
    }
    if (drag.lead && !drag.moved.includes(drag.lead)) drag.lead = drag.moved[0]
    drag.lead ??= drag.moved[0]
  }
  drag.last = { clientX: e.clientX, clientY: e.clientY }
  placeDrag(e.shiftKey)
}

/** Put a level-1 drag's nodes where the pointer is: they follow it exactly, or with Shift held
 * (ComfyUI) the pressed node's corner snaps near a grid line, lit, and the rest move as much. */
function placeDrag(snap: boolean): void {
  if (!drag?.moved || !lgc) return
  const s = getView().s
  // the same conversion as the press point's, so a pointer back where it was is exactly no move
  const [gx, gy] = graphPoint(drag.last)
  let dx = gx - drag.g0[0]
  let dy = gy - drag.g0[1]
  guides = []
  if (snap) {
    const s0 = drag.start.get(drag.lead!)!
    const left = s0[0] + dx
    const top = s0[1] - TH() + dy
    const sx = snapNear(left, s)
    const sy = snapNear(top, s)
    dx += sx.v - left
    dy += sy.v - top
    guides = [...(sx.line !== null ? [{ x: sx.line }] : []), ...(sy.line !== null ? [{ y: sy.line }] : [])]
  }
  for (const n of drag.moved) {
    const p = drag.start.get(n)!
    n.pos = [p[0] + dx, p[1] + dy]
  }
  dirty()
}

/** the Shift keys held (ShiftLeft, ShiftRight), forgotten when the window loses focus or the page
 * is hidden or shown (their keyups went elsewhere) */
const shiftsDown = new Set<string>()
const forgetShifts = () => shiftsDown.clear()

/** Shift pressed or released while a node is dragged: it snaps or goes free at once, where the
 * pointer stands. A resize reads Shift only on its next pointer move (litegraph recomputes a resize
 * only on moves). */
function onShiftKey(e: KeyboardEvent): void {
  if (e.key !== 'Shift' || e.repeat) return
  // which Shift keys are down, not the event's kind: with both held, releasing one keeps it on
  if (e.type === 'keydown') shiftsDown.add(e.code)
  // a keyup that says no Shift is down forgets them all: one whose keyup was lost is not stuck on
  else if (!e.shiftKey) shiftsDown.clear()
  else shiftsDown.delete(e.code)
  const on = shiftsDown.size > 0
  if (l2p.active()) return l2p.shift(on)
  if (drag?.moved && lgc?.isDragging && !lgc.resizing_node) placeDrag(on)
}

/** a cancelled pointer ends a level-2 press without a click (level 1's litegraph ends its own) */
function onCancel(): void {
  l2p.cancel()
}

function onUpCapture(e: PointerEvent): void {
  if (l2p.active()) return l2p.up()
  const p = press
  if (!p) return
  press = null
  p.moved = dragged(e, p)
  // this press's drag, taken now: a press that follows at once (quick hands) sets its own before
  // the timeout runs, and that one must not be dropped as this press's, nor this one lost
  const d = drag
  drag = null
  landing = d?.moved || d?.resized ? d : null
  guides = []
  // after litegraph has handled the click (its selection) on this same event
  setTimeout(() => afterUp(p, d), 0)
}

/**
 * Whether litegraph took this press as a drag, so the inspector never disagrees with what the
 * node did: held past CanvasPointer.bufferTime with any move, or drifted past maxClickDrift,
 * counting the release point too. This runs before litegraph resets its pointer on the same up.
 */
function dragged(e: PointerEvent, p: Press): boolean {
  const ptr = lgc?.pointer
  const down = ptr?.eDown ?? { clientX: p.x, clientY: p.y }
  if (ptr?.dragStarted) return true
  return Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) > CanvasPointer.maxClickDrift
}

function afterUp(p: Press, d: Drag | null): void {
  const held = heldSel
  heldSel = null
  if (landing === d) landing = null
  if (!g || !lgc) return
  // a click that closed the right-click menu only closed it: the selection litegraph changed on it
  // goes back, and nothing opens, closes or enters
  if (p.quiet && !p.moved) {
    if (held) {
      mirroring = true
      try {
        lgc.deselectAll()
        for (const it of held) lgc.select(it as LGraphNode)
      } finally {
        mirroring = false
      }
    }
    dirty()
    return
  }
  const id = scn()
  const moved = (d?.moved ?? []).filter((n) => !isHidden(n))
  for (const n of moved) {
    const key = L1.nodeKey(n)
    if (!key) continue
    g.userPos.add(n)
    const open = n instanceof StateNode || n instanceof LaneNode ? n.openSize() : [n.size[0], n.size[1]]
    store.savePosition(id, key, [n.pos[0], n.pos[1]], g.userSize.has(n) ? [open[0], open[1]] : undefined)
  }
  // a node dropped onto another keeps that overlap (neither is moved off); one dragged off it loses it
  for (const n of moved) {
    const now = new Set(L1.overlapsOf(g, n).map((f) => L1.overlapKey(n, f)))
    const mine = L1.nodeKey(n)
    for (const k of [...g.okOver]) if (k.split('|').includes(mine) && !now.has(k)) {
      g.okOver.delete(k)
      store.setFold(id, `o:${k}`, null)
    }
    for (const k of now) if (!g.okOver.has(k)) {
      g.okOver.add(k)
      store.setFold(id, `o:${k}`, true)
    }
  }
  if (d?.resized) {
    const n = d.resized
    g.userPos.add(n)
    g.userSize.add(n)
    store.savePosition(id, L1.nodeKey(n), [n.pos[0], n.pos[1]], [n.size[0], n.size[1]])
  }
  if (moved.length || d?.resized) {
    if (foldsDue && !handled()) {
      foldsDue = false
      applyFolds(true, true)
    }
    layL1()
  }
  fromCanvas()
  // a click (not a drag) on the title dot collapses or expands the state, and only that
  if (!p.moved && p.dot && !p.mods && !p.space) {
    toggleNode(p.dot)
    dirty()
    return
  }
  // a click (not a drag) on </> opens the code of what it is on
  if (!p.moved && p.code && !p.mods && !p.space) {
    dirty()
    return openCode(p.code)
  }
  // a click (not a drag) on |→ enters its state, at once (no double-click wait)
  if (!p.moved && p.enter && !p.mods && !p.space) {
    dirty()
    store.enterState(p.enter.sid)
    return
  }
  // a click (not a drag) on a node opens the inspector; Ctrl/Shift+click only adds or removes
  if (!p.moved && p.btn === 0 && p.node && !p.mods && !space) {
    layout.open()
    // the ❗ is its own button: it takes the timeline to the step of the state's newest incident; the rest of the node stays a plain node
    const inc = p.badge?.incidents[0]
    if (inc) openIncident(inc.seq)
  }
  // (a click on empty space clears the selection, which litegraph does, and leaves the inspector open)
  dirty()
}

/** A double-click on a node does nothing (it never enters); on empty space it shows everything. */
function onDblclick(e: MouseEvent): void {
  const gr = atL2() ? g2 : g
  if (!gr || busy) return
  const [gx, gy] = graphPoint(e)
  if (gr.getNodeOnPos(gx, gy)) return
  if (curGroups().some((x) => gx >= x.pos[0] && gx <= x.pos[0] + x.size[0] && gy >= x.pos[1] && gy <= x.pos[1] + (atL2() ? TH() : x.size[1]))) return
  fitByHand()
}

function onWheelCapture(e: WheelEvent): void {
  // the panel zooms at the pointer itself (litegraph's own step is a fixed x1.12 per event)
  e.preventDefault()
  e.stopImmediatePropagation()
  const r = cv.value!.getBoundingClientRect()
  // while the level changes the wheel waits for it to end
  if (busy) {
    wheelQ ??= { n: 0, x: 0, y: 0 }
    wheelQ.n += wheelZoomLog(e)
    wheelQ.x = e.clientX - r.left
    wheelQ.y = e.clientY - r.top
    return
  }
  // the view is the author's from now on
  takeView()
  stopTween()
  hideTip()
  const v = getView()
  setView(zoomAbout(v, v.s * Math.exp(wheelZoomLog(e)), e.clientX - r.left, e.clientY - r.top))
}

/** a click made while the level changed: done at the end, on what is then under it */
function queueClick(e: PointerEvent): void {
  const c = { clientX: e.clientX, clientY: e.clientY, mods: e.ctrlKey || e.metaKey || e.shiftKey }
  pending = pending.filter((f) => !(f as { click?: boolean }).click)
  const f = Object.assign(
    () => {
      const [gx, gy] = graphPoint(c)
      if (!atL2() && g) {
        const st = L1.statesOf(g).find((n) => n.enterHit(gx, gy))
        if (st) return store.enterState(st.sid)
      }
      const it = itemAt(gx, gy)
      if (!lgc) return
      if (!c.mods) lgc.deselectAll()
      if (it) {
        if (c.mods && lgc.selectedItems.has(it)) lgc.deselect(it)
        else lgc.select(it)
        picked = it
      }
      fromCanvas()
      dirty()
    },
    { click: true },
  )
  pending.push(f)
}

/** the node at a graph point, or on level 2 the group whose title bar it is on */
function itemAt(gx: number, gy: number): LGraphNode | FoldGroup | null {
  const gr = atL2() ? g2 : g
  if (!gr) return null
  const n = gr.getNodeOnPos(gx, gy)
  if (n) return n
  if (!atL2()) return null
  const onBar = (x: FoldGroup) => gx >= x.pos[0] && gx <= x.pos[0] + x.size[0] && gy >= x.pos[1] && gy <= x.pos[1] + TH()
  // an event group's title, else the Any time section's header (a move handle, as the board's)
  return g2!.groups2.find((x) => L2.shown(x) && onBar(x)) ?? (g2!.section && onBar(g2!.section) ? g2!.section : null)
}

// ---------------------------------------------------------------- tooltip

function hideTip(): void {
  tip.on = false
}
// one tip on screen at a time: the canvas' gives way to any other, and any other to it
useOneTip('canvas', () => tip.on, hideTip)
/** the state whose ❗ the pointer is over: it lights, and its tip is the ❗'s own */
let hoverBadge: StateNode | null = null
function setHoverBadge(n: StateNode | null): void {
  if (n === hoverBadge) return
  if (hoverBadge) hoverBadge.hoverBadge = false
  hoverBadge = n
  if (n) n.hoverBadge = true
  dirty()
}
/** the node whose </> the pointer is over: it lights, and says what a click opens */
let hoverCode: Coded | null = null
function setHoverCode(n: Coded | null): void {
  if (n === hoverCode) return
  if (hoverCode) hoverCode.hoverCode = false
  hoverCode = n
  if (n) n.hoverCode = true
  if (cv.value) cv.value.style.cursor = n ? 'pointer' : ''
  dirty()
}
const codedAt = (n: unknown, gx: number, gy: number) => ((n instanceof StateNode || n instanceof LaneNode || n instanceof PNode) && codeHit(n, gx, gy) ? n : null)
/** the pointer is on a </>: true, and nothing else under it has its say */
function overCode(n: unknown, gx: number, gy: number, e: PointerEvent): boolean {
  const on = codedAt(n, gx, gy)
  setHoverCode(on)
  if (!on) return false
  const r = cv.value!.getBoundingClientRect()
  tip.text = on.codes.length > 1 ? t('trust.seeMany', { n: on.codes.length }) : t('trust.see')
  tip.x = Math.max(4, Math.min(size.w - 220, e.clientX - r.left + 12))
  tip.y = e.clientY - r.top + 16
  tip.on = true
  return true
}
/** One node of the scenario's own behind a </>: its lines open at once. More: a menu under it asks which. */
function openCode(n: StateNode | LaneNode | PNode): void {
  setHoverCode(null)
  hideTip()
  if (n.codes.length === 1) return void code.openNode(n.codes[0]!)
  const span = codeSpan(n)
  const r = cv.value?.getBoundingClientRect()
  if (!span || !r) return
  const v = getView()
  menuFor = { item: n }
  menuEntries.value = codeMenu(n.codes, (node) => code.where(node)?.file)
  const at = new MouseEvent('contextmenu', { clientX: r.left + span[0] * v.s + v.tx, clientY: r.top + n.pos[1] * v.s + v.ty + 2 })
  // once this press's own click is over, which would close it again
  setTimeout(() => menuEl.value?.show(at), 0)
}
let hoverEnter: StateNode | null = null
function setHoverEnter(n: StateNode | null): void {
  if (n === hoverEnter) return
  if (hoverEnter) hoverEnter.hoverEnter = false
  hoverEnter = n
  if (n) n.hoverEnter = true
  dirty()
}
function hover(e: PointerEvent): void {
  if (atL2()) return hover2(e)
  if (!g || !lgc || tween || busy || fold.busy() || nodeFold.busy() || sliding) {
    setHoverEnter(null)
    setHoverBadge(null)
    setHoverCode(null)
    return hideTip()
  }
  const [gx, gy] = graphPoint(e)
  const r = cv.value!.getBoundingClientRect()
  const n = g.getNodeOnPos(gx, gy)
  const ent = n instanceof StateNode && n.enterHit(gx, gy) ? n : null
  setHoverEnter(ent)
  const bd = n instanceof StateNode && !ent && n.badge && n.badgeHit(gx, gy) ? n : null
  setHoverBadge(bd)
  if (overCode(n, gx, gy, e)) return
  if (ent || bd) {
    tip.text = ent ? t('canvas.enterTip') : badgeTip(bd!)
    tip.x = Math.max(4, Math.min(size.w - 220, e.clientX - r.left + 12))
    tip.y = e.clientY - r.top + 16
    tip.on = true
    return
  }
  if (n) {
    const v = getView()
    const b = L1.nodeRect(n)
    tip.text = nodeTip(n)
    tip.x = Math.max(4, Math.min(size.w - 220, b[0] * v.s + v.tx))
    tip.y = (b[1] + b[3]) * v.s + v.ty + 6
    if (tip.y > size.h - 60) tip.y = Math.max(4, (b[1] * v.s + v.ty) - 70)
    tip.on = true
    return
  }
  const l = L1.linkAt(g, gx, gy, getView().s)
  if (l) {
    tip.text = l.obs ? obsTip(l.obs) : l.edge.events.map((ev) => t('canvas.wireEv', { e: ev.id, a: ev.from, b: ev.to, n: ev.count })).join('\n')
    tip.x = Math.max(4, Math.min(size.w - 220, e.clientX - r.left + 12))
    tip.y = e.clientY - r.top + 14
    tip.on = true
    return
  }
  hideTip()
}

/** a ❗'s tip: one line per incident that followed the state, and where a click goes */
function badgeTip(n: StateNode): string {
  return n.incidents.map((x) => t('canvas.tipIncBadge', { n: x.seq, why: incidentWords(x, t, locale.value) + (x.back == null ? '' : ` · ${t('insp.recoveredAt', { n: x.back })}`) })).join('\n')
}

function nodeTip(n: LGraphNode): string {
  if (n instanceof StateNode) {
    const lines = [n.sid + (n.lit ? ` · ${t('canvas.tipCurrent')}` : '')]
    if (n.dwell !== null) lines.push(t('canvas.tipDwell', { d: formatDuration(n.dwell), p: Math.round(n.share * 100) }))
    lines.push(
      n.src === 'now'
        ? t('canvas.tipSrcLast', { n: n.fseq ?? '' })
        : n.src === 'prev' && n.prev
          ? t('canvas.tipSrcRec', { r: n.prev.run, n: n.prev.seq })
          : t('canvas.tipSrcNone'),
    )
    if (n.badge) lines.push(t(n.badge === 'bad' ? 'canvas.tipIncOpen' : 'canvas.tipIncOk'))
    if (n.anyTime) lines.push(t('canvas.tipAnyTime'))
    return lines.join('\n')
  }
  if (n instanceof LaneNode)
    return `${t('canvas.tipLane', { e: n.eid, lane: t(n.lane === 'global' ? 'canvas.laneGlobal' : 'canvas.laneUnknown') })}\n${n.verdictText ? `${n.verdictText} · ` : ''}${t('canvas.tipLaneCount', { n: n.count })}`
  // a reader of the values read every step: what it read is not in the record (the demo's tip)
  if (n instanceof PNode) return `${n.title}\n${n.line}${n.list === 'perceive' ? `\n${t('canvas.notLoggedTip')}` : ''}`
  return n.title
}

function hover2(e: PointerEvent): void {
  if (!g2 || tween || busy || fold.busy() || nodeFold.busy() || nodeAnim.size) {
    setHoverCode(null)
    return hideTip()
  }
  const [gx, gy] = graphPoint(e)
  const it = itemAt(gx, gy)
  if (overCode(it, gx, gy, e)) return
  if (!it) return hideTip()
  showTipFor(it)
}

// ---------------------------------------------------------------- keys (only while the canvas has focus)

function visibleOrder(): (LGraphNode | FoldGroup)[] {
  if (atL2()) return L2.tabOrder(g2!)
  return g ? g.order.filter((n) => !isHidden(n)) : []
}
function onKey(e: KeyboardEvent): void {
  if ((!g && !g2) || !lgc) return
  const ctrl = e.ctrlKey || e.metaKey
  if (e.key === ' ') space = true
  if (e.key === '.' && !ctrl) {
    e.preventDefault()
    fitSelOrAll()
  } else if (e.key === 'Tab' && !ctrl && !e.altKey) {
    if (tabMove(e.shiftKey ? -1 : 1, false)) e.preventDefault()
  } else if (e.key === 'Enter' && atL2()) {
    // level 2: Enter selects what Tab is on (a node also opens its preview)
    if (!focusNode) return
    e.preventDefault()
    l2p.click(focusNode, false)
  } else if (e.key === 'Enter') {
    e.preventDefault()
    const only = selectedNodes()
    if (focusNode && !(only.length === 1 && only[0] === focusNode)) {
      lgc.deselectAll()
      lgc.select(focusNode)
      picked = focusNode
      fromCanvas()
      layout.open()
      dirty()
      return
    }
    // Enter on the one selected state enters it; with several selected it says to pick one
    if (only.length > 1) return showToast(t('canvas.enterOne'), null)
    if (only.length === 1 && only[0] instanceof StateNode) store.enterState(only[0].sid)
  } else if (ctrl && e.key.toLowerCase() === 'a') {
    // litegraph selects everything on this key; report it once it has
    setTimeout(fromCanvas, 0)
  }
}
function onKeyUp(e: KeyboardEvent): void {
  if (e.key === ' ') space = false
}
/** `.` anywhere in the canvas area (its crumbs, its buttons), not only on the canvas: fit */
function onAreaKey(e: KeyboardEvent): void {
  const tg = e.target as HTMLElement | null
  if (e.key !== '.' || e.ctrlKey || e.metaKey || e.altKey || tg === cv.value || busy || (!g && !g2)) return
  if (tg && (tg.closest('input, textarea, select') || tg.isContentEditable)) return
  e.preventDefault()
  fitSelOrAll()
}
/** Tab: the next (or previous) item; past either end it lets the focus leave. `keep` leaves the
 * tooltip as it is (the canvas' own key hint when Tab has just come in). */
function tabMove(dir: 1 | -1, keep: boolean): boolean {
  const its = visibleOrder()
  const i = focusNode ? its.indexOf(focusNode) : -1
  const j = i < 0 ? (dir < 0 ? its.length - 1 : 0) : i + dir
  if (j < 0 || j >= its.length) {
    focusNode = null
    dirty()
    return false
  }
  focusNode = its[j]
  takeView()
  reveal(focusNode)
  if (!keep) showTipFor(focusNode)
  dirty()
  return true
}
/** which way Tab was going when the focus came in (0: it came by a press or a script) */
let tabDir: 0 | 1 | -1 = 0
const onTabWay = (e: KeyboardEvent) => {
  if (e.key === 'Tab') tabDir = e.shiftKey ? -1 : 1
}
const onAnyPress = () => {
  tabDir = 0
}
/** Focus from the keyboard: the canvas says its keys; come in by Tab, it lands on the first item
 * (Shift+Tab: the last) rather than on an empty canvas */
function onFocus(): void {
  const c = cv.value
  if (!c) return
  const d = tabDir
  tabDir = 0
  setTimeout(() => {
    if (document.activeElement !== c || !c.matches(':focus-visible')) return
    tip.text = t('canvas.canvasTip')
    tip.x = 12
    tip.y = 52
    tip.on = true
  }, 0)
  if (d && !busy) {
    focusNode = null
    setTimeout(() => {
      if (document.activeElement === c) tabMove(d, true)
    }, 50)
  }
}
function onBlur(): void {
  space = false
  if (tip.text === t('canvas.canvasTip')) hideTip()
  dirty()
}
function reveal(n: LGraphNode | FoldGroup): void {
  const v = target()
  const [dx, dy] = outBy(n)
  if (dx || dy) tweenTo({ s: v.s, tx: v.tx + dx, ty: v.ty + dy })
}
/** how far the view has to move for `n` to be in it; [0, 0]: it is */
function outBy(n: LGraphNode | FoldGroup, report = ins.flySpan): [number, number] {
  const v = target()
  // what the report takes of the canvas, pulled out over it next to the inspector
  const left = layout.dock === 'left' ? report : 0
  const right = size.w - (layout.dock === 'right' ? report : 0)
  const bottom = size.h - (layout.dock === 'bottom' ? report : 0)
  const r = itemRect(n)
  const x0 = r[0] * v.s + v.tx
  const y0 = r[1] * v.s + v.ty
  const x1 = x0 + r[2] * v.s
  const y1 = y0 + r[3] * v.s
  const m = 12
  let dx = 0
  let dy = 0
  if (x1 > right - m) dx = right - m - x1
  if (x0 + dx < left + m) dx = left + m - x0
  if (y1 > bottom - m) dy = bottom - m - y1
  if (y0 + dy < 48) dy = 48 - y0
  return Math.abs(dx) < 1 && Math.abs(dy) < 1 ? [0, 0] : [dx, dy]
}
/** what a pane must not cover: what is selected, else on an incident's step the state that carries it
 * (its ❗ was pressed, or the timeline brought the author there) */
const picks = (): LGraphNode | FoldGroup | undefined => {
  const ns = selItems()
  if (ns.length) return picked && ns.includes(picked) ? picked : ns[0]
  const seq = run.steps[run.index]?.seq
  return g && !atL2() ? L1.statesOf(g).find((n) => !isHidden(n) && n.incidents.some((x) => x.seq === seq)) : undefined
}
/** a view by the screen rather than by the canvas' left edge, and back */
const byScreen = (v: View, way: 1 | -1 = 1): View => ({ s: v.s, tx: v.tx + way * (lastLeft ?? 0), ty: v.ty })
/** asked for while a resize's refit was due: done after it, or the pan would pass for the author's
 * own and the view would never be fitted again */
let uncoverDue = false
/** that thing is brought back from under a pane; the view it was in is kept, to be given back */
function uncover(): void {
  if (!layout.inspectorOpen || busy || !lgc) return
  if (refitDue || refitPlaying) return void (uncoverDue = true)
  const it = picks()
  if (!it) return
  const before = byScreen(target())
  reveal(it)
  const after = byScreen(target())
  if (near(before, after)) return
  const key = levelKey(at)
  const by = ins.flySpan ? 'report' : 'inspector'
  const last = loans.at(-1)
  // moved by the author since: this is the view to come back to
  if (last && (last.key !== key || !near(before, last.at))) loans = []
  if (loans.at(-1)?.by === by) loans.at(-1)!.at = after
  else loans.push({ by, key, back: before, at: after })
}
/** once a size being dragged rests, if the thing was in view until then */
function uncoverSoon(): void {
  clearTimeout(coverTimer)
  coverTimer = setTimeout(() => {
    coverTimer = undefined
    uncover()
  }, 200)
}
/** the report or the inspector goes: the view goes back where it was before that pan, with the pane's
 * own motion - unless the author moved it since, or is on another level */
function giveBack(by: Loan['by']): void {
  clearTimeout(coverTimer)
  coverTimer = undefined
  const last = loans.at(-1)
  if (!last || (by === 'report' && last.by !== 'report')) return
  const to = by === 'report' ? last.back : loans[0].back
  const mine = last.key !== levelKey(at) || !near(byScreen(target()), last.at)
  loans = by === 'report' && !mine ? loans.slice(0, -1) : []
  if (mine || !lgc || busy) return
  tweenTo(byScreen(to, -1))
  giving = tween
}
function showTipFor(n: LGraphNode | FoldGroup): void {
  const v = target()
  const b = n instanceof FoldGroup ? [n.pos[0], n.pos[1], n.size[0], TH()] : L1.nodeRect(n)
  tip.text = n instanceof FoldGroup ? n.title : nodeTip(n)
  tip.x = Math.max(4, Math.min(size.w - 220, b[0] * v.s + v.tx))
  tip.y = Math.min(size.h - 60, (b[1] + b[3]) * v.s + v.ty + 6)
  tip.on = true
}

// ---------------------------------------------------------------- level 2: dragged places

/** A level-2 drag lifts what it carries (a node, or a group's members): a deeper shadow, drawn on
 * top of the others; the release sets it down. */
function liftL2(session: MoveSession, on: boolean): void {
  if (!g2) return
  for (const n of liftedNodes(session)) {
    n.lifted = on
    if (on) lgc?.bringToFront(n)
  }
  dirty()
}
/** Keep level 2's offsets for its state (panel layout, never the script). */
function saveL2(): void {
  if (!g2) return
  // whole units, as kept: the place does not shift when the state is entered again
  for (const [k, v] of g2.off) g2.off.set(k, [Math.round(v[0]), Math.round(v[1])])
  L2.relayout(g2)
  store.saveL2Offsets(scn(), g2.sid, Object.fromEntries(g2.off))
  syncReset()
}
/** what ⋯ › Reset layout offers, after level 2's offsets changed or a level was shown */
function syncReset(): void {
  resetFor.value = atL2() ? (l2Moved() ? 'some' : 'none') : 'l1'
}

/** something on level 2 stands away from the automatic layout */
const l2Moved = () => !!g2 && atL2() && [...g2.off.values()].some((v) => Math.round(v[0]) !== 0 || Math.round(v[1]) !== 0)

/** ⋯ › Reset layout on level 2: this level's moves slide back to the automatic layout (the script
 * never changed); the toast can undo it. */
function resetL2(): void {
  const gg = g2
  if (!gg || !atL2() || busy || sliding || !l2Moved()) return
  const id = scn()
  const old = store.resetL2Layout(id, gg.sid)
  slideL2(new Map())
  showToast(t('canvas.layoutReset'), () => {
    if (g2 === gg && atL2()) slideL2(new Map(Object.entries(old)))
    else store.saveL2Offsets(id, gg.sid, old)
  })
}

/** how long level 2's places take to slide back (a reset, its undo, a refused reorder) */
const SLIDE2_MS = 200
/** Level 2's offsets slide to `to` (everything follows: frames, wires, the groups below). `to` is
 * kept at once: the slide is only the picture, so leaving the level mid-slide loses nothing. */
function slideL2(to: Map<string, L2.Off>, done?: () => void): void {
  const gg = g2
  if (!gg) return
  store.saveL2Offsets(scn(), gg.sid, Object.fromEntries(to))
  const from = new Map(gg.off)
  const keys = [...new Set([...from.keys(), ...to.keys()])]
  const ms = scaled(SLIDE2_MS)
  const t0 = performance.now()
  sliding = true
  const frame = () => {
    if (g2 !== gg) {
      sliding = false
      return
    }
    const k = ms > 0 ? Math.min(1, (performance.now() - t0) / ms) : 1
    const e = easeOut(k)
    for (const key of keys) {
      const a = from.get(key) ?? [0, 0]
      const b = to.get(key) ?? [0, 0]
      gg.off.set(key, [a[0] + (b[0] - a[0]) * e, a[1] + (b[1] - a[1]) * e])
    }
    if (k >= 1) {
      gg.off = new Map(to)
      sliding = false
    }
    L2.relayout(gg)
    dirty()
    if (k < 1) requestAnimationFrame(frame)
    else {
      saveL2()
      done?.()
    }
  }
  requestAnimationFrame(frame)
}

// ---------------------------------------------------------------- reset layout

function slide(nodes: LGraphNode[], from: { pos: number[]; size: number[] }[], to: { pos: number[]; size: number[] }[], done: () => void): void {
  const ms = viewMs()
  const t0 = performance.now()
  sliding = true
  const frame = () => {
    const k = ms > 0 ? Math.min(1, (performance.now() - t0) / ms) : 1
    const e = easeOut(k)
    nodes.forEach((n, i) => {
      n.pos = [from[i].pos[0] + (to[i].pos[0] - from[i].pos[0]) * e, from[i].pos[1] + (to[i].pos[1] - from[i].pos[1]) * e]
      n.size = [from[i].size[0] + (to[i].size[0] - from[i].size[0]) * e, from[i].size[1] + (to[i].size[1] - from[i].size[1]) * e]
    })
    dirty()
    if (k < 1) requestAnimationFrame(frame)
    else {
      sliding = false
      done()
    }
  }
  requestAnimationFrame(frame)
}
const snapshot = (ns: LGraphNode[]) => ns.map((n) => ({ pos: [n.pos[0], n.pos[1]], size: [n.size[0], n.size[1]] }))

/** ⋯ › Reset layout: moved and resized nodes slide back to the automatic layout and the view
 * fits; folds and the selection stay; the toast can undo it. */
function resetLayout(): void {
  if (atL2()) return resetL2()
  if (!g || sliding || busy) return
  const id = scn()
  const graph = g
  const ns = [...graph._nodes]
  const from = snapshot(ns)
  const opens = ns.map((n) => (n instanceof StateNode || n instanceof LaneNode ? n.openSize() : [n.size[0], n.size[1]]))
  const userPos = new Set(graph.userPos)
  const userSize = new Set(graph.userSize)
  const okOver = new Set(graph.okOver)
  // the column order and where the groups went: a reset chooses them again, its undo puts them back
  const cols = graph.cols.map((c) => [...c])
  const place = graph.place
  const placedAt = graph.placedAt
  for (const k of okOver) store.setFold(id, `o:${k}`, null)
  const old = store.resetLayout(id)
  L1.forgetPlaces(graph)
  // laid out afresh, for the canvas as it is now
  graph.view = { ...size }
  // the fit may grow the titles and so lay out again: take the places after it
  const view = fitTarget(() => L1.contentBox(graph))
  const to = snapshot(ns)
  slide(ns, from, to, () => {
    L1.relayout(graph)
    L1.routeLinks(graph)
  })
  tweenTo(view)
  lastFit = { key: levelKey(at), v: view }
  showToast(t('canvas.layoutReset'), () => {
    store.restoreLayout(id, old)
    const cur = snapshot(ns)
    for (const n of userPos) graph.userPos.add(n)
    for (const n of userSize) graph.userSize.add(n)
    graph.cols = cols
    graph.place = place
    graph.placedAt = placedAt
    for (const k of okOver) {
      graph.okOver.add(k)
      store.setFold(id, `o:${k}`, true)
    }
    // a collapsed node unfolds to the size it had before the reset, not the automatic one
    ns.forEach((n, i) => {
      if ((n instanceof StateNode || n instanceof LaneNode) && n.ck > 0) n.setOpenSize(opens[i][0], opens[i][1])
    })
    slide(ns, cur, from, () => {
      L1.relayout(graph)
      L1.routeLinks(graph)
    })
  })
}
/** the canvas' notices (a layout reset and its undo, a refusal) go on the panel's one stack of toasts */
function showToast(text: string, fn: (() => void) | null, label = ''): void {
  toasts.show(text, fn ? { undo: fn, label } : {})
}
// a sentence from elsewhere in the panel (the event log's F8 going round, for one)
watch(
  () => store.notice,
  (n) => {
    if (n) showToast(n.text, null)
  },
)

// ---------------------------------------------------------------- minimap

const MW = 180
const MH = 120
let miniCalc: { k: number; ox: number; oy: number } | null = null
let miniHold: { off: [number, number] } | null = null
function calcMini() {
  const b = curBox()
  const v = getView()
  const vr = [-v.tx / v.s, -v.ty / v.s, size.w / v.s, size.h / v.s]
  const x0 = Math.min(b[0], vr[0])
  const y0 = Math.min(b[1], vr[1])
  const x1 = Math.max(b[0] + b[2], vr[0] + vr[2])
  const y1 = Math.max(b[1] + b[3], vr[1] + vr[3])
  const k = Math.min((MW - 12) / (x1 - x0), (MH - 12) / (y1 - y0))
  return { k, ox: (MW - (x1 - x0) * k) / 2 - x0 * k, oy: (MH - (y1 - y0) * k) / 2 - y0 * k }
}
function drawMini(): void {
  const m = miniEl.value
  const gr = atL2() ? g2 : g
  if (!m || !gr) return
  const d = devicePixelRatio || 1
  if (m.width !== MW * d) {
    m.width = MW * d
    m.height = MH * d
  }
  const ctx = m.getContext('2d')
  if (!ctx) return
  ctx.setTransform(d, 0, 0, d, 0, 0)
  const P = env.pal
  ctx.fillStyle = P.bg
  ctx.fillRect(0, 0, MW, MH)
  // the map does not rescale while its box is held
  if (!miniHold || !miniCalc) miniCalc = calcMini()
  const { k, ox, oy } = miniCalc
  ctx.strokeStyle = P.group
  ctx.lineWidth = 1
  for (const x of curGroups().filter(groupShown)) ctx.strokeRect(x.pos[0] * k + ox, x.pos[1] * k + oy, x.size[0] * k, x.size[1] * k)
  for (const n of gr._nodes) {
    if (isHidden(n)) continue
    const r = L1.nodeRect(n)
    ctx.fillStyle = (n as StateNode | PNode).lit ? P.ok : n.color || P.chip
    ctx.fillRect(r[0] * k + ox, r[1] * k + oy, Math.max(2, r[2] * k), Math.max(2, r[3] * k))
  }
  const v = getView()
  ctx.strokeStyle = P.sel
  ctx.lineWidth = 1.5
  ctx.strokeRect((-v.tx / v.s) * k + ox, (-v.ty / v.s) * k + oy, (size.w / v.s) * k, (size.h / v.s) * k)
}
function miniPoint(e: PointerEvent): [number, number] {
  const r = miniEl.value!.getBoundingClientRect()
  return [Math.max(0, Math.min(MW, e.clientX - r.left)), Math.max(0, Math.min(MH, e.clientY - r.top))]
}
function miniDown(e: PointerEvent): void {
  if ((!g && !g2) || busy || e.button !== 0) return
  e.preventDefault()
  takeView()
  stopTween()
  miniCalc = calcMini()
  const q = miniCalc
  const v = getView()
  const [px, py] = miniPoint(e)
  const gx = (px - q.ox) / q.k
  const gy = (py - q.oy) / q.k
  const cx = (size.w / 2 - v.tx) / v.s
  const cy = (size.h / 2 - v.ty) / v.s
  const inside = Math.abs(gx - cx) <= size.w / 2 / v.s && Math.abs(gy - cy) <= size.h / 2 / v.s
  miniHold = { off: inside ? [cx - gx, cy - gy] : [0, 0] }
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  if (!inside) miniMove(e)
}
function miniMove(e: PointerEvent): void {
  if (!miniHold || !miniCalc) return
  const q = miniCalc
  const [px, py] = miniPoint(e)
  const gx = (px - q.ox) / q.k + miniHold.off[0]
  const gy = (py - q.oy) / q.k + miniHold.off[1]
  const v = getView()
  setView({ s: v.s, tx: size.w / 2 - gx * v.s, ty: size.h / 2 - gy * v.s })
}
function miniUp(): void {
  miniHold = null
  dirty()
}

// ---------------------------------------------------------------- right-click menu

let menuFor: { item: LGraphNode | FoldGroup | null } = { item: null }
async function onContextMenu(e: MouseEvent): Promise<void> {
  if (e.target !== cv.value) return
  e.preventDefault()
  e.stopPropagation()
  if (busy || !lgc || (!g && !g2)) return
  hideTip()
  controls.value?.close()
  const [gx, gy] = graphPoint(e)
  let it: LGraphNode | FoldGroup | null = itemAt(gx, gy)
  if (!it && !atL2() && g)
    it = g.groups1.find((x) => gx >= x.pos[0] && gx <= x.pos[0] + x.size[0] && gy >= x.pos[1] && gy <= x.pos[1] + TH()) ?? null
  // what was right-clicked is selected first (the inspector follows)
  if (it && !(it instanceof FoldGroup && !atL2()) && !lgc.selectedItems.has(it)) {
    lgc.deselectAll()
    lgc.select(it)
    picked = it
    fromCanvas()
    dirty()
  }
  const target: MenuTarget =
    it instanceof StateNode ? 'state' : it instanceof LaneNode ? 'lane' : it instanceof PNode ? 'node' : it instanceof FoldGroup ? 'group' : 'empty'
  menuFor = { item: it }
  menuEntries.value = canvasMenu({
    level: atL2() ? 2 : 1,
    target,
    minimap: store.minimap,
    folded: it instanceof FoldGroup ? it.fold : undefined,
    collapsed: it instanceof StateNode || it instanceof LaneNode ? it.folded : undefined,
    evaluated: it instanceof PNode ? it.auto && it.hasPreview() : undefined,
    expanded: it instanceof PNode ? it.manual : undefined,
    moved: atL2() ? l2Moved() : undefined,
    codes: env.code && (it instanceof StateNode || it instanceof LaneNode || it instanceof PNode) ? it.codes : undefined,
  })
  await nextTick()
  menuEl.value?.show(e)
}
function onMenuPick(id: string): void {
  const it = menuFor.item
  if (id.startsWith('code:')) void code.openNode(id.slice('code:'.length))
  else if (id === 'enter' && it instanceof StateNode) store.enterState(it.sid)
  else if (id === 'fit') fitByHand()
  else if (id === 'back') store.leave()
  else if (id === 'reset') resetLayout()
  else if (id === 'minimap') store.minimap = !store.minimap
  else if (id === 'fold' && it instanceof FoldGroup) {
    byHand = true
    fold.toggle(it)
  }
  else if (id === 'collapse' && (it instanceof StateNode || it instanceof LaneNode)) toggleNode(it)
  else if (id === 'foldAll' || id === 'unfoldAll') {
    const want = id === 'foldAll'
    for (const gr of curGroups()) if (gr.fold !== want) fold.toggle(gr)
  }
  else if (id === 'preview' && it instanceof PNode) {
    it.manual = !it.manual
    animateNodes(true)
  }
}

// ---------------------------------------------------------------- setup

/** The canvas has a new size it has not taken yet: the ResizeObserver says so only a frame or more
 * later, much more on a slow computer, and what is on screen until then is for the old size. */
function sizeDue(): boolean {
  const r = root.value?.getBoundingClientRect()
  return !!r && (Math.max(1, Math.round(r.width)) !== size.w || Math.max(1, Math.round(r.height)) !== size.h)
}

function resize(): void {
  const el = root.value
  const c = cv.value
  if (!el || !c || !lgc) return
  const r = el.getBoundingClientRect()
  const d = devicePixelRatio || 1
  const w = Math.max(1, Math.round(r.width))
  const h = Math.max(1, Math.round(r.height))
  if (c.width !== Math.round(w * d) || c.height !== Math.round(h * d)) {
    c.width = Math.round(w * d)
    c.height = Math.round(h * d)
    c.style.width = `${w}px`
    c.style.height = `${h}px`
    c.getContext('2d')?.setTransform(d, 0, 0, d, 0, 0)
    lgc.bgcanvas.width = c.width
    lgc.bgcanvas.height = c.height
  }
  const resized = size.w !== w || size.h !== h
  const fitted = fittedNow()
  const win = { w: window.innerWidth, h: window.innerHeight }
  if (win.w !== lastWin.w || win.h !== lastWin.h) windowOn = true
  const byWindow = windowOn
  if (byWindow) windowSoon()
  lastWin = win
  if (shown && resized && !byWindow && !busy && layout.inspectorOpen) {
    // (asked before the new size is taken: was it in view until now?)
    const it = picks()
    if (coverTimer !== undefined || (it && !outBy(it).some(Boolean))) uncoverSoon()
  }
  size = { w, h }
  // level 1 takes the picture height and the group places the window's size asks for (the demo's);
  // a pane never lays it out again, so nodes stay where the author knows them
  if (g && resized && (byWindow || !shown) && w >= 60 && h >= 60 && !busy && !sliding && L1.adapt(g, w, h) && !atL2()) L1.routeLinks(g)
  // the first fit waits for room; after that the window's resize fits again a view the author
  // has not moved, and keeps one they have; a pane's leaves every view where it is. A canvas whose
  // left edge moved (an inspector docked left) keeps what it shows where it was on screen
  if (!shown && g && w >= 60 && h >= 60) {
    fitAll(false)
    shown = true
  } else if (shown && resized && busy && byWindow) {
    // the level is changing: its view was worked out for the old size, so it is fitted after
    sizeMissed = true
  } else if (shown && resized && fitted && byWindow) {
    refitSoon()
  } else if (shown && lastLeft !== null && Math.abs(r.left - lastLeft) >= 1 && (!fitted || !byWindow) && (!tween || tween === giving)) {
    const by = (v: View): View => ({ s: v.s, tx: v.tx - (r.left - lastLeft!), ty: v.ty })
    if (tween) Object.assign(tween, { from: by(tween.from), to: by(tween.to) })
    if (lastFit?.key === levelKey(at)) lastFit.v = by(lastFit.v)
    setView(by(getView()))
  }
  lastLeft = r.left
  lgc.draw(true, true)
}

/** the window was resized while the level changed */
let sizeMissed = false
/** An untouched view is fitted again once the window's resize is over. What is placed against the
 * marks (the composer) waits for it and moves once, after it. */
function refitSoon(): void {
  if (!fittedNow()) return
  refitDue = true
  store.refitStart()
  windowSoon()
}
function windowSoon(): void {
  clearTimeout(refitTimer)
  refitTimer = setTimeout(windowRest, 260)
}
/** a pane beside the canvas is on its way to another size */
function panesMoving(): boolean {
  const work = root.value?.closest('.work')
  return [...(work?.children ?? []), ...(work?.parentElement?.children ?? [])].some((el) =>
    el.getAnimations?.().some((a) => a.playState === 'running' && Number.isFinite(Number(a.effect?.getComputedTiming().endTime))),
  )
}
/** The window's resize is over once everything that follows from it rests; until then, look again. */
function windowRest(): void {
  if (busy || sliding || sizeDue() || panesMoving()) {
    refitTimer = setTimeout(windowRest, 60)
    return
  }
  windowOn = false
  // (a resize during a level change or a slide could not lay level 1 out)
  if (g && size.w >= 60 && size.h >= 60 && L1.adapt(g, size.w, size.h) && !atL2()) {
    L1.routeLinks(g)
    dirty()
  }
  if (!refitDue) return
  refitDue = false
  if (!fittedNow()) return refitDone()
  // the fit it had, again: level 2 entered on a group frames that group
  const f = lastFit
  if (f?.again) {
    const to = f.again()
    lastFit = { ...f, v: to }
    tweenTo(to)
  } else fitAll(true)
  if (tween) {
    refitPlaying = true
    tween.done = () => {
      refitPlaying = false
      refitDone()
    }
  } else refitDone()
}
/** a resize's refit is playing (its view moving) */
let refitPlaying = false
/** a resize's refit is over (played, stopped, or not needed after all); one due again waits on */
function refitDone(): void {
  if (refitDue || refitPlaying) return
  store.refitEnd()
  if (!uncoverDue) return
  uncoverDue = false
  uncover()
}
let winGuard: ReturnType<typeof setTimeout> | undefined
/** The window resized: an untouched view is about to be fitted again. Said here, in the window's own
 * resize event, as the canvas' size reaches it only a frame or so later (its ResizeObserver) and
 * what is placed against the marks must not place before then; if no refit follows, the wait ends. */
function winResized(): void {
  if (!shown || busy || !fittedNow()) return
  store.refitStart()
  clearTimeout(winGuard)
  winGuard = setTimeout(winWaited, 120)
}
function winWaited(): void {
  if (sizeDue()) winGuard = setTimeout(winWaited, 60)
  else refitDone()
}

let ro: ResizeObserver | undefined
let mo: MutationObserver | undefined
let offSnapshot: (() => void) | undefined

onMounted(() => {
  setupLiteGraph()
  env.t = (k, a) => t(k, a ?? {})
  // a frame given up on: its state falls back to its recorded frame
  const cache = imageCache(dirty, () => {
    if (g && !atL2() && !busy) step()
    dirty()
  })
  env.img = cache.img
  env.failed = cache.failed
  env.online = () => conn.state !== 'offline'
  env.pal = readPalette()
  env.code = codeMarks()
  LiteGraph.NODE_BOX_OUTLINE_COLOR = env.pal.sel
  const c = cv.value!
  const lc = new LGraphCanvas(c, new LGraph(), {})
  lgc = lc
  Object.assign(lc, {
    allow_searchbox: false,
    show_info: false,
    render_canvas_border: false,
    render_shadows: false,
    render_connection_arrows: false,
    render_link_tooltip: false,
    render_connections_border: false,
    allow_reconnect_links: false,
    clear_background: true,
    zoom_speed: 1.12,
    low_quality_zoom_threshold: 0.1,
  })
  lc.ds.min_scale = MIN_SCALE
  lc.ds.max_scale = MAX_SCALE
  // a view: nothing here edits the graph
  lc.deleteSelected = () => {}
  lc.copyToClipboard = () => {}
  lc.pasteFromClipboard = () => {}
  // litegraph's own key handler (capture, on the canvas) deletes on Delete / Backspace and copies
  // on Ctrl+C, then stops the key, so the panel's (useViewOnlyKeys, on the window) never saw it.
  // These keys edit nothing here: litegraph is not given them and the panel answers them. (Its
  // handler was bound at construction, so it is swapped on the canvas, not on `lc`.)
  const lgKey = lc._key_callback
  if (lgKey) {
    c.removeEventListener('keydown', lgKey, true)
    lc._key_callback = (e: KeyboardEvent) => {
      if (!litegraphKey(e)) return
      lgKey.call(lc, e)
    }
    c.addEventListener('keydown', lc._key_callback, true)
  }
  lc.showSearchBox = (() => null) as never
  lc.showLinkMenu = () => false
  // the right-click menu is the panel's own (onContextMenu)
  lc.processContextMenu = () => {}
  lc.onRenderBackground = (_c, ctx) => drawBg(ctx)
  lc.onRender = (_c, ctx) => onFrame(ctx)
  lc.onDrawForeground = (ctx) => drawOverlay(ctx)
  lc.onSelectionChange = () => fromCanvas()
  // members of a folding group fade out with it; an unreached state is drawn faint
  const base = LGraphCanvas.prototype.drawNode
  lc.drawNode = function (node: LGraphNode, ctx: CanvasRenderingContext2D) {
    // gone before its group's box starts to shrink (foldPhase), back only once it has grown
    const f = fadeOf(node)
    if (f >= 1) return
    const a = (1 - f) * ((node as StateNode).faint ? 0.6 : 1)
    this.editor_alpha = a
    try {
      base.call(this, node, ctx)
    } finally {
      this.editor_alpha = 1
    }
  }
  // a node's edge as the board renders it: a faint 1 device px line just outside the shape, then
  // the soft shadow, which litegraph's fill of the shape casts and clears right after, so it
  // falls under the shape only, title band included
  const baseShape = LGraphCanvas.prototype.drawNodeShape
  lc.drawNodeShape = function (node, ctx, ...rest) {
    nodeEdge(node as never, ctx)
    castShadow(node as never, ctx)
    return baseShape.call(this, node, ctx, ...rest)
  }
  const el = root.value!
  el.addEventListener('pointerdown', onDownCapture, true)
  el.addEventListener('wheel', onWheelCapture, { capture: true, passive: false })
  el.addEventListener('keydown', onKeyCapture, true)
  el.addEventListener('keydown', onAreaKey)
  el.addEventListener('contextmenu', onContextMenu, true)
  c.addEventListener('pointermove', onMove)
  c.addEventListener('pointerleave', () => {
    hideTip()
    setHoverBadge(null)
    setHoverCode(null)
  })
  c.addEventListener('pointerdown', pressedNow, true)
  c.addEventListener('pointerup', pressedNow, true)
  c.addEventListener('dblclick', onDblclick)
  c.addEventListener('keydown', onKey)
  c.addEventListener('blur', onBlur)
  c.addEventListener('focus', onFocus)
  window.addEventListener('keydown', onTabWay, true)
  window.addEventListener('pointerdown', onAnyPress, true)
  window.addEventListener('keyup', onKeyUp)
  window.addEventListener('keydown', onWinKey)
  window.addEventListener('keydown', onShiftKey)
  window.addEventListener('keyup', onShiftKey)
  window.addEventListener('blur', forgetShifts)
  document.addEventListener('visibilitychange', forgetShifts)
  window.addEventListener('pointerup', onUpCapture, true)
  window.addEventListener('pointercancel', onCancel, true)
  ro = new ResizeObserver(resize)
  window.addEventListener('resize', winResized)
  ro.observe(el)
  mo = new MutationObserver(paint)
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
  resize()
  if (run.doc) rebuild(run.doc)
  // back online: frames that could not load are asked again
  // what is still loading says offline while the daemon is away (and … again once it is back)
  watch(
    () => conn.state,
    () => {
      if (atL2() && !busy) step2()
      dirty()
    },
  )
  offSnapshot = conn.on('snapshot', () => {
    if (run.doc) frames.want(run.doc.scenario.id)
    // back online: a level-2 step whose record could not be fetched is asked again
    if (atL2() && !busy) step2()
  })

  if (new URLSearchParams(location.search).get('e2e') === '1') {
    const w = window as unknown as { __plm?: Record<string, unknown> }
    w.__plm = { ...(w.__plm ?? {}), canvas: testHook() }
  }
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', winResized)
  l2Hold.drop()
  clearTimeout(refitTimer)
  clearTimeout(winGuard)
  clearTimeout(coverTimer)
  refitDue = false
  refitPlaying = false
  store.refitEnd()
  offSnapshot?.()
  lgc?.stopRendering()
  ro?.disconnect()
  mo?.disconnect()
  cancelAnimationFrame(raf)
  window.removeEventListener('keyup', onKeyUp)
  window.removeEventListener('keydown', onWinKey)
  window.removeEventListener('keydown', onTabWay, true)
  window.removeEventListener('pointerdown', onAnyPress, true)
  window.removeEventListener('keydown', onShiftKey)
  window.removeEventListener('keyup', onShiftKey)
  window.removeEventListener('blur', forgetShifts)
  document.removeEventListener('visibilitychange', forgetShifts)
  window.removeEventListener('pointerup', onUpCapture, true)
  window.removeEventListener('pointercancel', onCancel, true)
})

// what runs the scenario's own code is marked in its title, amber until it is trusted; a collapsed
// node makes room for it (before the graph of another scenario is made, which asks for that room)
watch(codeMarks, (v) => {
  env.code = v
  if (busy) return
  if (atL2()) anchored(() => g2 && L2.relayout(g2))
  else layL1()
  dirty()
})
watch(
  () => run.doc,
  (d) => {
    if (!lgc) return
    if (!d) {
      dropLevel2()
      g = null
      lgc.setGraph(new LGraph())
      return
    }
    if (!g || keyOf(d.scenario) !== structKey) rebuild(d)
    else if (atL2() && !busy && l2KeyOf(d) !== g2!.key) rebuild2(d)
    else step()
  },
)
watch(
  () => [run.index, run.steps.length, run.still !== null],
  () => step(),
)
watch(locale, reword)
watch(
  () => store.minimap,
  () => dirty(),
)
watch(
  () => store.level,
  (l) => goTo(l),
)
watch(
  () => store.refused,
  () => refuse(),
)

// ---------------------------------------------------------------- review

// the marks follow the review
watch([() => review.active, () => review.at, () => review.changes], () => dirty())

/** how long the view takes to reach a change (the ticket's 0.2 s) */
const REVIEW_MS = 200
const fromSaved = (v: { offset: [number, number]; scale: number }): View => ({ s: v.scale, tx: v.offset[0] * v.scale, ty: v.offset[1] * v.scale })
/** the item on screen a ref names */
/** what a feedback mark holds for an item: its ref, or for a fold group of level 1 a ref of its own */
const markRef = (it: LGraphNode | FoldGroup): SelRef | null =>
  refOf(it) ?? (it instanceof FoldGroup && !atL2() ? level1GroupRef(it.key) : null)
function itemOf(r: SelRef): LGraphNode | FoldGroup | null {
  const gr = atL2() ? g2 : g
  if (!gr) return null
  const k = refKey(r)
  return [...gr._nodes, ...curGroups()].find((n) => {
    const x = markRef(n)
    return !!x && refKey(x) === k
  }) ?? null
}
/** the view that frames one item in the middle, between 60 and 160 % (a group: its own view) */
function focusView(it: LGraphNode | FoldGroup | readonly number[]): View {
  if (it instanceof FoldGroup) return groupTarget(it)
  const frame = () => {
    const r = it instanceof LGraphNode ? itemRect(it) : it
    const s = clampScale(Math.max(0.6, Math.min(1.6, (size.w * 0.62) / r[2], (size.h * 0.6) / r[3])))
    return { s, tx: size.w / 2 - (r[0] + r[2] / 2) * s, ty: size.h / 2 - (r[1] + r[3] / 2) * s }
  }
  let v = frame()
  for (let i = 0; i < 4 && applyK(titleScale(v.s)); i++) v = frame()
  return v
}
/** Unfold what hides an item (its group, and on level 2 the section round it); true if any did. */
/** The inspector opening, or moving to another edge, may cover the node it shows: once it is out,
 * the view pans just enough to bring that node back; closing it gives the view back. */
watch(
  () => [layout.inspectorOpen, layout.dock] as const,
  ([open], [was]) => {
    if (!open) return giveBack('inspector')
    if (!was) loans = []
    revealDue = true
    setTimeout(() => {
      revealDue = false
      uncover()
    }, viewMs() + 60)
  },
)
/** The incident report pulled out over the canvas covers it as the inspector does: the same pan, with
 * its slide, and the same way back when it shuts. A press on the canvas that shuts it (it picks
 * something else) moves nothing under the pointer; that pan is given back with the inspector. */
watch(
  () => ins.flySpan,
  (now, was) => {
    if (!now) {
      if (performance.now() - pressedAt > 100) giveBack('report')
    } else if (!was) uncover()
    else {
      const it = picks()
      if (coverTimer !== undefined || (it && !outBy(it, was).some(Boolean))) uncoverSoon()
    }
  },
)
function reveal2(it: LGraphNode | FoldGroup): boolean {
  const own = it instanceof LGraphNode ? (it as StateNode | LaneNode | PNode).fg : it
  const closed = [own instanceof EventGroup ? own.outer : null, own].filter((x): x is FoldGroup => !!x && x.fold)
  for (const x of closed) {
    store.setFold(scn(), x.key, false)
    fold.set(x, false, true)
  }
  return closed.length > 0
}
/** a review takes the view where its changes are: afterwards level 2 follows, or not, as before it */
let freeBefore = false
watch(
  () => review.active,
  (on) => {
    if (on) freeBefore = free.value
    else free.value = freeBefore && atL2()
  },
)
/** What the review asks of the view, once any level change it started has played. */
watch(
  () => review.nav,
  (nv) => {
    if (!nv) return
    const act = (): void => {
      // a level change plays first (from one state into another it is two)
      if (busy || levelKey(at) !== levelKey(store.level)) {
        pending.push(act)
        return
      }
      if (review.nav !== nv || !lgc || size.w < 60) return
      if (nv.kind === 'fit') return fitByHand()
      if (nv.kind === 'focus') {
        if (!nv.ref) return
        takeView()
        sel.set([nv.ref], nv.ref)
        mirror(sel.items)
        const it = itemOf(nv.ref)
        if (!it) {
          // a new event is not on level 2 yet: its ghost is
          const k = refKey(nv.ref)
          const gh = ghosts().find((x) => refKey(x.ref) === k)
          if (gh) tweenTo(focusView(gh.box), scaled(REVIEW_MS))
          return
        }
        const go = () => {
          if (review.nav === nv) tweenTo(focusView(it), scaled(REVIEW_MS))
        }
        if (reveal2(it)) setTimeout(go, scaled(FOLD_MS) + 30)
        else go()
        return
      }
      // back where the author was: each level's view, the selection
      for (const k of Object.keys(store.views)) delete store.views[k]
      for (const [k, v] of Object.entries(nv.views)) store.views[k] = { offset: [v.offset[0], v.offset[1]], scale: v.scale }
      const saved = store.viewOf(at)
      if (saved) tweenTo(fromSaved(saved), scaled(REVIEW_MS))
      else fitAll(true)
      sel.set([...nv.items], nv.primary)
      mirror(sel.items)
    }
    // (the level watcher above has started any change of level by now)
    act()
  },
)

// ---------------------------------------------------------------- feedback marks

/** a thing's name as a mark shows it */
function markName(r: SelRef): string {
  return markLabel(r, t)
}
/** the canvas answers marks for its nodes and groups (litegraph's own hit tests), and says where a
 * marked one is on screen; a thing on another level, or out of view, is not on screen */
/** a marked wire's point is shown as a square this many screen px wide */
const WIRE_MARK_PX = 20
/** the wire mark `tg` names, on the level shown (its two ends' keys), or null */
function wireOf(tg: Extract<MarkTarget, { kind: 'wire' }>): boolean {
  if (atL2()) return !!g2?.links2.some((l) => `n:${l.a.ev}:${l.a.list}:${l.a.index}` === tg.a && `n:${l.b.ev}:${l.b.list}:${l.b.index}` === tg.b)
  return !!g?.links1.some((l) => l.route && l.edge.a === tg.a && l.edge.b === tg.b)
}
/** a node or group's whole client rect, though panned out of view, and the canvas it shows in; nothing
 * while the scenario's code is open over the canvas */
function markSeen(tg: MarkTarget): Seen | null {
  const c = code.shown ? null : cv.value
  if ((tg.kind !== 'node' && tg.kind !== 'area' && tg.kind !== 'wire') || !c || !lgc || busy) return null
  let b: readonly number[]
  if (tg.kind === 'wire') {
    // a wire is on the level it was marked on, while it is still drawn: a square on the point pressed
    if (tg.level !== levelKey(at) || !wireOf(tg)) return null
    const v = getView()
    const cr = c.getBoundingClientRect()
    const h = WIRE_MARK_PX / 2
    return {
      r: { x: cr.left + tg.at[0] * v.s + v.tx - h, y: cr.top + tg.at[1] * v.s + v.ty - h, width: WIRE_MARK_PX, height: WIRE_MARK_PX },
      clip: { x: cr.left, y: cr.top, width: cr.width, height: cr.height },
    }
  }
  if (tg.kind === 'area') {
    // an area is on the level it was drawn on
    if (tg.level !== levelKey(at)) return null
    b = tg.box
  } else {
    const it = itemOf(tg.ref)
    if (!it || (it instanceof LGraphNode && isHidden(it))) return null
    b = itemRect(it)
  }
  const v = getView()
  const cr = c.getBoundingClientRect()
  return {
    r: { x: cr.left + b[0] * v.s + v.tx, y: cr.top + b[1] * v.s + v.ty, width: b[2] * v.s, height: b[3] * v.s },
    clip: { x: cr.left, y: cr.top, width: cr.width, height: cr.height },
  }
}
const offMark = addSurface('canvas', {
  hit: (x, y) => {
    const c = cv.value
    if (!c || !lgc || document.elementFromPoint?.(x, y) !== c) return null
    const [gx, gy] = graphPoint({ clientX: x, clientY: y })
    const gr = atL2() ? g2 : g
    if (!gr) return null
    // the node there, else the wire there (within 5 px, the demo's 10 px stroke), else the
    // innermost group the level shows whose body holds the point (a group is marked anywhere in
    // it, as the demo does; the section and the values read every step too)
    const n = gr.getNodeOnPos(gx, gy)
    const s = getView().s
    const wire = atL2() ? (g2 ? wireAt2(g2, gx, gy, s) : null) : g ? wireAt1(g, gx, gy, s) : null
    const it = markItemAt(n && !isHidden(n) ? n : null, curGroups().filter(groupShown), gx, gy, wire)
    if (it && it === wire) return atL2() ? wireTarget2(wire as L2.Link2, at.kind === 'state' ? at.id : '', [gx, gy]) : wireTarget1(wire as L1.Link1, [gx, gy])
    const r = it ? markRef(it as Exclude<typeof it, typeof wire>) : null
    return r ? { kind: 'node', ref: r, name: markName(r) } : null
  },
  rect: (tg: MarkTarget): ClientRect | null => {
    const f = markSeen(tg)
    if (!f) return null
    const { r, clip: cr } = f as { r: ClientRect; clip: ClientRect }
    const x0 = Math.max(cr.x, r.x)
    const y0 = Math.max(cr.y, r.y)
    const x1 = Math.min(cr.x + cr.width, r.x + r.width)
    const y1 = Math.min(cr.y + cr.height, r.y + r.height)
    return x1 > x0 && y1 > y0 ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : null
  },
  full: (tg) => markSeen(tg),
  // a box dragged on the canvas is kept in graph units: it pans and zooms with the canvas
  boxed: (r) => {
    const c = cv.value
    if (!c || !lgc || busy) return null
    if (document.elementFromPoint?.(r.x + r.width / 2, r.y + r.height / 2) !== c) return null
    const [x0, y0] = graphPoint({ clientX: r.x, clientY: r.y })
    const [x1, y1] = graphPoint({ clientX: r.x + r.width, clientY: r.y + r.height })
    const q = (v: number) => Math.round(v * 10) / 10
    // what it surrounds (each node whose middle is inside it): the agent is told their addresses
    const gr = atL2() ? g2 : g
    const around: SelRef[] = []
    for (const n of gr?._nodes ?? []) {
      if (isHidden(n)) continue
      const [nx, ny, nw, nh] = itemRect(n)
      const cx = nx + nw / 2
      const cy = ny + nh / 2
      const r = cx >= x0 && cx <= x1 && cy >= y0 && cy <= y1 ? markRef(n) : null
      if (r) around.push(r)
    }
    return { kind: 'area', level: levelKey(at), box: [q(x0), q(y0), q(x1 - x0), q(y1 - y0)], ...(around.length ? { around } : {}) }
  },
  busy: () => busy,
})
onBeforeUnmount(offMark)

/** A marked thing under the composer the author placed: the view pans it out (the composer stays). */
watch(
  () => store.pan,
  (p) => {
    if (!p || !lgc) return
    takeView()
    const v = tween ? tween.to : getView()
    tweenTo({ s: v.s, tx: v.tx + p.dx, ty: v.ty + p.dy }, scaled(REVIEW_MS))
  },
)
/** A mark's goTo: once any level change has played, the selection is drawn and the view pans to the
 * thing (its folded group opened first). */
watch(
  () => store.reveal,
  (rv) => {
    if (!rv) return
    const act = (): void => {
      if (busy || levelKey(at) !== levelKey(store.level)) {
        pending.push(act)
        return
      }
      if (store.reveal !== rv || !lgc || size.w < 60) return
      takeView()
      // leaving a level selects the state left: the mark's place is what is selected
      sel.set([...rv.items], rv.primary)
      sel.showStep = rv.showStep
      mirror(sel.items)
      if (!rv.ref) {
        // an area on the canvas: the view pans (and zooms if needed) to it
        if (rv.box) tweenTo(focusView(rv.box), scaled(REVIEW_MS))
        return
      }
      const it = itemOf(rv.ref)
      if (!it) return
      const go = () => {
        if (store.reveal === rv) tweenTo(focusView(it), scaled(REVIEW_MS))
      }
      if (reveal2(it)) setTimeout(go, scaled(FOLD_MS) + 30)
      else go()
    }
    act()
  },
)

/** the off-state hint's jump: the next step the run is in this state */
function jumpOff(): void {
  if (off.jump >= 0) run.select(off.jump)
}
/** fit's tooltip: what it frames (level 2 with a group picked from ☰: that event), and what a selection or a double-click does */
const fitTip = computed(() => `${t(store.level.kind === 'state' && crumb.groups.some((x) => x.on) ? 'canvas.fit2' : 'canvas.fitAll')} · .\n${t('canvas.fitMore')}`)
/** ☰'s list: level 2's groups, the one picked (what fit frames) marked */
function crumbGroups(): void {
  const gg = g2
  if (!gg) return
  const focus = L2.pickedGroup(gg)
  crumb.groups = L2.jumpGroups(gg).map((gr) => ({ key: gr.key, title: gr.title, on: gr === focus }))
}
/** the current state's crumb: on level 2 it drops the group picked from ☰ and shows all of the level */
function crumbFit(): void {
  if (atL2() && g2) {
    g2.focus = null
    crumbGroups()
  }
  fitByHand()
}
/** ☰: the group picked becomes the one level 2 is about; it opens if it is folded and comes into view */
function jumpTo(key: string): void {
  const gr = g2?.groups2.find((x) => x.key === key)
  if (!gr) return
  g2!.focus = key
  takeView()
  crumbGroups()
  const go = () => {
    tweenTo(groupTarget(gr))
    if (scaled(GFLASH_MS) > 0) gflash = { gr, t0: performance.now() + viewMs() * 0.6 }
  }
  // a global event's group opens its section too
  const closed = [gr.outer, gr].filter((x): x is EventGroup | L2.AnySection => !!x && x.fold)
  for (const x of closed) {
    store.setFold(scn(), x.key, false)
    fold.set(x, false, true)
  }
  if (closed.length) setTimeout(go, scaled(FOLD_MS) + 30)
  else go()
}

/** `window.__plm.canvas`, only with `?e2e=1`: read the view and where things are on screen */
function testHook() {
  const client = (gx: number, gy: number) => {
    const r = cv.value!.getBoundingClientRect()
    const v = getView()
    return [r.left + gx * v.s + v.tx, r.top + gy * v.s + v.ty]
  }
  const keyOf = (n: LGraphNode) => (n instanceof PNode ? `n:${n.ev}:${n.list}:${n.index}` : L1.nodeKey(n))
  const find = (key: string) => (atL2() ? g2 : g)?._nodes.find((n) => keyOf(n) === key) ?? null
  /** the before → after lines level 2 draws under a marked thing */
  const baOf = (r: SelRef) =>
    atL2() ? beforeAfter(review.marksOn(r, true).map((i) => review.changes[i]), t('rv.none')).map((f) => `${f.label} ${f.before} → ${f.after}`) : []
  return {
    view: () => getView(),
    toGraph: (x: number, y: number) => graphPoint({ clientX: x, clientY: y }),
    toClient: client,
    /** a client point on the wire from `a` to `b` (level 1: two states; level 2: two node keys), a
     * quarter of the way along; null when it is not drawn */
    wirePoint: (a: string, b: string, t = 0.25) => {
      if (atL2()) {
        const l = g2?.links2.find((x) => keyOf(x.a) === a && keyOf(x.b) === b)
        if (!l) return null
        const e = L2.linkEnds(l)
        const p = L1.bezierAt(L2.wireRoute(e.p, e.q), t)
        return client(p[0], p[1])
      }
      const l = g?.links1.find((x) => x.edge.a === a && x.edge.b === b && x.route)
      if (!l) return null
      const p = L1.bezierAt(l.route!, t)
      return client(p[0], p[1])
    },
    nodeRect: (key: string) => {
      const n = find(key)
      if (!n) return null
      const r = L1.nodeRect(n)
      const [x, y] = client(r[0], r[1])
      const s = getView().s
      return { x, y, width: r[2] * s, height: r[3] * s, hidden: isHidden(n) }
    },
    /** Space is held (a press made now is a pan) */
    spaceHeld: () => spaceDown(),
    /** every node on screen, by key (to find empty space) */
    nodeKeys: () => (atL2() ? g2 : g)?._nodes.map(keyOf) ?? [],
    level: () => levelKey(at),
    /** the review marks drawn now: the ref each is on, and its label */
    marks: () =>
      markable()
        .filter(([, r]) => review.marksOn(r, atL2()).length)
        .map(([, r]) => ({ ref: refKey(r), mark: review.markFor(r, atL2()), now: review.marksOn(r, atL2()).includes(review.at), ghost: false, ba: baOf(r) }))
        .concat(ghosts().map((x) => ({ ref: refKey(x.ref), mark: 'new' as const, now: review.at === x.i, ghost: true, ba: [] }))),
    /** where a level-2 node's changes are drawn in place (the room kept under it), on screen */
    baRect: (key: string) => {
      const n = find(key)
      if (!(n instanceof PNode) || !g2) return null
      const room = g2.room.get(L2.offKey(n)) ?? 0
      if (!room) return null
      const [bx, by] = L2.baAt(g2, n)
      const [x, y] = client(bx, by)
      const s = getView().s
      return { x, y, width: n.size[0] * s, height: (room - L2.BA.pad) * s }
    },
    /** the run document, and replacing it (as a reload would) */
    doc: () => run.doc,
    setDoc: (d: UiRun) => {
      run.doc = d
    },
    groups: () => curGroups().map((x) => ({ key: x.key, eid: x instanceof EventGroup ? x.eid : null, title: x.title, folded: x.fold })),
    /** a state's ❗: its kind, whether it is lit, and its hit area on screen (null without one) */
    badge: (key: string) => {
      const n = find(key)
      const span = n instanceof StateNode && n.badge ? n.badgeSpan() : null
      if (!(n instanceof StateNode) || !span) return null
      const s = getView().s
      const [x, y] = client(span[0], n.pos[1] - TH())
      return { kind: n.badge, hover: n.hoverBadge, x, y, width: (span[1] - span[0]) * s, height: TH() * s }
    },
    /** the tip on screen: its text, or null */
    tipText: () => (tip.on ? tip.text : null),
    /** where a node's </> is on screen, or null when it has none */
    codeRect: (key: string) => {
      const n = find(key)
      const span = n instanceof StateNode || n instanceof LaneNode || n instanceof PNode ? codeSpan(n) : null
      if (!span) return null
      const [x, y] = client(span[0], n!.pos[1] - TH())
      const s = getView().s
      return { x, y, width: (span[1] - span[0]) * s, height: TH() * s }
    },
    /** where to click to enter a state: its |→ */
    enterPoint: (sid: string) => {
      const n = g && !atL2() ? L1.statesOf(g).find((x) => x.sid === sid) : null
      if (!n) return null
      return client(n.pos[0] + n.size[0] - n.enterW() / 2 - 2, n.pos[1] - TH() / 2)
    },
    /** a level-2 node's preview: how open (m), whether it ran, its line, and whether it has one to open */
    preview: (key: string) => {
      const n = find(key)
      return n instanceof PNode ? { m: n.m, evaluated: n.evaluated, line: n.line, has: n.hasPreview() } : null
    },
    groupTitle: (key: string) => {
      const gr = curGroups().find((x) => x.key === key)
      if (!gr) return null
      const [x, y] = client(gr.pos[0], gr.pos[1])
      const s = getView().s
      const ph = foldPhase(gr)
      return { x, y, width: gr.size[0] * s, height: TH() * s, folded: gr.fold, k: gr.k, fade: ph.fade, shrink: ph.shrink, fullHeight: gr.size[1] * s, hidden: !groupShown(gr) }
    },
    titlePx: (key: string) => {
      const n = find(key) as StateNode | LaneNode | null
      return n ? n.drawnFs * getView().s : 0
    },
    /** what Tab is on: a node's key or a group's key, null when nothing */
    focused: () => (focusNode instanceof LGraphNode ? keyOf(focusNode) : focusNode ? focusNode.key : null),
    /** the dwell drawn in a state's title ('' when there was no room for it) */
    dwellDrawn: (key: string) => (find(key) as StateNode | null)?.drawnDwell ?? null,
    arrowPx: (key: string) => {
      const gr = curGroups().find((x) => x.key === key)
      return gr ? gr.arrowW() * getView().s : 0
    },
    /** the groups litegraph has selected (event groups and the Any time section), by key */
    selectedGroups: () => (lgc ? [...lgc.selectedItems].filter((x): x is FoldGroup => x instanceof FoldGroup).map((x) => x.key) : []),
    canvasSelected: () =>
      lgc ? [...lgc.selectedItems].map((x) => (x instanceof LGraphNode ? refOf(x) : null)).filter((r): r is SelRef => !!r).map(refKey) : [],
    busy: () => busy || sizeDue() || refitDue || revealDue || !!tween || fold.busy() || nodeFold.busy() || sliding || nodeAnim.size > 0,
    /** the dot at the left of a node's title (it collapses or expands the node), on screen */
    dotPoint: (key: string) => {
      const n = find(key)
      return n ? client(n.pos[0] + 15, n.pos[1] - TH() / 2) : null
    },
    /** a node's collapse: 0 open .. 1 its title only, and whether litegraph draws it collapsed */
    collapse: (key: string) => {
      const n = find(key) as StateNode | LaneNode | PNode | null
      return n && 'ck' in n ? { ck: n.ck, folded: n.folded, collapsed: !!n.flags.collapsed } : null
    },
    /** the grid lines a drag lights now (what drawGuides draws) */
    guides: () => guides.map((x) => ({ ...x })),
    selected: () => sel.items.map(refKey),
    pos: (key: string) => {
      const n = find(key)
      return n ? [n.pos[0], n.pos[1]] : null
    },
    size: (key: string) => {
      const n = find(key)
      return n ? [n.size[0], n.size[1]] : null
    },
    /** the newest transition's lighting: its wire and how far it has drawn (0..1), null when none ran */
    /** ☰'s ring round the group it jumped to: its key and how far it has faded (0..1) */
    groupFlash: () => (gflash ? { key: gflash.gr.key, k: Math.max(0, Math.min(1, (performance.now() - gflash.t0) / GFLASH_MS)) } : null),
    flash: () => (flash ? { a: flash.link.edge.a, b: flash.link.edge.b, k: Math.min(1, (performance.now() - flash.t0) / flashMs()) } : null),
    /** level 2's wires: the nodes they join and their two ends, on screen */
    wires2: () =>
      (g2 && atL2() ? g2.links2 : []).map((l) => {
        const e = L2.linkEnds(l)
        return { a: keyOf(l.a), b: keyOf(l.b), p: client(...e.p), q: client(...e.q) }
      }),
    /** level 1's wires: their two ends and the middle (where the count sits), on screen */
    wires: () =>
      (g && !atL2() ? g.links1 : [])
        .filter((l) => l.route)
        .map((l) => ({ obs: !!l.obs, a: l.edge.a, b: l.edge.b, count: l.edge.count, sa: l.sa, sb: l.sb, ends: [client(...l.route![0]), client(...l.route![3])], mid: client(...L1.bezierAt(l.route!, 0.5)) })),
  }
}


</script>

<template>
  <div ref="root" class="gc">
    <!-- with nothing loaded the canvas has no crumbs and no controls; a scenario that cannot be read says so here -->
    <div v-if="!run.doc && run.error" class="gc-msg" data-testid="canvas-unreadable">
      <span v-tooltip.bottom="t('status.errTip')" class="gc-msg-in" tabindex="0">
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M8 1.5 15 14H1z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" /><path d="M8 6v3.5M8 11.5v.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" /></svg>
        <span>{{ t('canvas.errShort') }}</span>
      </span>
    </div>
    <!-- keyed: no scenario at all and the first one still empty are two states; one fades out, then the other in -->
    <Transition name="gc-empty" mode="out-in">
      <CanvasEmpty v-if="run.doc && !run.doc.scenario.states.length && !run.switching" key="empty" :scenario="run.doc.scenario.id" />
      <CanvasEmpty v-else-if="run.none" key="none" :scenario="null" />
    </Transition>
    <Breadcrumb
      v-if="run.doc"
      :scenario="run.doc?.scenario.id ?? null"
      :level="store.level"
      :step-ref="crumb.stepRef"
      :groups="crumb.groups"
      @up="store.leave()"
      @fit="crumbFit"
      @jump="jumpTo"
    />
    <CanvasControls
      v-if="run.doc"
      ref="controls"
      :zoom="readout ?? zoom"
      :minimap="store.minimap"
      :fit-tip="fitTip"
      :reset-off="resetFor === 'none'"
      :reset-tip="resetFor === 'l1' ? null : t(resetFor === 'some' ? 'canvas.resetL2Tip' : 'canvas.resetL2None')"
      @zoom-in="zoomBy(1.25)"
      @zoom-out="zoomBy(1 / 1.25)"
      @zoom100="zoom100"
      @fit="fitByHand"
      @reset="resetLayout"
      @minimap="store.minimap = !store.minimap"
    />
    <Transition name="gc-follow">
      <Button
        v-if="free && run.steps.length"
        v-tooltip.bottom="t('canvas.followTip')"
        class="gc-follow"
        data-testid="l2-follow"
        variant="outlined"
        severity="secondary"
        size="small"
        @click="followAgain"
      >
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M13.5 2.5 2.5 7l4.8 1.7L9 13.5z" /></svg>
        <span>{{ t('canvas.follow') }}</span>
      </Button>
    </Transition>
    <canvas ref="cv" class="gc-cv" tabindex="0" :aria-label="keyless(t('canvas.canvasTip'))" @dragstart.prevent />
    <canvas ref="shotEl" class="gc-shot" aria-hidden="true" />
    <Transition name="gc-toast">
      <div v-if="off.on" class="gc-off" role="status">
        <span>{{ off.text }}</span>
        <template v-if="off.jump >= 0">
          <span class="gc-off-dot" aria-hidden="true">·</span>
          <button type="button" @click="jumpOff">{{ off.label }}</button>
        </template>
      </div>
    </Transition>
    <CanvasMenu ref="menuEl" :entries="menuEntries" @pick="onMenuPick" @locked="refuse" @why="(m: string) => showToast(m, null)" />
    <Transition name="plm-tip">
      <div v-if="tip.on && !marks.picking && !marks.alt" class="gc-tip plm-tip" role="tooltip" :style="{ left: `${tip.x}px`, top: `${tip.y}px` }" v-html="keyHtml(tip.text)" />
    </Transition>
    <Transition name="gc-mini">
      <canvas
        v-show="store.minimap"
        ref="miniEl"
        class="gc-mini"
        data-mark="minimap"
        :data-mark-name="t('mk.minimap')"
        :style="{ width: `${MW}px`, height: `${MH}px` }"
        :aria-label="t('canvas.minimap')"
        @pointerdown="miniDown"
        @pointermove="miniMove"
        @pointerup="miniUp"
        @pointercancel="miniUp"
      />
    </Transition>
    <button
      v-for="m in markBtns"
      :key="m.key"
      v-tooltip.top="m.tip"
      type="button"
      class="gc-rvm"
      :class="{ now: m.now }"
      :style="{ left: `${m.x}px`, top: `${m.y}px` }"
      :data-ref="m.key"
      :aria-label="m.tip.replaceAll('\n', ' ')"
      @click="review.go(m.i)"
    >
      {{ m.text }}
    </button>
    <button
      v-if="review.active && review.corner.length"
      v-tooltip.top="t('rv.cornerTip')"
      type="button"
      class="gc-rvc"
      :class="{ now: review.corner.includes(review.at) }"
      :data-settings="cornerIsSettings(review.corner, review.changes)"
      @click="review.go(review.corner.includes(review.at) ? review.at : review.corner[0])"
    >
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
      <span>{{ review.cornerText }}</span>
    </button>
  </div>
</template>

<style scoped>
.gc-empty-enter-active,
.gc-empty-leave-active {
  transition: opacity var(--motion) var(--ease);
}
.gc-empty-enter-from,
.gc-empty-leave-to {
  opacity: 0;
}
.gc-msg {
  position: absolute;
  inset: 0;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  color: var(--danger);
  text-align: center;
  pointer-events: none;
}
.gc-msg-in {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  pointer-events: auto;
}
.gc {
  position: absolute;
  inset: 0;
  overflow: hidden;
  /* the corner tools follow the canvas' own width (CanvasControls) */
  container-type: inline-size;
}
.gc-cv {
  position: absolute;
  inset: 0;
  display: block;
  outline: none;
  touch-action: none;
}
.gc-cv:focus-visible {
  box-shadow: inset 0 0 0 2px color-mix(in srgb, var(--accent) 60%, transparent);
}
.gc-shot {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  display: none;
  pointer-events: none;
  z-index: 1;
  /* the level change moves it as a screen similarity: translate(x, y) scale(k) about the corner */
  transform-origin: 0 0;
}
/* under the corner tools, with their surface: nothing there moves when it comes or goes */
.gc :deep(.p-button.gc-follow) {
  position: absolute;
  top: 46px;
  right: 8px;
  z-index: 3;
  gap: 5px;
  height: 28px;
  padding: 0 10px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: color-mix(in srgb, var(--bg) 92%, transparent);
  color: var(--fg);
  box-shadow: 0 1px 4px rgb(0 0 0 / 0.08);
  font-size: 12px;
  font-weight: 400;
}
.gc :deep(.p-button.gc-follow:hover) {
  background: color-mix(in srgb, var(--fg) 8%, var(--bg));
}
.gc-follow svg {
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.4;
  stroke-linejoin: round;
}
.gc-follow-enter-active,
.gc-follow-leave-active {
  transition: opacity var(--motion) var(--ease);
}
.gc-follow-enter-from,
.gc-follow-leave-to {
  opacity: 0;
}
.gc-off {
  position: absolute;
  z-index: 4;
  left: 50%;
  bottom: 14px;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 6px;
  max-width: calc(100% - 24px);
  box-sizing: border-box;
  padding: 5px 10px;
  border-radius: 6px;
  background: var(--bg);
  border: 1px solid var(--border-strong);
  box-shadow: 0 2px 10px rgb(0 0 0 / 0.14);
  font-size: 12px;
  white-space: nowrap;
  overflow: hidden;
}
.gc-off span:first-child {
  overflow: hidden;
  text-overflow: ellipsis;
}
.gc-off-dot {
  color: var(--muted);
}
.gc-off button {
  border: 0;
  background: none;
  color: var(--accent);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
  padding: 2px 4px;
}
/* the look is the shared tip's (tip.css) */
.gc-tip {
  position: absolute;
  z-index: 4;
  max-width: min(320px, calc(100% - 8px));
}
/* review: the changes with no node (scenario settings) are marked in the bottom left corner */
/* a review mark's label, on the top right corner of its frame */
.gc-rvm {
  position: absolute;
  z-index: 2;
  transform: translate(calc(-100% + 2px), -50%);
  height: 18px;
  padding: 0 7px;
  border: 0;
  border-radius: 9px;
  background: var(--review);
  color: var(--bg);
  font: 600 10.5px/18px system-ui, sans-serif;
  white-space: nowrap;
  cursor: pointer;
}
.gc-rvm.now {
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--review) 30%, transparent);
}
.gc-rvm:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.gc-rvc {
  position: absolute;
  left: 8px;
  bottom: 8px;
  z-index: 3;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 26px;
  max-width: calc(100% - 16px);
  padding: 0 10px;
  border: 1px dashed var(--review);
  border-radius: 6px;
  background: var(--side);
  color: var(--fg);
  font: inherit;
  font-size: 12px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: pointer;
  transition: box-shadow var(--motion) var(--ease);
}
.gc-rvc.now {
  border-style: solid;
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--review) 25%, transparent);
}
.gc-rvc svg {
  width: 14px;
  height: 14px;
  flex: none;
  fill: none;
  stroke: var(--review);
  stroke-width: 2;
  stroke-linecap: round;
}
.gc-mini {
  position: absolute;
  right: 10px;
  bottom: 10px;
  z-index: 3;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  box-shadow: 0 2px 10px rgb(0 0 0 / 0.14);
  cursor: pointer;
  transform-origin: 100% 100%;
  touch-action: none;
}
.gc-mini-enter-active,
.gc-mini-leave-active {
  transition:
    transform var(--motion) var(--ease),
    opacity var(--motion) var(--ease);
}
.gc-mini-enter-from,
.gc-mini-leave-to {
  transform: scale(0.2);
  opacity: 0;
}
.gc-toast-enter-active,
.gc-toast-leave-active {
  transition:
    opacity var(--motion) var(--ease),
    transform var(--motion) var(--ease);
}
.gc-toast-enter-from,
.gc-toast-leave-to {
  opacity: 0;
  transform: translate(-50%, 8px);
}
</style>
