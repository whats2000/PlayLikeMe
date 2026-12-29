// Level 2: an event's pipeline, one node per step of it (Frame, a condition, Decide, an action,
// Expect), inside one group per event. A node shows one line (its score or verdict) and, when it
// was evaluated at the current step or the author opened it, a large preview: the frame, or the
// frame cropped to where its condition looked, with the box.
import type { Check, Outcome, UiEvent, UiExpect, UiNode } from '../../api/contract'
import { ownNodes } from '../../domain/ownNodes'
import type { Verdict } from '../../domain/verdict'
import { env, type SlotType } from '../env'
import { FONT, LGraphNode, LiteGraph } from '../lg'
import { drawPlaceholder, HeldPicture, fitText, rr, statusDot, tagChip, titleFont, titleTextW, TITLE_X, type NodeShadow } from './draw'
import { foldedEnd, foldedSize, onDot, type NodeFoldable } from '../nodeFold'
import { codeW, drawCode, type Coded } from './codeMark'
import { FoldGroup, groupTitleH } from './FoldGroup'
import { foldPhase, membersGone } from '../groupFold'

export type Cat = 'frame' | 'det' | 'cond' | 'decide' | 'act' | 'expect'
/** where the node sits in the event: its list in the scenario and its index there */
export type List = 'frame' | 'conditions' | 'decide' | 'actions' | 'expect' | 'perceive'
export type Region = [number, number, number, number]
/** a named, typed slot on a node's side: what flows in or out (frame, a condition's bool, the act) */
export interface Slot {
  name: string
  type: SlotType
}

/** the one-line row at the bottom of every node, and the preview above it */
export const LINE_H = 28
export const PREVIEW_H = 112
export const NODE_W = 200
/** a slot's dot sits this far in from the node's side (litegraph's half slot height) */
const SLOT_X = 10
/** a slot's dot (graph units); wires leave and reach its edge */
export const SLOT_DOT_R = 4

/** what a header's status says, for its colour: a verdict's kind, or still being fetched */
export type Tone = Outcome | 'pending'

/** a header status' colour: fired green, blocked grey, an error red, cooling the past's blue, the
 * rest (not reached, disabled, being fetched) faint */
export function toneColor(t: Tone): string {
  const P = env.pal
  if (t === 'fired') return P.ok
  if (t === 'blocked') return P.sub
  if (t === 'error') return P.bad
  if (t === 'cooling') return P.past
  return P.faint
}

/** What a level-2 header shows: the box, its title bar (the band) and the words on it. */
interface Band {
  x: number
  y: number
  w: number
  h: number
  /** 0 open .. 1 folded: the chevron turns with it */
  k: number
  head: string
  status: string
  tone: Tone
  /** the any-time section: a dashed frame with no fill of its own, and a lighter band */
  section: boolean
  /** how much of it is drawn (a group fades with its folding section) */
  alpha: number
}

/** A level-2 group as the board heads it: its tint, and across its top a band a shade deeper with
 * the fold chevron, "<head> · " in the text colour and the status in its tone's colour. */
function paintBand(ctx: CanvasRenderingContext2D, b: Band): void {
  const P = env.pal
  // every group on the grey group colour, the one that fired too (the board's): its status word,
  // its nodes' rings and its lit wires mark it
  const col = P.group
  const th = groupTitleH()
  const k = env.k
  const a = b.alpha
  ctx.save()
  rr(ctx, b.x, b.y, b.w, b.h, 8)
  if (!b.section) {
    ctx.globalAlpha = a * (P.dark ? 0.16 : 0.1)
    ctx.fillStyle = col
    ctx.fill()
  }
  ctx.globalAlpha = a * 0.55
  ctx.strokeStyle = col
  ctx.lineWidth = 1
  if (b.section) ctx.setLineDash([5, 4])
  ctx.stroke()
  ctx.setLineDash([])
  ctx.clip()
  ctx.globalAlpha = a * (b.section ? (P.dark ? 0.22 : 0.18) : P.dark ? 0.36 : 0.3)
  ctx.fillStyle = col
  ctx.fillRect(b.x, b.y, b.w, Math.min(th, b.h))
  ctx.restore()
  // the chevron: down open, right folded, turning with the fold
  ctx.save()
  ctx.globalAlpha = a
  ctx.translate(b.x + 13 * k, b.y + th / 2)
  ctx.scale(k, k)
  ctx.rotate((-Math.PI / 2) * b.k)
  ctx.strokeStyle = P.sub
  ctx.lineWidth = 1.6
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.beginPath()
  ctx.moveTo(-4, -2)
  ctx.lineTo(0, 2)
  ctx.lineTo(4, -2)
  ctx.stroke()
  ctx.restore()
  // the words: the head in the text colour, then the status in its colour, cut to the band together
  ctx.save()
  ctx.globalAlpha = a
  const fs = titleFont(12.5)
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  const x0 = b.x + 26 * k
  const room = b.w - 26 * k - 8
  const ty = b.y + th / 2 + 0.5
  ctx.font = `${fs}px ${FONT}`
  const head = fitText(ctx, b.status ? `${b.head} · ` : b.head, room)
  ctx.fillStyle = P.text
  ctx.fillText(head, x0, ty)
  const hw = ctx.measureText(head).width
  if (hw < room) {
    ctx.font = `${b.tone === 'fired' ? 600 : 400} ${fs}px ${FONT}`
    ctx.fillStyle = toneColor(b.tone)
    const status = fitText(ctx, b.status, room - hw)
    ctx.fillText(status, x0 + hw, ty)
    // a disabled event's verdict is struck through, as the board writes it
    if (b.tone === 'disabled') {
      const sy = ty - fs * 0.08
      ctx.strokeStyle = ctx.fillStyle
      ctx.lineWidth = Math.max(1, fs / 13)
      ctx.beginPath()
      ctx.moveTo(x0 + hw, sy)
      ctx.lineTo(x0 + hw + ctx.measureText(status).width, sy)
      ctx.stroke()
    }
  }
  ctx.restore()
}

