// A group that folds to its title bar (see groupFold.ts): the arrow at the far left of the title,
// the members fade and stop taking clicks while it folds. Its box is fitted to its members by the
// level, never resized by hand.
import { env } from '../env'
import type { Foldable } from '../groupFold'
import { FONT, LGraphGroup, LiteGraph, type LGraphNode } from '../lg'
import { fitText, rr, titleFont } from './draw'

export const GROUP_PAD = 10
/** the title bar's height: a node's, which grows when zoomed out (setTitleK) */
export const groupTitleH = () => LiteGraph.NODE_TITLE_HEIGHT

export class FoldGroup extends LGraphGroup implements Foldable {
  key: string
  fold = false
  k = 0
  /** what the group holds; dragging the group carries them, folded or not */
  members: LGraphNode[] = []
  /** a tint for the title (the run lit one of its members) */
  lit = false
  /** the narrowest the box may be: its title at the current size (set by the level's layout) */
  minW = 0

  constructor(title: string, key: string) {
    super(title)
    this.key = key
    this.fitTitle()
  }

  /** litegraph's title hit area is font_size * 1.4: match the drawn title bar */
  fitTitle(): void {
    this.font_size = groupTitleH() / 1.4
  }

  /** the arrow's width as drawn (graph units) */
  arrowW(): number {
    return 9 * env.k
  }

  override isInResize(): boolean {
    return false
  }

  override recomputeInsideNodes(): void {
    this._children.clear()
    this._nodes.length = 0
    for (const n of this.members) {
      this._children.add(n)
      this._nodes.push(n)
    }
  }

  override draw(_canvas: unknown, ctx: CanvasRenderingContext2D): void {
    const [x, y] = this.pos
    const [w, h] = this.size
    const P = env.pal
    const col = this.lit ? P.ok : P.group
    ctx.save()
    // litegraph draws groups at half alpha: this group sets its own
    ctx.globalAlpha = 1
    rr(ctx, x, y, w, h, 8)
    ctx.globalAlpha = P.dark ? 0.16 : 0.1
    ctx.fillStyle = col
    ctx.fill()
    ctx.globalAlpha = 0.55
    ctx.strokeStyle = col
    ctx.lineWidth = 1
    ctx.stroke()
    ctx.globalAlpha = 1
    // the arrow: ▾ open, ▸ folded, turning with the fold
    const k = env.k
    const th = groupTitleH()
    const ax = x + 13 * k
    const ay = y + th / 2
    ctx.translate(ax, ay)
    ctx.scale(k, k)
    ctx.rotate((-Math.PI / 2) * this.k)
    ctx.fillStyle = P.sub
    ctx.beginPath()
    ctx.moveTo(-4.5, -2.5)
    ctx.lineTo(4.5, -2.5)
    ctx.lineTo(0, 3.5)
    ctx.closePath()
    ctx.fill()
    ctx.restore()
    ctx.save()
    ctx.globalAlpha = 1
    const fs = titleFont()
    ctx.font = `600 ${fs}px ${FONT}`
    ctx.fillStyle = this.lit ? P.ok : P.text
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'left'
    ctx.fillText(fitText(ctx, this.title, w - 26 * k - 8), x + 26 * k, y + th / 2 + 0.5)
    ctx.restore()
  }
}
