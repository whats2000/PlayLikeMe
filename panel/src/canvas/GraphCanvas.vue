<script setup lang="ts">
// The canvas host: one LGraphCanvas showing level 1. litegraph does the pointer work (wheel zoom
// at the pointer, pan on empty space or Space+drag, node drag, Ctrl/Shift+click, Ctrl+drag box
// select, Ctrl+A, corner resize); this host maps its selection and moves into the stores, snaps
// near grid lines, folds groups, draws the wires and animates the view.
import { onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { api } from '../api/client'
import type { UiRun, UiScenario } from '../api/contract'
import Breadcrumb from '../components/Breadcrumb.vue'
import CanvasControls from '../components/CanvasControls.vue'
import { formatDuration } from '../domain/timelineBands'
import { easeOut, fitView, GRID, lerpView, snapNear, titleScale, toGraph, zoomAbout, type View } from '../domain/viewport'
import { MAX_SCALE, MIN_SCALE } from '../domain/viewport'
import { useCanvas } from '../stores/canvas'
import { useConnection } from '../stores/connection'
import { useLayout } from '../stores/layout'
import { useRun } from '../stores/run'
import { refKey, useSelection, type Ref as SelRef } from '../stores/selection'
import { env, imageCache, readPalette } from './env'
import { autoFold, createGroupFold, FOLD_MS } from './groupFold'
import { createFramesLoader } from './stateFrames'
import * as L1 from './level1'
import { LGraph, LGraphCanvas, LGraphNode, LiteGraph, MONO, setupLiteGraph } from './lg'
import { FoldGroup } from './nodes/FoldGroup'
import { motionMs, scaled } from './motion'
import { rr } from './nodes/draw'
import { LaneNode } from './nodes/LaneNode'
import { STATE_MIN, StateNode } from './nodes/StateNode'

const { t } = useI18n()
const run = useRun()
const store = useCanvas()
const sel = useSelection()
const layout = useLayout()
const conn = useConnection()

const root = ref<HTMLDivElement | null>(null)
const cv = ref<HTMLCanvasElement | null>(null)
const miniEl = ref<HTMLCanvasElement | null>(null)
const controls = ref<InstanceType<typeof CanvasControls> | null>(null)
const zoom = ref(1)
const tip = reactive({ text: '', x: 0, y: 0, on: false })
const toast = reactive({ on: false, text: '' })
let undo: (() => void) | null = null
let toastTimer: ReturnType<typeof setTimeout> | undefined

let lgc: LGraphCanvas | null = null
let g: L1.Level1Graph | null = null
// the recorded frames of the scenario shown; a scenario switch starts from none
const frames = createFramesLoader((id) => api.stateFrames(id), () => step())
let structKey = ''
let size = { w: 0, h: 0 }
let shown = false
let tween: { from: View; to: View; t0: number; dur: number } | null = null
let raf = 0
let guides: { x?: number; y?: number }[] = []
let focusNode: LGraphNode | null = null
let space = false
let lastIndex = -1
let posSig = ''
let flash: { link: L1.Link1; fromA: boolean; t0: number } | null = null
let sliding = false

const TH = () => LiteGraph.NODE_TITLE_HEIGHT
const dirty = () => lgc?.setDirty(true, true)
const scn = () => run.doc?.scenario.id ?? ''

// ---------------------------------------------------------------- view

function getView(): View {
  const ds = lgc!.ds
  return { s: ds.scale, tx: ds.offset[0] * ds.scale, ty: ds.offset[1] * ds.scale }
}
function setView(v: View): void {
  const ds = lgc!.ds
  ds.scale = v.s
  ds.offset = [v.tx / v.s, v.ty / v.s]
  env.scale = v.s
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
    if (k >= 1) tween = null
  }
  if (tween || (flash && now - flash.t0 < flashMs())) kick()
  dirty()
}
function tweenTo(to: View, ms = motionMs()): void {
  hideTip()
  if (ms <= 0) {
    tween = null
    setView(to)
    return
  }
  tween = { from: getView(), to, t0: performance.now(), dur: ms }
  kick()
}
/** where the view is going: the end of a running animation, else where it is */
const target = (): View => (tween ? tween.to : getView())

/** The view that fits `boxOf()`. Titles grow when zoomed out and the layout grows with them, so
 * the box is measured again at the titles' size for that view until the two agree. */