/** An event's group: its priority, whether it can act in any state, and its verdict at the step. */
export class EventGroup extends FoldGroup {
  eid = ''
  prio = 0
  /** a global event: it can act in any state, so it folds when it did not fire */
  anyTime = false
  def: UiEvent | null = null
  verdict: Verdict | null = null
  firedNow = false
  /** the header's words: "<n> · <event>" and the status, whose tone colours it */
  head = ''
  status = ''
  tone: Tone = 'pending'
  /** the any-time section it sits in (a global event), else null */
  outer: AnySection | null = null
  /** the values the state reads every step (the demo's 每步讀取): no event, no verdict */
  perceive = false
  /** its columns, left to right, when they are not its event's lists (the readers, by depth) */
  cols: PNode[][] | null = null
  titleH(): number {
    return groupTitleH()
  }
  override draw(_canvas: unknown, ctx: CanvasRenderingContext2D): void {
    // inside a folding section the whole group fades with it, title and all
    const gone = this.outer ? foldPhase(this.outer).fade : 0
    if (gone >= 1) return
    const [x, y] = this.pos
    const [w, h] = this.size
    paintBand(ctx, { x, y, w, h, k: this.k, head: this.head, status: this.status, tone: this.tone, section: false, alpha: 1 - gone })
  }
}

/** Level 2's "Any time" section: the global events' groups, which can act in every state, under
 * one header above the state's own. It folds while none of them fired at the step and opens on a
 * step where one did, naming it; the author's own fold or open wins until the next such step. */
export class AnySection extends FoldGroup {
  /** the global events' groups it holds, in their order */
  groups: EventGroup[] = []
  head = ''
  status = ''
  tone: Tone = 'not_reached'
  titleH(): number {
    return groupTitleH()
  }
  override draw(_canvas: unknown, ctx: CanvasRenderingContext2D): void {
    const [x, y] = this.pos
    const [w, h] = this.size
    paintBand(ctx, { x, y, w, h, k: this.k, head: this.head, status: this.status, tone: this.tone, section: true, alpha: 1 })
  }
}

const HUE: Record<Cat, number> = { frame: 210, det: 35, cond: 150, decide: 270, act: 320, expect: 250 }
/** a node's title colour by what it does, tinted for the theme */
export const catColor = (c: Cat, dark: boolean) => (dark ? `hsl(${HUE[c]} 20% 26%)` : `hsl(${HUE[c]} 40% 91%)`)

/** the colour of a check: met green, not met grey (never red), unknown amber, the rest faint */
export function checkColor(c: Check | 'none' | 'error'): string {
  const P = env.pal
  if (c === 'true') return P.ok
  if (c === 'false') return P.sub
  if (c === 'unknown') return P.dark ? '#d29922' : '#9a6700'
  if (c === 'error') return P.bad
  return P.faint
}

