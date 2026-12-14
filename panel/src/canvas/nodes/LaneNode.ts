// Level 1: an event that can act in any state (a global event, or an unknown-screen recovery),
// inside the any-time group. It says which lane it is in and how often it fired; it lights on a
// step where it fired.
import { env } from '../env'
import { FONT, LGraphNode, LiteGraph, MONO } from '../lg'
import { EDGE_A, fitText, rr, titleFont, type NodeShadow } from './draw'
import type { FoldGroup } from './FoldGroup'
import { LANE_MIN } from '../../stores/canvas'
import { resizeCorner } from './StateNode'
import { membersGone } from '../groupFold'

export class LaneNode extends LGraphNode {
  static collapsable = false
  eid = ''
  lane: 'global' | 'unknown' = 'global'
  fg: FoldGroup | null = null
  count = 0
  firedNow = false
  /** the title's font size as last drawn (graph units) */
  drawnFs = 0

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
    if (this.hidden) return undefined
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
  paint(): void {
    this.color = env.pal.chip
    this.bgcolor = env.pal.node
  }
  /** the design's pill shadow, 0 1px 2px rgba(0,0,0,.1), and the state's thin line, so it reads
   * like a state on its group tint; one that fired shows its ring instead */
  shadow(): NodeShadow | null {
    return this.firedNow ? null : { y: 1, blur: 2, a: 0.1, line: EDGE_A }
  }
  override onDrawTitleBox(): void {}
  override onDrawTitleText(ctx: CanvasRenderingContext2D, th: number, size: [number, number]): void {
    ctx.save()
    const fs = titleFont()
    this.drawnFs = fs
    ctx.font = `${fs}px ${FONT}`
    ctx.fillStyle = env.pal.text
    ctx.textBaseline = 'middle'
    ctx.fillText(fitText(ctx, this.title, size[0] - 20), 10, -th / 2 + 0.5)
    ctx.restore()
  }
  override onDrawForeground(ctx: CanvasRenderingContext2D): void {
    const [W, H] = this.size
    ctx.save()
    const label = env.t(this.lane === 'global' ? 'canvas.laneGlobal' : 'canvas.laneUnknown')
    ctx.font = `11px ${FONT}`
    const lw = ctx.measureText(label).width + 12
    ctx.fillStyle = env.pal.chip
    rr(ctx, 8, (H - 18) / 2, lw, 18, 9)
    ctx.fill()
    ctx.fillStyle = env.pal.sub
    ctx.textBaseline = 'middle'
    ctx.fillText(label, 14, H / 2 + 0.5)
    ctx.font = `11px ${MONO}`
    ctx.textAlign = 'right'
    ctx.fillStyle = this.firedNow ? env.pal.ok : env.pal.sub
    ctx.fillText(`×${this.count}`, W - 8, H / 2 + 0.5)
    if (this.firedNow) {
      ctx.strokeStyle = env.pal.ok
      ctx.lineWidth = 2
      const th = LiteGraph.NODE_TITLE_HEIGHT
      rr(ctx, -1, -th - 1, W + 2, H + th + 2, 9)
      ctx.stroke()
    }
    ctx.restore()
  }
}
