// Level 1: an event that can act in any state (a global event, or an unknown-screen recovery),
// inside the any-time group. It says which lane it is in and how often it fired; it lights on a
// step where it fired.
import { env } from '../env'
import { FONT, LGraphNode, LiteGraph, MONO } from '../lg'
import { EDGE_A, fitText, rr, statusDot, TITLE_X, titleFont, titleTextW, type NodeShadow } from './draw'
import type { FoldGroup } from './FoldGroup'
import { LANE_MIN } from '../../stores/canvas'
import { resizeCorner } from './StateNode'
import { membersGone } from '../groupFold'
import type { Verdict } from '../../domain/verdict'
import { toneColor } from './level2Nodes'
import { foldedSize, onDot, type NodeFoldable } from '../nodeFold'
import { codeHit, codeW, drawCode, type Coded } from './codeMark'

export class LaneNode extends LGraphNode implements NodeFoldable, Coded {
  static collapsable = false
  eid = ''
  lane: 'global' | 'unknown' = 'global'
  fg: FoldGroup | null = null
  count = 0
  firedNow = false
  /** its verdict at the step (null: the step's record is not here), its words, and dimmed unless it fired */
  verdict: Verdict | null = null
  verdictText = ''
  dim = false
  /** the title's font size as last drawn (graph units) */
  drawnFs = 0
  /** collapse (nodeFold): 0 open .. 1 its title only, and where it is going */
  ck = 0
  folded = false
  /** the scenario's own nodes in it: its </> */
  codes: string[] = []
  codeX: number | null = null
  hoverCode = false
  /** its open size while it is (or is going) collapsed */
  full: [number, number] | null = null

  constructor(title = '') {
    super(title, 'plm/lane')
    this.serialize_widgets = false
    this.resizable = true
  }
  get hidden(): boolean {
    return !!this.fg && membersGone(this.fg)
  }
  override isPointInside(x: number, y: number): boolean {
    return !this.hidden && super.isPointInside(x, y)
  }
  override findResizeDirection(x: number, y: number) {
    // a collapsed node does not resize
    if (this.hidden || this.ck > 0 || codeHit(this, x, y)) return undefined
    return resizeCorner(this.boundingRect, x, y, env.scale)
  }
  override computeSize(out?: [number, number]): [number, number] {
    const s: [number, number] = [LANE_MIN[0], LANE_MIN[1]]
    if (out) {
      out[0] = s[0]
      out[1] = s[1]
    }
    return s as never
  }
  /** its size open: what it unfolds to */
  openSize(): [number, number] {
    return this.full ? [this.full[0], this.full[1]] : [this.size[0], this.size[1]]
  }
  /** set its open size (a reset of the layout): a collapsed node keeps its pill until it unfolds */
  setOpenSize(w: number, h: number): void {
    if (this.ck > 0) this.full = [w, h]
    else this.size = [w, h]
  }
  /** collapsed, it is a pill just wide enough for its name */
  pillW(): number {
    return Math.ceil(TITLE_X + titleTextW(this.title) * env.k + 20 + codeW(this))
  }
  applyFold(): void {
    if (this.ck > 0) {
      this.full ??= [this.size[0], this.size[1]]
      this.size = foldedSize(this.full, this.pillW(), this.ck)
    } else if (this.full) {
      this.size = this.full
      this.full = null
    }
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
  paint(): void {
    this.color = env.pal.chip
    this.bgcolor = env.pal.node
  }
  /** the design's pill shadow, 0 1px 2px rgba(0,0,0,.1), and the state's thin line, so it reads
   * like a state on its group tint; one that fired shows its ring instead */
  shadow(): NodeShadow | null {
    return this.firedNow ? null : { y: 1, blur: 2, a: 0.1, line: EDGE_A }
  }
  /** the quiet status dot that starts every title (the demo's title box): it collapses the node */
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
    // collapsed, one that fired shows a green dot where its ring cannot show
    const dot = !!this.flags.collapsed && this.firedNow
    ctx.fillText(fitText(ctx, this.title, size[0] - TITLE_X - 8 - codeW(this)), TITLE_X, -th / 2 + 0.5)
    drawCode(ctx, this, size[0] - 4 - (dot ? 10 : 0), -th / 2)
    if (dot) {
      ctx.fillStyle = env.pal.ok
      ctx.beginPath()
      ctx.arc(size[0] - 8, -th / 2, 3.5, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.restore()
  }
  override onDrawForeground(ctx: CanvasRenderingContext2D): void {
    if (this.flags.collapsed) return
    // folding: the body keeps its open height and goes up under the title (clipped to what is left)
    const W = this.size[0]
    const H = this.ck > 0 ? this.openSize()[1] : this.size[1]
    ctx.save()
    if (this.ck > 0) {
      ctx.beginPath()
      ctx.rect(-4, 0, W + 8, this.size[1])
      ctx.clip()
    }
    const label = env.t(this.lane === 'global' ? 'canvas.laneGlobal' : 'canvas.laneUnknown')
    ctx.font = `11px ${FONT}`
    const lw = ctx.measureText(label).width + 12
    ctx.fillStyle = env.pal.chip
    rr(ctx, 8, (H - 18) / 2, lw, 18, 9)
    ctx.fill()
    ctx.fillStyle = env.pal.sub
    ctx.textBaseline = 'middle'
    ctx.fillText(label, 14, H / 2 + 0.5)
    // its verdict at this step, in the verdict's colour, after the lane chip (dimmed unless it fired)
    if (this.verdictText) {
      ctx.save()
      if (this.dim) ctx.globalAlpha *= 0.6
      const room = W - (8 + lw + 6) - 40
      const vt = fitText(ctx, this.verdictText, Math.max(0, room - 12))
      const vw = ctx.measureText(vt).width + 12
      ctx.fillStyle = env.pal.chip
      rr(ctx, 8 + lw + 6, (H - 18) / 2, vw, 18, 9)
      ctx.fill()
      ctx.fillStyle = toneColor(this.verdict ? this.verdict.kind : 'not_reached')
      ctx.textAlign = 'left'
      ctx.fillText(vt, 8 + lw + 12, H / 2 + 0.5)
      ctx.restore()
    }
    ctx.font = `11px ${MONO}`
    ctx.textAlign = 'right'
    ctx.fillStyle = this.firedNow ? env.pal.ok : env.pal.sub
    ctx.fillText(`×${this.count}`, W - 8, H / 2 + 0.5)
    ctx.restore()
    if (this.firedNow) {
      // its ring, round what is left of it while it folds
      ctx.save()
      ctx.strokeStyle = env.pal.ok
      ctx.lineWidth = 2
      const th = LiteGraph.NODE_TITLE_HEIGHT
      rr(ctx, -1, -th - 1, W + 2, this.size[1] + th + 2, 9)
      ctx.stroke()
      ctx.restore()
    }
  }
}