export class PNode extends LGraphNode implements NodeFoldable, Coded {
  static collapsable = false
  cat: Cat = 'cond'
  ev = ''
  list: List = 'conditions'
  index = 0
  spec: UiNode | UiExpect | null = null
  fg: EventGroup | null = null
  /** set by the level at the current step */
  check: Check | 'none' | 'error' = 'none'
  line = ''
  evaluated = false
  /** its preview opened by itself: it was evaluated at the last step the layout followed */
  auto = false
  /** the author opened its preview (a click); folds back on the next step */
  manual = false
  /** 0 one line .. 1 preview; between while it moves */
  m = 0
  /** its event fired at the step */
  lit = false
  faint = false
  /** what the preview shows: the frame, the boxes on it, the crop, the click point */
  frame: string | null = null
  /** the frame is not this step's own (an earlier step's, or a recorded run's): drawn dimmed */
  dim = false
  /** the frame is from an earlier run (the state's recorded frame): its picture carries the 上次 chip */
  recorded = false
  boxes: { region: Region; check: Check }[] = []
  crop: Region | null = null
  aim: [number, number] | null = null
  score: number | null = null
  bar: number | null = null
  viewport: [number, number] = [640, 360]
  w0 = NODE_W
  drawnFs = 0
  ins: Slot[] = []
  outs: Slot[] = []
  /** being dragged: lifted off the canvas (a deeper shadow) */
  lifted = false
  /** collapse (nodeFold): 0 open .. 1 its title only, and where it is going */
  ck = 0
  folded = false
  /** the scenario's own nodes in it (it may be one, or hold some in its settings): its </> */
  get codes(): string[] {
    if (this.own.of !== this.spec) this.own = { of: this.spec, nodes: ownNodes(this.spec) }
    return this.own.nodes
  }
  private own: { of: unknown; nodes: string[] } = { of: null, nodes: [] }
  codeX: number | null = null
  hoverCode = false

  constructor(title = '') {
    super(title, 'plm/pipe')
    this.serialize_widgets = false
    this.resizable = false
  }
  get hidden(): boolean {
    return !!this.fg && membersGone(this.fg)
  }
  override isPointInside(x: number, y: number): boolean {
    return !this.hidden && super.isPointInside(x, y)
  }
  override findResizeDirection() {
    return undefined
  }
  hasPreview(): boolean {
    // a reader of the values read every step: nothing of what it read is recorded to show
    if (this.list === 'perceive') return false
    return this.cat === 'frame' || this.cat === 'det' || this.cat === 'act'
  }
  /** where m is going */
  target(): number {
    return this.hasPreview() && (this.auto || this.manual) ? 1 : 0
  }
  /** the slot rows under the title (litegraph's slot height), above the preview */
  slotsH(): number {
    return Math.max(this.ins.length, this.outs.length) * LiteGraph.NODE_SLOT_HEIGHT + 2
  }
  /** where slot `i` sits, graph space: inputs on the left, outputs on the right, one row each */
  slotPos(input: boolean, i: number): [number, number] {
    const at: [number, number] = [this.pos[0] + (input ? SLOT_X : this.size[0] - SLOT_X), this.pos[1] + (i + 0.7) * LiteGraph.NODE_SLOT_HEIGHT]
    if (this.ck <= 0) return at
    // collapsing, its wires go to the middle of its title's side
    const side = [this.pos[0] + (input ? 0 : this.size[0]), this.pos[1] - LiteGraph.NODE_TITLE_HEIGHT / 2]
    return this.ck >= 1 ? [side[0], side[1]] : foldedEnd(at, side, this.ck)
  }
  /** collapsed, it is a pill just wide enough for its name */
  pillW(): number {
    return Math.ceil(TITLE_X + titleTextW(this.title) * env.k + 12 + codeW(this))
  }
  /** its size now: open (its preview as far as m), or that far into its title */
  applyFold(): void {
    const open = this.sizeAt(this.m)
    this.size = this.ck > 0 ? foldedSize(open, this.pillW(), this.ck) : open
    this.flags.collapsed = this.folded && this.ck >= 1
  }
  /** graph point (x, y) is on the dot at the left of its title (it collapses or expands it) */
  dotHit(x: number, y: number): boolean {
    return !this.hidden && onDot(this.pos, x, y)
  }
  /** collapsed, litegraph draws its title as wide as its pill */
  onBounding(out: Float32Array | Float64Array | number[]): void {
    if (!this.flags.collapsed) return
    out[2] = this.size[0]
    this._collapsed_width = this.size[0]
  }
  sizeAt(m: number): [number, number] {
    return [this.w0, this.slotsH() + LINE_H + (this.hasPreview() ? PREVIEW_H * m : 0)]
  }
  override computeSize(out?: [number, number]): [number, number] {
    const s = this.sizeAt(this.m)
    if (out) {
      out[0] = s[0]
      out[1] = s[1]
    }
    return s as never
  }
  paint(): void {
    this.color = catColor(this.cat, env.pal.dark)
    this.bgcolor = env.pal.node
  }
  /** the design's 0 1px 3px rgba(0,0,0,.12), and no line: on its group tint the board shows the
   * soft shadow alone (with the line the edge was twice as dark); a node of the event that fired
   * shows its ring instead */
  shadow(): NodeShadow | null {
    if (this.lifted) return { y: 6, blur: 14, a: 0.22, line: 0 }
    return this.lit ? null : { y: 1, blur: 3, a: 0.12, line: 0 }
  }
  /** the quiet status dot before the title (litegraph's title box, in the faint colour) */
  override onDrawTitleBox(ctx: CanvasRenderingContext2D, th: number): void {
    statusDot(ctx, th)
  }
  override onDrawTitleText(ctx: CanvasRenderingContext2D, th: number, size: [number, number]): void {
    ctx.save()
    const fs = titleFont()
    this.drawnFs = fs
    ctx.font = `${fs}px ${FONT}`
    ctx.fillStyle = env.pal.text
    ctx.textBaseline = 'middle'
    ctx.fillText(fitText(ctx, this.title, size[0] - TITLE_X - 10 - codeW(this)), TITLE_X, -th / 2 + 0.5)
    drawCode(ctx, this, size[0] - 4, -th / 2)
    ctx.restore()
  }
  /** each slot: a dot in its type's colour and its name beside it, inside the node */
  private paintSlots(ctx: CanvasRenderingContext2D): void {
    const P = env.pal
    const sh = LiteGraph.NODE_SLOT_HEIGHT
    ctx.save()
    ctx.font = `${LiteGraph.NODE_SUBTEXT_SIZE}px ${FONT}`
    ctx.textBaseline = 'middle'
    const side = (list: Slot[], input: boolean) =>
      list.forEach((sl, i) => {
        const x = input ? SLOT_X : this.size[0] - SLOT_X
        const y = (i + 0.7) * sh
        ctx.fillStyle = P.types[sl.type]
        ctx.beginPath()
        ctx.arc(x, y, SLOT_DOT_R, 0, Math.PI * 2)
        ctx.fill()
        if (!sl.name) return
        ctx.fillStyle = P.sub
        ctx.textAlign = input ? 'left' : 'right'
        ctx.fillText(fitText(ctx, sl.name, this.size[0] / 2 - 24), input ? x + 10 : x - 10, y + 0.5)
      })
    side(this.ins, true)
    side(this.outs, false)
    ctx.restore()
  }

