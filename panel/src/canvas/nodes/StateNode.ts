// Level 1: one node per state. The title names the state and how long the run stood in it; the
// body is the last frame the state showed up to the current step; the footer is its share of the
// run's time. A state the run has not reached is drawn faint, never hidden.
import { formatDuration } from '../../domain/timelineBands'
import { env, stateColor } from '../env'
import { FONT, LGraphNode, LiteGraph, MONO } from '../lg'
import { badgeGlyph, drawFit, HeldPicture, drawPlaceholder, fitText, rr, statusDot, tagChip, titleFont, titleTextW, TITLE_X, EDGE_A, type NodeShadow } from './draw'
import { foldedSize, onDot, type NodeFoldable } from '../nodeFold'
import { codeHit, codeSpan, codeW, drawCode, type Coded } from './codeMark'
import type { FoldGroup } from './FoldGroup'
import { STATE_MIN } from '../../stores/canvas'
import { membersGone } from '../groupFold'

/** where the body's picture comes from: this run, a recorded run, or nowhere */
export type FrameSource = 'now' | 'prev' | 'never'

export { STATE_MIN }

/** the ❗'s hit area and its lit square (graph units): the |→'s, so both zoom with the node */
export const BADGE_HIT = 22

/** an incident that followed a state: where a click on its ❗ goes (its step) and its tip names */
export interface NodeIncident {
  id: string
  seq: number
  kind: string
  reason: string
  /** the seq of the step the run went on at; null while it has not */
  back?: number | null
}
/** the body, as on the approved demo: a 24 px band on top that the wires' ports sit in (so a port
 * ring is never over the picture), the picture inset 8 px, and a 30 px footer whose bar sits 14 px
 * under the picture */
export const BAND = 24
export const FOOT = 30
const INSET = 8
const BAR_Y = 14
/** the title's base size (graph units): never drawn smaller, zoomed out it grows from it */
const TITLE_BASE = 13

/** the picture's rect in the body, from the body's size */
export const pictureRect = (W: number, H: number): [number, number, number, number] => [INSET, BAND, W - 2 * INSET, Math.max(10, H - BAND - FOOT)]

/** The resize corner under (x, y), as litegraph names it: within about 15 screen px of a corner;
 * the two top corners only count their outer 6 px, so the title stays free. */
export function resizeCorner(b: ArrayLike<number>, x: number, y: number, scale: number): 'NW' | 'NE' | 'SW' | 'SE' | undefined {
  const c = 15 / scale
  const top = 6 / scale
  const bx = b[0]
  const by = b[1]
  const bw = b[2]
  const bh = b[3]
  if (x < bx || y < by || x > bx + bw || y > by + bh) return undefined
  const l = x - bx
  const r = bx + bw - x
  const t = y - by
  const btm = by + bh - y
  if (btm < c && l < c) return 'SW'
  if (btm < c && r < c) return 'SE'
  if (t < top && l < top) return 'NW'
  if (t < top && r < top) return 'NE'
  return undefined
}

export class StateNode extends LGraphNode implements NodeFoldable, Coded {
  static collapsable = false
  sid = ''
  hue = 0
  /** the group it sits in (the may-appear-any-time states), if any */
  fg: FoldGroup | null = null
  /** set by the level from the run at the current step */
  lit = false
  faint = true
  src: FrameSource = 'never'
  frame: string | null = null
  /** the last picture drawn, kept while the next frame loads */
  private picture = new HeldPicture()
  /** where a recorded frame came from */
  prev: { run: string; seq: number } | null = null
  /** the seq of this run's step the frame is from */
  fseq: number | null = null
  dwell: number | null = null
  share = 0
  badge: 'bad' | 'ok' | null = null
  /** the incidents that followed this state, newest first (set by the level from the run) */
  incidents: NodeIncident[] = []
  /** where the ❗ was last drawn: its centre from the node's left edge (graph units), null when none */
  badgeX: number | null = null
  /** the pointer is over the ❗ (its hit area) */
  hoverBadge = false
  /** its events that keep it (no expect, or expecting itself), and the one that fired at the step */
  keep: string[] = []
  keepFired: string | null = null
  anyTime = false
  /** the title's font size as last drawn (graph units), and the dwell drawn beside it ('' when dropped) */
  drawnFs = 0
  drawnDwell = ''
  /** the scenario's own nodes in it: its </> */
  codes: string[] = []
  codeX: number | null = null
  hoverCode = false
  /** the pointer is over the |→ (enter) at the right of the title */
  hoverEnter = false
  /** collapse (nodeFold): 0 open .. 1 its title only, and where it is going */
  ck = 0
  folded = false
  /** its open size while it is (or is going) collapsed */
  full: [number, number] | null = null

  constructor(title = '') {
    super(title, 'plm/state')
    this.serialize_widgets = false
    this.resizable = true
  }

