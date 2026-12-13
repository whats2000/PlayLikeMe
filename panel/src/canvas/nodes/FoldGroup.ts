// A group that folds to its title bar (see groupFold.ts): the arrow at the far left of the title,
// the members fade and stop taking clicks while it folds. Its box is fitted to its members by the
// level, never resized by hand.
import { env } from '../env'
import type { Foldable } from '../groupFold'
import { FONT, LGraphGroup, type LGraphNode } from '../lg'
import { rr, titleFont } from './draw'

export const GROUP_TITLE_H = 30
export const GROUP_PAD = 10

export class FoldGroup extends LGraphGroup implements Foldable {
  key: string
  fold = false
  k = 0
  /** what the group holds; dragging the group carries them, folded or not */
  members: LGraphNode[] = []
  /** a tint for the title (the run lit one of its members) */
  lit = false

  constructor(title: string, key: string) {
    super(title)
    this.key = key
    // litegraph's title hit area is font_size * 1.4: match the drawn title bar
    this.font_size = GROUP_TITLE_H / 1.4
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
    const ax = x + 13
    const ay = y + GROUP_TITLE_H / 2
    ctx.translate(ax, ay)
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
    const fs = titleFont(ctx, this.title, w - 34)
    ctx.font = `600 ${fs}px ${FONT}`
    ctx.fillStyle = this.lit ? P.ok : P.text
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'left'
    ctx.fillText(this.title, x + 26, y + GROUP_TITLE_H / 2 + 0.5)
    ctx.restore()
  }
}