  override onDrawForeground(ctx: CanvasRenderingContext2D): void {
    if (this.flags.collapsed) return
    // folding: the body keeps its open height and goes up under the title (clipped to what is left)
    const W = this.size[0]
    const H = this.ck > 0 ? this.sizeAt(this.m)[1] : this.size[1]
    const P = env.pal
    ctx.save()
    if (this.ck > 0) {
      ctx.beginPath()
      ctx.rect(-4, 0, W + 8, this.size[1])
      ctx.clip()
    }
    this.paintSlots(ctx)
    const y0 = this.slotsH()
    if (this.m > 0.05 && this.hasPreview()) {
      ctx.save()
      ctx.globalAlpha *= Math.min(1, this.m * 1.4 - 0.3)
      this.drawPreview(ctx, 8, y0, W - 16, Math.max(10, H - LINE_H - y0))
      ctx.restore()
    }
    // the one line: a dot in the check's colour, then the score or the verdict
    const ly = H - LINE_H / 2
    const col = checkColor(this.check)
    ctx.beginPath()
    if (this.check === 'none' || this.check === 'not_reached') {
      ctx.strokeStyle = P.faint
      ctx.lineWidth = 1.3
      ctx.arc(14, ly, 3.5, 0, Math.PI * 2)
      ctx.stroke()
    } else {
      ctx.fillStyle = col
      ctx.arc(14, ly, 4, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.font = `11.5px ${FONT}`
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'left'
    ctx.fillStyle = this.check === 'none' || this.check === 'not_reached' ? P.sub : P.text
    const more = this.hasPreview() && this.m < 0.05
    ctx.fillText(fitText(ctx, this.line, W - 30 - (more ? 12 : 0)), 24, ly + 0.5)
    if (more) {
      ctx.fillStyle = P.faint
      ctx.textAlign = 'right'
      ctx.fillText('▸', W - 8, ly + 0.5)
    }
    if (this.lit) {
      ctx.strokeStyle = P.ok
      ctx.lineWidth = 2
      const th = LiteGraph.NODE_TITLE_HEIGHT
      rr(ctx, -2, -th - 2, W + 4, H + th + 4, LiteGraph.ROUND_RADIUS + 2)
      ctx.stroke()
    }
    ctx.restore()
  }

  /** the last picture drawn: shown while the next frame is still loading, so a live run's previews
   * do not blink to the placeholder every step */
  private picture = new HeldPicture()

  private drawPreview(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
    // the boxes, crop, aim and score belong to the new frame: over the old picture, none of them
    const { im, stale } = this.picture.pick(this.frame)
    if (!im) {
      const loading = !!this.frame && !env.failed(this.frame)
      return drawPlaceholder(ctx, x, y, w, h, loading ? (env.online() ? '…' : env.t('canvas.offlineShort')) : env.t('canvas.noFrame'))
    }
    // frame pixels to image pixels (the image may be a thumbnail)
    const f = im.naturalWidth / Math.max(1, this.viewport[0])
    const whole: Region = [0, 0, this.viewport[0], this.viewport[1]]
    const view = this.cat === 'frame' || !this.crop ? whole : around(this.crop, this.viewport)
    const k = Math.min(w / view[2], h / view[3])
    const dw = view[2] * k
    const dh = view[3] * k
    const ox = x + (w - dw) / 2
    const oy = y + (h - dh) / 2
    const map = (px: number, py: number): [number, number] => [ox + (px - view[0]) * k, oy + (py - view[1]) * k]
    ctx.save()
    ctx.fillStyle = env.pal.ph
    rr(ctx, x, y, w, h, 6)
    ctx.fill()
    ctx.clip()
    // the node's own alpha (a folding group fades it) holds for the boxes too; only the picture dims
    const a0 = ctx.globalAlpha
    if (this.dim) ctx.globalAlpha = a0 * 0.6
    ctx.drawImage(im, view[0] * f, view[1] * f, view[2] * f, view[3] * f, ox, oy, dw, dh)
    ctx.globalAlpha = a0
    if (this.recorded && this.cat === 'frame') tagChip(ctx, x + w - 4, y + 4, env.t('canvas.recorded'))
    const box = (r: Region, c: Check) => {
      const [bx, by] = map(r[0], r[1])
      ctx.strokeStyle = checkColor(c)
      ctx.lineWidth = 2
      ctx.strokeRect(bx, by, r[2] * k, r[3] * k)
    }
    if (stale) return ctx.restore()
    if (this.cat === 'frame') for (const b of this.boxes) box(b.region, b.check)
    else if (this.crop) box(this.crop, this.check === 'none' || this.check === 'error' ? 'not_reached' : this.check)
    if (this.aim) {
      const [px, py] = map(this.aim[0], this.aim[1])
      ctx.strokeStyle = env.pal.sel
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.arc(px, py, 7, 0, Math.PI * 2)
      ctx.moveTo(px - 11, py)
      ctx.lineTo(px + 11, py)
      ctx.moveTo(px, py - 11)
      ctx.lineTo(px, py + 11)
      ctx.stroke()
    }
    // the score against its bar: a meter along the bottom of the crop
    if (this.cat === 'det' && this.score !== null && this.bar !== null) {
      const mh = 4
      const my = y + h - mh - 4
      ctx.fillStyle = env.pal.dark ? 'rgba(20,20,24,.75)' : 'rgba(255,255,255,.85)'
      rr(ctx, x + 6, my - 2, w - 12, mh + 4, 3)
      ctx.fill()
      ctx.fillStyle = checkColor(this.check)
      rr(ctx, x + 8, my, Math.max(2, (w - 16) * Math.min(1, Math.max(0, this.score))), mh, 2)
      ctx.fill()
      ctx.fillStyle = env.pal.text
      ctx.fillRect(x + 8 + (w - 16) * Math.min(1, Math.max(0, this.bar)) - 1, my - 2, 2, mh + 4)
    }
    ctx.restore()
  }
}

/** a crop around `r` with room to see what is near it, kept inside the frame */
export function around(r: Region, vp: [number, number]): Region {
  const p = Math.max(14, Math.max(r[2], r[3]) * 0.5)
  const x0 = Math.max(0, r[0] - p)
  const y0 = Math.max(0, r[1] - p)
  const x1 = Math.min(vp[0], r[0] + r[2] + p)
  const y1 = Math.min(vp[1], r[1] + r[3] + p)
  return [x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0)]
}