  /** the badge's slot in the title (graph units). Like the |→ it keeps its size when the bar grows, so
   * it zooms with the node */
  badgeW(): number {
    return 18
  }
  /** whether graph point (x, y) is on the ❗: the |→'s 22-unit square, the title's height; never over
   * the |→ */
  badgeHit(x: number, y: number): boolean {
    const b = this.badgeSpan()
    return !!b && x >= b[0] && x <= b[1] && y >= this.pos[1] - LiteGraph.NODE_TITLE_HEIGHT && y <= this.pos[1]
  }
  /** the ❗'s hit area from left to right (graph x), or null when none is drawn */
  badgeSpan(): [number, number] | null {
    if (this.hidden || this.badgeX === null) return null
    const half = BADGE_HIT / 2
    const cx = this.pos[0] + this.badgeX
    // against the </> or the |→ it slides left rather than shrinks
    const over = Math.max(0, cx + half - (codeSpan(this)?.[0] ?? this.pos[0] + this.size[0] - this.enterW() - 2))
    return [cx - half - over, cx + half - over]
  }

  /** hidden inside a folded group: not drawn, not hit */
  get hidden(): boolean {
    return !!this.fg && membersGone(this.fg)
  }
  override isPointInside(x: number, y: number): boolean {
    return !this.hidden && super.isPointInside(x, y)
  }
  override findResizeDirection(x: number, y: number) {
    // a collapsed node does not resize
    if (this.ck > 0) return undefined
    // the |→ overlaps the top-right resize corner; a press on it is the |→'s (enter, or drag the state)
    if (this.hidden || this.enterHit(x, y) || codeHit(this, x, y)) return undefined
    return resizeCorner(this.boundingRect, x, y, env.scale)
  }
  override computeSize(out?: [number, number]): [number, number] {
    const s: [number, number] = [STATE_MIN[0], STATE_MIN[1]]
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
  /** collapsed, it is a pill just wide enough for its name, the incident mark, the </> and the |→ */
  pillW(): number {
    return Math.ceil(TITLE_X + titleTextW(this.title) * env.k + 8 + 18 + this.codeRoom() + this.enterW() + 4)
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
    this.color = stateColor(this.hue, env.pal.dark)
    this.bgcolor = env.pal.node
  }

  /** the design's 0 1px 3px rgba(0,0,0,.14) and the thin line the board renders; the state the run
   * stands in shows its ring instead */
  shadow(): NodeShadow | null {
    return this.lit ? null : { y: 1, blur: 3, a: 0.14, line: EDGE_A }
  }

  /** the quiet status dot, as every level-2 title (level 1 folds groups, so it is not a fold box) */
  override onDrawTitleBox(ctx: CanvasRenderingContext2D, th: number): void {
    statusDot(ctx, th)
  }

  /** the |→ at the right of the title bar, which enters the state: its width (graph units). It keeps
   * its size when the bar grows (as the demo's), so the name has room to grow. */
  enterW(): number {
    return 26
  }
  /** whether graph point (x, y) is on the |→ */
  enterHit(x: number, y: number): boolean {
    if (this.hidden) return false
    const th = LiteGraph.NODE_TITLE_HEIGHT
    const r = this.pos[0] + this.size[0]
    return x >= r - this.enterW() - 2 && x <= r && y >= this.pos[1] - th && y <= this.pos[1]
  }

  /** the room its </> takes between the time and the |→, with a gap before it */
  private codeRoom(): number {
    const w = codeW(this)
    return w && w + 3
  }

  override onDrawTitleText(ctx: CanvasRenderingContext2D, th: number, size: [number, number]): void {
    const w = size[0]
    const y = -th / 2
    ctx.save()
    ctx.textBaseline = 'middle'
    // as the demo: when zoomed out only the name grows (towards titleFont), and only into the room
    // the dwell, the badge, the </> and the |→ leave at their own size; the dwell goes only when the name at
    // its base size does not fit beside it; then the name is cut
    const mono = `11px ${MONO}`
    ctx.font = mono
    // collapsed (and folding), the title keeps the name, the incident mark (or the run's dot), the
    // </> and the |→
    const pill = this.ck > 0
    let dw = this.dwell != null && !pill ? formatDuration(this.dwell) : ''
    const dwW = dw ? ctx.measureText(dw).width : 0
    const badgeW = this.badge ? this.badgeW() : pill && this.lit ? 18 : 0
    const ew = this.enterW()
    const cw = this.codeRoom()
    const base = TITLE_BASE
    ctx.font = `${base}px ${FONT}`
    const baseW = ctx.measureText(this.title).width
    const roomFor = (d: string) => w - TITLE_X - 4 - ew - cw - badgeW - (d ? dwW + 10 : 0)
    if (baseW > roomFor(dw)) dw = ''
    const room = roomFor(dw)
    const fs = Math.max(Math.min(base, titleFont()), Math.min(titleFont(), (base * room) / Math.max(1, baseW)))
    this.drawnFs = fs
    this.drawnDwell = dw
    ctx.font = `${fs}px ${FONT}`
    ctx.fillStyle = env.pal.text
    ctx.textAlign = 'left'
    ctx.fillText(fitText(ctx, this.title, room), TITLE_X, y + 0.5)
    // |→ enter: a level in (menuIcons' `enter`, about its middle)
    const ex = w - ew / 2 - 2
    if (this.hoverEnter) {
      ctx.fillStyle = env.pal.dark ? 'rgba(255,255,255,.12)' : 'rgba(0,0,0,.07)'
      rr(ctx, ex - 11, y - 11, 22, 22, 5)
      ctx.fill()
    }
    ctx.save()
    ctx.translate(ex, y)
    ctx.strokeStyle = this.hoverEnter ? env.pal.text : env.pal.sub
    ctx.lineWidth = 1.6
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.beginPath()
    ctx.moveTo(-5.5, -5)
    ctx.lineTo(-5.5, 5)
    ctx.moveTo(-2, 0)
    ctx.lineTo(5.5, 0)
    ctx.moveTo(2, -3.5)
    ctx.lineTo(5.5, 0)
    ctx.lineTo(2, 3.5)
    ctx.stroke()
    ctx.restore()
    let x = w - 6 - ew
    drawCode(ctx, this, x + 2, y)
    x -= cw
    if (dw) {
      ctx.font = mono
      ctx.fillStyle = env.pal.sub
      ctx.textAlign = 'right'
      ctx.fillText(dw, x, y + 0.5)
      x -= dwW + 10
    }
    this.badgeX = null
    if (this.badge) {
      // in its slot, which ends where the dwell (or the |→) begins
      this.badgeX = x - 6
      badgeGlyph(ctx, this.badgeX, y, this.badge, this.hoverBadge)
    } else if (pill && this.lit) {
      // the state the run stands in, collapsed: a green dot where its ring cannot show
      ctx.fillStyle = env.pal.ok
      ctx.beginPath()
      ctx.arc(x - 6, y, 3.5, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.restore()
  }

  override onDrawForeground(ctx: CanvasRenderingContext2D): void {
    if (this.flags.collapsed) return
    // folding: the body keeps its open height and goes up under the title (clipped to what is left)
    const W = this.size[0]
    const H = this.ck > 0 ? this.openSize()[1] : this.size[1]
    const [px, py, pw0, ph] = pictureRect(W, H)
    const t = env.t
    ctx.save()
    if (this.ck > 0) {
      ctx.beginPath()
      ctx.rect(-4, 0, W + 8, this.size[1])
      ctx.clip()
    }
    const { im } = this.picture.pick(this.src !== 'never' ? this.frame : null)
    if (im) {
      drawFit(ctx, im, px, py, pw0, ph)
      if (this.src === 'prev') tagChip(ctx, W - 12, py + 4, t('canvas.recorded'))
    } else {
      const loading = !!this.frame && !env.failed(this.frame)
      drawPlaceholder(ctx, px, py, pw0, ph, loading ? (env.online() ? '…' : t('canvas.offlineShort')) : t('canvas.noFrame'))
    }
    // footer: the share of the run's time spent here, then the events that keep the state: a
    // count, or the one that fired at the step by name, in green
    const fy = py + ph + BAR_Y
    const ktxt = this.keep.length ? `⟲ ${this.keepFired ?? this.keep.length}` : ''
    ctx.font = `11px ${FONT}`
    const kw = ktxt ? Math.min(W - 60, ctx.measureText(ktxt).width + 12) : 0
    if (kw > 0) {
      const kx = W - 8 - kw
      const ky = fy + 2.5 - 9
      ctx.save()
      rr(ctx, kx, ky, kw, 18, 9)
      ctx.fillStyle = env.pal.chip
      ctx.fill()
      if (this.keepFired) {
        ctx.strokeStyle = env.pal.ok
        ctx.lineWidth = 1.2
        ctx.stroke()
      }
      ctx.clip()
      ctx.fillStyle = this.keepFired ? env.pal.ok : env.pal.sub
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      ctx.fillText(ktxt, kx + 6, ky + 9.5)
      ctx.restore()
    }
    const kr = kw > 0 ? kw + 6 : 0
    ctx.font = `11px ${MONO}`
    const pct = this.dwell != null ? `${Math.round(this.share * 100)}%` : ''
    const pw = pct ? ctx.measureText(pct).width + 8 : 0
    const bw = W - 16 - pw - kr
    ctx.fillStyle = env.pal.ph
    rr(ctx, 8, fy, bw, 5, 2.5)
    ctx.fill()
    if (this.share > 0) {
      ctx.fillStyle = this.lit ? env.pal.ok : env.pal.past
      rr(ctx, 8, fy, Math.max(5, bw * this.share), 5, 2.5)
      ctx.fill()
    }
    if (pct) {
      ctx.fillStyle = env.pal.sub
      ctx.textAlign = 'right'
      ctx.textBaseline = 'middle'
      ctx.fillText(fitText(ctx, pct, pw), W - 8 - kr, fy + 3)
    }
    if (this.lit) {
      ctx.strokeStyle = env.pal.ok
      ctx.lineWidth = 2.5
      rr(ctx, -1, -LiteGraph.NODE_TITLE_HEIGHT - 1, W + 2, H + LiteGraph.NODE_TITLE_HEIGHT + 2, LiteGraph.ROUND_RADIUS + 1)
      ctx.stroke()
    }
    ctx.restore()
  }
}