function fitTarget(boxOf: () => readonly number[], margin = 44): View {
  let to = fitView(boxOf() as [number, number, number, number], size.w, size.h, margin)
  for (let i = 0; i < 4 && L1.setTitleK(g, titleScale(to.s)); i++)
    to = fitView(boxOf() as [number, number, number, number], size.w, size.h, margin)
  return to
}
function fitBox(boxOf: () => readonly number[], animate: boolean, margin = 44): void {
  if (size.w < 60 || size.h < 60) return
  const to = fitTarget(boxOf, margin)
  if (animate) tweenTo(to)
  else {
    tween = null
    setView(to)
  }
}
function fitAll(animate: boolean): void {
  if (!g) return
  const graph = g
  fitBox(() => L1.contentBox(graph), animate)
}
/** `.`: just the selection when there is one, else everything */
function fitSelOrAll(): void {
  const ns = selectedNodes()
  if (!ns.length || !g) return fitAll(true)
  fitBox(() => {
    let x0 = Infinity
    let y0 = Infinity
    let x1 = -Infinity
    let y1 = -Infinity
    for (const n of ns) {
      const r = L1.nodeRect(n)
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
  const b = target()
  tweenTo(zoomAbout(b, b.s * f, size.w / 2, size.h / 2))
}
function zoom100(): void {
  tweenTo(zoomAbout(target(), 1, size.w / 2, size.h / 2))
}

// ---------------------------------------------------------------- graph

const isHidden = (n: LGraphNode) => (n instanceof StateNode || n instanceof LaneNode) && n.hidden
const refOf = (n: LGraphNode): SelRef | null =>
  n instanceof StateNode ? { kind: 'state', id: n.sid } : n instanceof LaneNode ? { kind: 'event', state: '', id: n.eid } : null
function selectedNodes(): LGraphNode[] {
  if (!lgc) return []
  return [...lgc.selectedItems].filter((x): x is LGraphNode => x instanceof LGraphNode && !isHidden(x))
}

const fold = createGroupFold({
  save: (key, v) => store.setFold(scn(), key, v),
  relayout: () => {
    if (!g || sliding) return
    L1.relayout(g)
    L1.routeLinks(g)
    dirty()
  },
  motionMs: () => scaled(FOLD_MS),
})

function keyOf(s: UiScenario): string {
  return JSON.stringify([s.id, s.states.map((x) => x.id), s.edges, s.global_events.map((e) => e.id), s.on_unknown.map((e) => e.id)])
}

function paint(): void {
  env.pal = readPalette()
  if (!lgc) return
  lgc.clear_background_color = env.pal.bg
  if (g) for (const n of g._nodes) (n as StateNode | LaneNode).paint?.()
  dirty()
}

function rebuild(d: UiRun): void {
  if (!lgc) return
  const id = d.scenario.id
  frames.want(id)
  g = L1.build(d, frames.get(id), { positions: store.positions(d.scenario), fold: (k) => store.foldOf(id, k) })
  structKey = keyOf(d.scenario)
  // folds of groups the scenario no longer has are forgotten
  store.keepFolds(id, g.groups1.map((gr) => gr.key))
  for (const gr of g.groups1) gr.title = t(gr.key === 'g:any' ? 'canvas.groupAny' : 'canvas.groupMaybe')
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
  const d = run.doc
  if (!g || !d) return
  const i = run.index
  const prev = lastIndex
  // a load that failed (offline) is asked again on the next step
  frames.want(d.scenario.id)
  L1.update(g, d, i, frames.get(d.scenario.id))
  applyFolds(prev >= 0 && prev !== i, prev >= 0)
  L1.relayout(g)
  L1.routeLinks(g)
  // a transition that just happened is drawn from its source to its target
  const newest = g.links1.find((l) => l.rank === 0)
  if (newest && prev >= 0 && i === prev + 1 && d.run?.steps[i]?.state !== d.run?.steps[prev]?.state && motionMs() > 0) {
    flash = { link: newest, fromA: newest.litForward, t0: performance.now() }
    kick()
  }
  lastIndex = i
  dirty()
}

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
const INTO: Record<L1.Side, [number, number]> = { r: [-1, 0], l: [1, 0], b: [0, -1], t: [0, 1] }
const LIT = [1, 0.55, 0.28]

function arrowHead(ctx: CanvasRenderingContext2D, at: readonly number[], d: readonly number[]): void {
  const tx = at[0] - d[0] * 3
  const ty = at[1] - d[1] * 3
  const bx = tx - d[0] * 9
  const by = ty - d[1] * 9
  ctx.beginPath()
  ctx.moveTo(tx, ty)
  ctx.lineTo(bx - d[1] * 4.5, by + d[0] * 4.5)
  ctx.lineTo(bx + d[1] * 4.5, by - d[0] * 4.5)
  ctx.closePath()
  ctx.fill()
}

/** the wires, under the nodes (graph space) */
function drawLinks(ctx: CanvasRenderingContext2D): void {
  if (!g) return
  const P = env.pal
  const now = performance.now()
  for (const l of g.links1) {
    if (!l.route || isHidden(l.A) || isHidden(l.B)) continue
    const unfired = l.edge.count === 0
    const lit = l.rank >= 0
    const fl = flash && flash.link === l ? Math.min(1, (now - flash.t0) / flashMs()) : null
    const drawing = fl !== null && fl < 1
    const path = pathOf(l.route)
    ctx.save()
    ctx.lineCap = 'round'
    ctx.strokeStyle = P.link
    if (unfired) {
      ctx.globalAlpha = 0.5
      ctx.lineWidth = 1.6
      ctx.setLineDash([5, 5])
    } else ctx.lineWidth = 2.2
    ctx.stroke(path)
    ctx.restore()
    if (lit && !drawing) {
      ctx.save()
      ctx.strokeStyle = P.ok
      ctx.globalAlpha = LIT[l.rank]
      ctx.lineWidth = l.rank === 0 ? 3.5 : 3
      ctx.lineCap = 'round'
      ctx.stroke(path)
      ctx.restore()
    }
    if (drawing && fl !== null) {
      const len = routeLen(l.route)
      ctx.save()
      ctx.strokeStyle = P.ok
      ctx.lineWidth = 3.5
      ctx.lineCap = 'round'
      ctx.setLineDash([len * easeOut(fl) + 0.01, 1e6])
      ctx.stroke(pathOf(l.route, !flash!.fromA))
      ctx.restore()
    }
    // ends and direction: an arrow at each end some event runs towards
    const B = l.route
    const col = lit && !drawing ? P.ok : P.link
    ctx.save()
    ctx.globalAlpha = unfired ? 0.5 : lit && !drawing ? Math.max(0.55, LIT[l.rank]) : 1
    ctx.fillStyle = P.node
    ctx.strokeStyle = unfired ? P.faint : col
    ctx.lineWidth = 1.5
    for (const q of [B[0], B[3]]) {
      ctx.beginPath()
      ctx.arc(q[0], q[1], 3.4, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
    }
    ctx.fillStyle = col
    if (l.edge.events.some((e) => e.from === l.edge.a)) arrowHead(ctx, B[3], INTO[l.sb])
    if (l.edge.events.some((e) => e.from === l.edge.b)) arrowHead(ctx, B[0], INTO[l.sa])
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
  if (!g || !lgc) return
  const P = env.pal
  const s = getView().s
  for (const l of g.links1) {
    if (!l.route || isHidden(l.A) || isHidden(l.B)) continue
    const m = L1.bezierAt(l.route, 0.5)
    const unfired = l.edge.count === 0
    if (unfired) {
      ctx.save()
      ctx.globalAlpha = 0.7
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
    const txt = String(l.edge.count)
    const fz = Math.round(11 * titleScale(s))
    const bh = fz + 7
    ctx.save()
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
  if (guides.length) {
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
  if (focusNode && document.activeElement === cv.value && !isHidden(focusNode)) {
    const r = L1.nodeRect(focusNode)
    ctx.save()
    ctx.strokeStyle = P.sel
    ctx.lineWidth = 1.6 / s
    ctx.setLineDash([5 / s, 3 / s])
    rr(ctx, r[0] - 5, r[1] - 5, r[2] + 10, r[3] + 10, LiteGraph.ROUND_RADIUS + 4)
    ctx.stroke()
    ctx.restore()
  }
}

/** every frame: follow moves the author or litegraph made (wires follow live, the readout too) */
function onFrame(ctx: CanvasRenderingContext2D): void {
  if (!g || !lgc) return
  const s = lgc.ds.scale
  if (s !== env.scale) {
    env.scale = s
    zoom.value = s
  }
  // the title bars follow the zoom (not while a node is held or sliding: the layout would move it)
  if (!drag && !sliding) L1.setTitleK(g, titleScale(s))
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
  ctx.restore()
  if (store.minimap) drawMini()
}

// ---------------------------------------------------------------- selection

let picked: LGraphNode | null = null
let syncing = false
/** Never select what a folded group hides (Ctrl+A, a box, a fold after selecting), nor a group
 * among other items: a selected group carries its members, hidden ones too, when the selection
 * is dragged. */
function dropHidden(): void {
  if (!lgc) return
  const many = lgc.selectedItems.size > 1
  for (const it of [...lgc.selectedItems])
    if ((it instanceof LGraphNode && isHidden(it)) || (it instanceof FoldGroup && many)) lgc.deselect(it)
}
function fromCanvas(): void {
  dropHidden()
  const ns = selectedNodes()
  const refs = ns.map(refOf).filter((r): r is SelRef => !!r)
  syncing = true
  sel.set(refs, picked && ns.includes(picked) ? refOf(picked) : null)
  syncing = false
}
watch(
  () => sel.items,
  (items) => {
    if (syncing || !lgc || !g) return
    const want = new Set(items.map(refKey))
    const have = new Set(selectedNodes().map((n) => refKey(refOf(n)!)))
    if (want.size === have.size && [...want].every((k) => have.has(k))) return
    lgc.deselectAll()
    for (const n of g._nodes) {
      const r = refOf(n)
      if (r && want.has(refKey(r)) && !isHidden(n)) lgc.select(n)
    }
    dirty()
  },
)

// ---------------------------------------------------------------- pointer

interface Press {
  x: number
  y: number
  node: LGraphNode | null
  mods: boolean
  btn: number
  moved: boolean
}
interface Drag {
  start: Map<LGraphNode, [number, number]>
  g0: [number, number]
  lead: LGraphNode | null
  moved: LGraphNode[] | null
  resized: LGraphNode | null
}
let press: Press | null = null
let drag: Drag | null = null

function graphPoint(e: { clientX: number; clientY: number }): [number, number] {
  const r = cv.value!.getBoundingClientRect()
  return toGraph(getView(), e.clientX - r.left, e.clientY - r.top)
}

function onDownCapture(e: PointerEvent): void {
  if (!g || !lgc || e.target !== cv.value) return
  hideTip()
  focusNode = null
  const swallow = () => {
    e.preventDefault()
    e.stopImmediatePropagation()
    cv.value?.focus({ preventScroll: true })
  }
  // with the ⋯ menu open a click on the canvas only closes the menu
  if (controls.value?.isOpen()) {
    swallow()
    controls.value.close()
    return
  }
  dropHidden()
  const [gx, gy] = graphPoint(e)
  const s = getView().s
  if (e.button === 0 && !space)
    for (const gr of g.groups1) {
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
  if (tween && e.button === 0) tween = null
  const node = space ? null : g.getNodeOnPos(gx, gy)
  picked = node
  press = { x: e.clientX, y: e.clientY, node, mods: e.ctrlKey || e.metaKey || e.shiftKey, btn: e.button, moved: false }
  drag = { start: new Map(g._nodes.map((n) => [n, [n.pos[0], n.pos[1]]])), g0: [gx, gy], lead: node, moved: null, resized: null }
}

function onMove(e: PointerEvent): void {
  if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) >= 4) press.moved = true
  if (!e.buttons) return hover(e)
  hideTip()
  if (!drag || !lgc || !g || !(e.buttons & 1) || space) return
  const s = getView().s
  if (lgc.resizing_node) {
    const n = lgc.resizing_node
    const dir = lgc.pointer.resizeDirection ?? ''
    let [x, y] = [n.pos[0], n.pos[1]]
    let [w, h] = [n.size[0], n.size[1]]
    const out: { x?: number; y?: number }[] = []
    if (dir.includes('E')) {
      const r = snapNear(x + w, s)
      w = Math.max(STATE_MIN[0], r.v - x)
      if (r.line !== null) out.push({ x: r.line })
    }
    if (dir.includes('W')) {
      const right = x + w
      const r = snapNear(x, s)
      x = Math.min(r.v, right - STATE_MIN[0])
      w = right - x
      if (r.line !== null) out.push({ x: r.line })
    }
    if (dir.includes('S')) {
      const r = snapNear(y + h, s)
      h = Math.max(n instanceof LaneNode ? 30 : STATE_MIN[1], r.v - y)
      if (r.line !== null) out.push({ y: r.line })
    }
    if (dir.includes('N')) {
      const bottom = y + h
      const r = snapNear(y - TH(), s)
      y = Math.min(r.v + TH(), bottom - STATE_MIN[1])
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
  const [gx, gy] = [lgc.graph_mouse[0], lgc.graph_mouse[1]]
  let dx = gx - drag.g0[0]
  let dy = gy - drag.g0[1]
  const s0 = drag.start.get(drag.lead!)!
  const left = s0[0] + dx
  const top = s0[1] - TH() + dy
  const sx = snapNear(left, s)
  const sy = snapNear(top, s)
  dx += sx.v - left
  dy += sy.v - top
  guides = [...(sx.line !== null ? [{ x: sx.line }] : []), ...(sy.line !== null ? [{ y: sy.line }] : [])]
  for (const n of drag.moved) {
    const p = drag.start.get(n)!
    n.pos = [p[0] + dx, p[1] + dy]
  }
  dirty()
}

function onUpCapture(): void {
  const p = press
  if (!p) return
  press = null
  // after litegraph has handled the click (its selection) on this same event
  setTimeout(() => afterUp(p), 0)
}

function afterUp(p: Press): void {
  const d = drag
  drag = null
  guides = []
  if (!g || !lgc) return
  const id = scn()
  const moved = (d?.moved ?? []).filter((n) => !isHidden(n))
  for (const n of moved) {
    const key = L1.nodeKey(n)
    if (!key) continue
    g.userPos.add(n)
    store.savePosition(id, key, [n.pos[0], n.pos[1]], g.userSize.has(n) ? [n.size[0], n.size[1]] : undefined)
  }
  if (d?.resized) {
    const n = d.resized
    g.userPos.add(n)
    g.userSize.add(n)
    store.savePosition(id, L1.nodeKey(n), [n.pos[0], n.pos[1]], [n.size[0], n.size[1]])
  }
  if (moved.length || d?.resized) {
    L1.relayout(g)
    L1.routeLinks(g)
  }
  fromCanvas()
  // a click (not a drag) on a node opens the inspector; Ctrl/Shift+click only adds or removes
  if (!p.moved && p.btn === 0 && p.node && !p.mods && !space) layout.open()
  dirty()
}

function onDblclick(e: MouseEvent): void {
  if (!g) return
  const [gx, gy] = graphPoint(e)
  if (g.getNodeOnPos(gx, gy)) return
  if (g.groups1.some((gr) => gx >= gr.pos[0] && gx <= gr.pos[0] + gr.size[0] && gy >= gr.pos[1] && gy <= gr.pos[1] + gr.size[1])) return
  fitAll(true)
}

function onWheelCapture(): void {
  // litegraph zooms at the pointer on this wheel; the view is the author's from now on
  tween = null
  hideTip()
}

// ---------------------------------------------------------------- tooltip

function hideTip(): void {
  tip.on = false
}
function hover(e: PointerEvent): void {
  if (!g || !lgc || tween || fold.busy() || sliding) return hideTip()
  const [gx, gy] = graphPoint(e)
  const r = cv.value!.getBoundingClientRect()
  const n = g.getNodeOnPos(gx, gy)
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
    tip.text = l.edge.events.map((ev) => t('canvas.wireEv', { e: ev.id, a: ev.from, b: ev.to, n: ev.count })).join('\n')
    tip.x = Math.max(4, Math.min(size.w - 220, e.clientX - r.left + 12))
    tip.y = e.clientY - r.top + 14
    tip.on = true
    return
  }
  hideTip()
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
    return `${t('canvas.tipLane', { e: n.eid, lane: t(n.lane === 'global' ? 'canvas.laneGlobal' : 'canvas.laneUnknown') })}\n${t('canvas.tipLaneCount', { n: n.count })}`
  return n.title
}

// ---------------------------------------------------------------- keys (only while the canvas has focus)

function visibleOrder(): LGraphNode[] {
  return g ? g.order.filter((n) => !isHidden(n)) : []
}
function onKey(e: KeyboardEvent): void {
  if (!g || !lgc) return
  const ctrl = e.ctrlKey || e.metaKey
  if (e.key === ' ') space = true
  if (e.key === '.' && !ctrl) {
    e.preventDefault()
    fitSelOrAll()
  } else if (e.key === 'Tab' && !ctrl && !e.altKey) {
    const its = visibleOrder()
    const i = focusNode ? its.indexOf(focusNode) : -1
    const j = i < 0 ? (e.shiftKey ? its.length - 1 : 0) : i + (e.shiftKey ? -1 : 1)
    if (j < 0 || j >= its.length) {
      focusNode = null
      dirty()
      return
    }
    e.preventDefault()
    focusNode = its[j]
    reveal(focusNode)
    showTipFor(focusNode)
    dirty()
  } else if (e.key === 'Enter' && focusNode) {
    e.preventDefault()
    const only = selectedNodes()
    if (!(only.length === 1 && only[0] === focusNode)) {
      lgc.deselectAll()
      lgc.select(focusNode)
      picked = focusNode
      fromCanvas()
      layout.open()
      dirty()
    }
  } else if (ctrl && e.key.toLowerCase() === 'a') {
    // litegraph selects everything on this key; report it once it has
    setTimeout(fromCanvas, 0)
  }
}
function onKeyUp(e: KeyboardEvent): void {
  if (e.key === ' ') space = false
}
function onBlur(): void {
  space = false
  dirty()
}
function reveal(n: LGraphNode): void {
  const v = target()
  const r = L1.nodeRect(n)
  const x0 = r[0] * v.s + v.tx
  const y0 = r[1] * v.s + v.ty
  const x1 = x0 + r[2] * v.s
  const y1 = y0 + r[3] * v.s
  const m = 12
  let dx = 0
  let dy = 0
  if (x1 > size.w - m) dx = size.w - m - x1
  if (x0 + dx < m) dx = m - x0
  if (y1 > size.h - m) dy = size.h - m - y1
  if (y0 + dy < 48) dy = 48 - y0
  if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return
  tweenTo({ s: v.s, tx: v.tx + dx, ty: v.ty + dy })
}
function showTipFor(n: LGraphNode): void {
  const v = target()
  const b = L1.nodeRect(n)
  tip.text = nodeTip(n)
  tip.x = Math.max(4, Math.min(size.w - 220, b[0] * v.s + v.tx))
  tip.y = Math.min(size.h - 60, (b[1] + b[3]) * v.s + v.ty + 6)
  tip.on = true
}

// ---------------------------------------------------------------- reset layout

function slide(nodes: LGraphNode[], from: { pos: number[]; size: number[] }[], to: { pos: number[]; size: number[] }[], done: () => void): void {
  const ms = motionMs()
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
  if (!g || sliding) return
  const id = scn()
  const graph = g
  const ns = [...graph._nodes]
  const from = snapshot(ns)
  const userPos = new Set(graph.userPos)
  const userSize = new Set(graph.userSize)
  const old = store.resetLayout(id)
  L1.forgetPlaces(graph)
  // the fit may grow the titles and so lay out again: take the places after it
  const view = fitTarget(() => L1.contentBox(graph))
  const to = snapshot(ns)
  slide(ns, from, to, () => {
    L1.relayout(graph)
    L1.routeLinks(graph)
  })
  tweenTo(view)
  showToast(t('canvas.layoutReset'), () => {
    store.restoreLayout(id, old)
    const cur = snapshot(ns)
    for (const n of userPos) graph.userPos.add(n)
    for (const n of userSize) graph.userSize.add(n)
    slide(ns, cur, from, () => {
      L1.relayout(graph)
      L1.routeLinks(graph)
    })
  })
}
function showToast(text: string, fn: () => void): void {
  toast.text = text
  toast.on = true
  undo = fn
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => (toast.on = false), 6000)
}
function doUndo(): void {
  toast.on = false
  const f = undo
  undo = null
  f?.()
}

// ---------------------------------------------------------------- minimap

const MW = 180
const MH = 120
let miniCalc: { k: number; ox: number; oy: number } | null = null
let miniHold: { off: [number, number] } | null = null
function calcMini() {
  const b = L1.contentBox(g!)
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
  if (!m || !g) return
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
  for (const gr of g.groups1) ctx.strokeRect(gr.pos[0] * k + ox, gr.pos[1] * k + oy, gr.size[0] * k, gr.size[1] * k)
  for (const n of g._nodes) {
    if (isHidden(n)) continue
    const r = L1.nodeRect(n)
    ctx.fillStyle = (n as StateNode).lit ? P.ok : n.color || P.chip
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
  if (!g || e.button !== 0) return
  e.preventDefault()
  tween = null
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

// ---------------------------------------------------------------- setup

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
  size = { w, h }
  // the first fit waits for room; after that a resize (the inspector opening, a sash) keeps the view
  if (!shown && g && w >= 60 && h >= 60) {
    fitAll(false)
    shown = true
  }
  lgc.draw(true, true)
}

let ro: ResizeObserver | undefined
let mo: MutationObserver | undefined
let offSnapshot: (() => void) | undefined

onMounted(() => {
  setupLiteGraph()
  env.t = (k, a) => t(k, a ?? {})
  const cache = imageCache(dirty)
  env.img = cache.img
  env.failed = cache.failed
  env.pal = readPalette()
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
  lc.showSearchBox = (() => null) as never
  lc.showLinkMenu = () => false
  lc.processContextMenu = () => {}
  lc.onRenderBackground = (_c, ctx) => drawBg(ctx)
  lc.onRender = (_c, ctx) => onFrame(ctx)
  lc.onDrawForeground = (ctx) => drawOverlay(ctx)
  lc.onSelectionChange = () => fromCanvas()
  // members of a folding group fade out with it; an unreached state is drawn faint
  const base = LGraphCanvas.prototype.drawNode
  lc.drawNode = function (node: LGraphNode, ctx: CanvasRenderingContext2D) {
    const fg = (node as StateNode).fg
    const k = fg ? fg.k : 0
    if (k >= 1) return
    const a = (1 - k) * ((node as StateNode).faint ? 0.6 : 1)
    this.editor_alpha = a
    try {
      base.call(this, node, ctx)
    } finally {
      this.editor_alpha = 1
    }
  }
  const el = root.value!
  el.addEventListener('pointerdown', onDownCapture, true)
  el.addEventListener('wheel', onWheelCapture, { capture: true, passive: true })
  c.addEventListener('pointermove', onMove)
  c.addEventListener('pointerleave', hideTip)
  c.addEventListener('dblclick', onDblclick)
  c.addEventListener('keydown', onKey)
  c.addEventListener('blur', onBlur)
  window.addEventListener('keyup', onKeyUp)
  window.addEventListener('pointerup', onUpCapture, true)
  ro = new ResizeObserver(resize)
  ro.observe(el)
  mo = new MutationObserver(paint)
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
  resize()
  if (run.doc) rebuild(run.doc)
  // back online: frames that could not load are asked again
  offSnapshot = conn.on('snapshot', () => {
    if (run.doc) frames.want(run.doc.scenario.id)
  })

  if (new URLSearchParams(location.search).get('e2e') === '1') {
    const w = window as unknown as { __plm?: Record<string, unknown> }
    w.__plm = { ...(w.__plm ?? {}), canvas: testHook() }
  }
})

onBeforeUnmount(() => {
  offSnapshot?.()
  lgc?.stopRendering()
  ro?.disconnect()
  mo?.disconnect()
  cancelAnimationFrame(raf)
  clearTimeout(toastTimer)
  window.removeEventListener('keyup', onKeyUp)
  window.removeEventListener('pointerup', onUpCapture, true)
})

watch(
  () => run.doc,
  (d) => {
    if (!lgc) return
    if (!d) {
      g = null
      lgc.setGraph(new LGraph())
      return
    }
    if (!g || keyOf(d.scenario) !== structKey) rebuild(d)
    else step()
  },
)
watch(
  () => [run.index, run.steps.length],
  () => step(),
)
watch(
  () => store.minimap,
  () => dirty(),
)

/** `window.__plm.canvas`, only with `?e2e=1`: read the view and where things are on screen */
function testHook() {
  const client = (gx: number, gy: number) => {
    const r = cv.value!.getBoundingClientRect()
    const v = getView()
    return [r.left + gx * v.s + v.tx, r.top + gy * v.s + v.ty]
  }
  const find = (key: string) => g?._nodes.find((n) => L1.nodeKey(n) === key) ?? null
  return {
    view: () => getView(),
    toGraph: (x: number, y: number) => graphPoint({ clientX: x, clientY: y }),
    toClient: client,
    nodeRect: (key: string) => {
      const n = find(key)
      if (!n) return null
      const r = L1.nodeRect(n)
      const [x, y] = client(r[0], r[1])
      const s = getView().s
      return { x, y, width: r[2] * s, height: r[3] * s, hidden: isHidden(n) }
    },
    groupTitle: (key: string) => {
      const gr = g?.groups1.find((x) => x.key === key)
      if (!gr) return null
      const [x, y] = client(gr.pos[0], gr.pos[1])
      const s = getView().s
      return { x, y, width: gr.size[0] * s, height: TH() * s, folded: gr.fold, k: gr.k, fullHeight: gr.size[1] * s }
    },
    titlePx: (key: string) => {
      const n = find(key) as StateNode | LaneNode | null
      return n ? n.drawnFs * getView().s : 0
    },
    arrowPx: (key: string) => {
      const gr = g?.groups1.find((x) => x.key === key)
      return gr ? gr.arrowW() * getView().s : 0
    },
    canvasSelected: () =>
      lgc ? [...lgc.selectedItems].map((x) => (x instanceof LGraphNode ? refOf(x) : null)).filter((r): r is SelRef => !!r).map(refKey) : [],
    busy: () => !!tween || fold.busy() || sliding,
    selected: () => sel.items.map(refKey),
    pos: (key: string) => {
      const n = find(key)
      return n ? [n.pos[0], n.pos[1]] : null
    },
    size: (key: string) => {
      const n = find(key)
      return n ? [n.size[0], n.size[1]] : null
    },
  }
}


</script>

<template>
  <div ref="root" class="gc">
    <Breadcrumb :scenario="run.doc?.scenario.name ?? null" :level="store.level" />
    <CanvasControls
      ref="controls"
      :zoom="zoom"
      :minimap="store.minimap"
      @zoom-in="zoomBy(1.25)"
      @zoom-out="zoomBy(1 / 1.25)"
      @zoom100="zoom100"
      @fit="fitAll(true)"
      @reset="resetLayout"
      @minimap="store.minimap = !store.minimap"
    />
    <canvas ref="cv" class="gc-cv" tabindex="0" :aria-label="t('canvas.aria')" />
    <div v-if="tip.on" class="gc-tip" role="tooltip" :style="{ left: `${tip.x}px`, top: `${tip.y}px` }">{{ tip.text }}</div>
    <Transition name="gc-mini">
      <canvas
        v-show="store.minimap"
        ref="miniEl"
        class="gc-mini"
        :style="{ width: `${MW}px`, height: `${MH}px` }"
        :aria-label="t('canvas.minimap')"
        @pointerdown="miniDown"
        @pointermove="miniMove"
        @pointerup="miniUp"
        @pointercancel="miniUp"
      />
    </Transition>
    <Transition name="gc-toast">
      <div v-if="toast.on" class="gc-toast" role="status">
        <span>{{ toast.text }}</span>
        <button type="button" @click="doUndo">{{ t('canvas.undo') }}</button>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.gc {
  position: absolute;
  inset: 0;
  overflow: hidden;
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
.gc-tip {
  position: absolute;
  z-index: 4;
  max-width: min(320px, calc(100% - 8px));
  padding: 6px 9px;
  border-radius: 6px;
  background: var(--bg);
  border: 1px solid var(--border-strong);
  box-shadow: 0 4px 14px rgb(0 0 0 / 0.16);
  font-size: 12px;
  line-height: 1.45;
  white-space: pre-line;
  pointer-events: none;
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
    transform var(--motion) ease-out,
    opacity var(--motion) ease-out;
}
.gc-mini-enter-from,
.gc-mini-leave-to {
  transform: scale(0.2);
  opacity: 0;
}
.gc-toast {
  position: absolute;
  z-index: 5;
  left: 50%;
  bottom: 14px;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 12px;
  max-width: calc(100% - 24px);
  box-sizing: border-box;
  padding: 6px 8px 6px 12px;
  border-radius: 6px;
  background: var(--bg);
  border: 1px solid var(--border-strong);
  box-shadow: 0 4px 14px rgb(0 0 0 / 0.18);
  font-size: 12px;
  white-space: nowrap;
}
.gc-toast button {
  border: 0;
  background: none;
  color: var(--accent);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
  padding: 2px 4px;
}
.gc-toast-enter-active,
.gc-toast-leave-active {
  transition:
    opacity var(--motion) ease-out,
    transform var(--motion) ease-out;
}
.gc-toast-enter-from,
.gc-toast-leave-to {
  opacity: 0;
  transform: translate(-50%, 8px);
}
</style>
