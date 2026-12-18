// Small drawing helpers shared by the level-1 nodes and the overlay.
import { env } from '../env'
import { FONT, LiteGraph } from '../lg'
import { titleScale } from '../../domain/viewport'

export function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath()
  ctx.roundRect(x, y, Math.max(0, w), Math.max(0, h), Math.max(0, Math.min(r, w / 2, h / 2)))
}

/** `im` contain-fit inside the box, on the placeholder tone. */
export function drawFit(ctx: CanvasRenderingContext2D, im: HTMLImageElement, x: number, y: number, w: number, h: number): void {
  const k = Math.min(w / im.naturalWidth, h / im.naturalHeight)
  const dw = im.naturalWidth * k
  const dh = im.naturalHeight * k
  ctx.save()
  ctx.fillStyle = env.pal.ph
  rr(ctx, x, y, w, h, 6)
  ctx.fill()
  ctx.clip()
  ctx.drawImage(im, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh)
  ctx.restore()
}

/** The one placeholder for a missing frame: a picture icon and a word, dimmed but readable. */
export function drawPlaceholder(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, text: string): void {
  const z = env.scale
  ctx.save()
  ctx.fillStyle = env.pal.ph
  rr(ctx, x, y, w, h, 6)
  ctx.fill()
  const fs = Math.min(Math.max(12, 11 / z), w / 5, h / 3.2)
  const s = Math.min(Math.max(26, 22 / z), h * 0.4, w * 0.35)
  const cx = x + w / 2
  const cy = y + h / 2 - (h > 60 ? 8 : 0)
  ctx.strokeStyle = env.pal.faint
  ctx.lineWidth = 1.5
  ctx.lineJoin = 'round'
  if (h > 40) {
    rr(ctx, cx - s / 2, cy - s / 2, s, s, s * 0.12)
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(cx - s * 0.17, cy - s * 0.17, s * 0.1, 0, Math.PI * 2)
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(cx - s * 0.38, cy + s * 0.42)
    ctx.lineTo(cx + s * 0.1, cy - s * 0.02)
    ctx.lineTo(cx + s * 0.5, cy + s * 0.3)
    ctx.stroke()
  }
  ctx.fillStyle = env.pal.sub
  ctx.font = `${fs}px ${FONT}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, cx, h > 40 ? cy + s / 2 + fs * 0.9 : cy)
  ctx.restore()
}

/** A quiet tag in the top-right corner of a preview, right-aligned at x. */
export function tagChip(ctx: CanvasRenderingContext2D, x: number, y: number, text: string): void {
  ctx.save()
  ctx.font = `600 10.5px ${FONT}`
  const w = ctx.measureText(text).width + 10
  ctx.fillStyle = env.pal.dark ? 'rgba(20,20,24,.85)' : 'rgba(255,255,255,.92)'
  rr(ctx, x - w, y, w, 16, 4)
  ctx.fill()
  ctx.fillStyle = env.pal.sub
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, x - w + 5, y + 8.5)
  ctx.restore()
}

/** The incident badge, a ! in a disc of radius `r`: red while open, a green ✓ once recovered. It is a
 * button: `hover` lights its (larger) hit area. */
export function badgeGlyph(ctx: CanvasRenderingContext2D, x: number, y: number, kind: 'bad' | 'ok', hover = false, r = 6.5): void {
  const P = env.pal
  const u = r / 6.5
  ctx.save()
  if (hover) {
    // the hit area lit, as the ⤵'s: 24 screen px square
    const h = Math.max(2 * r + 6, 24 / env.scale)
    ctx.fillStyle = P.dark ? 'rgba(255,255,255,.12)' : 'rgba(0,0,0,.07)'
    rr(ctx, x - h / 2, y - h / 2, h, h, 5)
    ctx.fill()
  }
  ctx.fillStyle = kind === 'bad' ? P.bad : P.ok
  ctx.beginPath()
  ctx.arc(x, y, r, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = '#fff'
  ctx.lineWidth = 1.8 * u
  ctx.lineCap = 'round'
  ctx.beginPath()
  if (kind === 'bad') {
    ctx.moveTo(x, y - 3.2 * u)
    ctx.lineTo(x, y + 0.6 * u)
    ctx.moveTo(x, y + 3.2 * u)
    ctx.lineTo(x, y + 3.3 * u)
  } else {
    ctx.moveTo(x - 3 * u, y + 0.2 * u)
    ctx.lineTo(x - 0.8 * u, y + 2.5 * u)
    ctx.lineTo(x + 3.2 * u, y - 2.4 * u)
  }
  ctx.stroke()
  ctx.restore()
}

/** The size a title is drawn at: larger when zoomed out, so it stays readable (titleScale), but
 * never past the size its bar was fitted for (env.k); zoomed in it is its own size again.
 * A title wider than its room is cut with an ellipsis (fitText), never shrunk. */
export function titleFont(base = 13): number {
  return base * Math.min(env.k, titleScale(env.scale))
}

/** The size of the count on a wire: grown with the title bars a fit sized (env.k), not with the
 * zoom, so it never outgrows them. */
export function countFont(): number {
  return Math.round(11 * env.k)
}

/** where a title's status dot sits from the node's left (graph units), and where its text starts */
export const DOT_X = 15
export const TITLE_X = 28
/** The quiet status dot that starts every node title on both levels (the demo's title box): the
 * faint colour, centred on the bar however tall it has grown. */
export function statusDot(ctx: CanvasRenderingContext2D, th: number): void {
  ctx.save()
  ctx.fillStyle = env.pal.faint
  ctx.beginPath()
  ctx.arc(DOT_X, -th / 2, 5, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
}

/** `text` cut with an ellipsis to fit `w` in the current font. */
export function fitText(ctx: CanvasRenderingContext2D, text: string, w: number): string {
  if (ctx.measureText(text).width <= w) return text
  let t = text
  while (t.length > 1 && ctx.measureText(t + '…').width > w) t = t.slice(0, -1)
  return t + '…'
}

/** The soft shadow a node casts, as the approved design draws it (a CSS box-shadow: 0, y, blur,
 * black at `a`), in graph units. It is what sets a white node off the light canvas. `line`: the
 * alpha of the thin line that rings it (EDGE_A, or 0 for none). */
export interface NodeShadow {
  y: number
  blur: number
  a: number
  line: number
}

type Shadowed = { shadow?: () => NodeShadow | null; boundingRect: ArrayLike<number>; pos: ArrayLike<number> }

/** The alpha of the faint black line that rings a node up to zoom 1 (black, so it is near
 * invisible on the dark canvas, as on the board); past zoom 1 it fades as 1/zoom². */
export const EDGE_A = 0.06

/** Set the node's shadow on `ctx` for the fill of its shape (none for a node that shows a ring
 * instead). Canvas shadows are in device px, outside the transform, so the graph units are
 * scaled by it: the shadow grows and shrinks with the zoom, as the design's does. The drop is
 * never under one device px, so zoomed out the edge under the node stays crisp, as the board
 * renders it. */
export function castShadow(node: Pick<Shadowed, 'shadow'>, ctx: CanvasRenderingContext2D): void {
  const s = node.shadow?.()
  if (!s) return
  const k = ctx.getTransform().a
  ctx.shadowColor = `rgba(0,0,0,${s.a})`
  ctx.shadowOffsetX = 0
  ctx.shadowOffsetY = Math.max(1, s.y * k)
  ctx.shadowBlur = s.blur * k
}

/** The 1 device px line just outside a node's shape, title band included: it makes the board's
 * crisp edge where the shadow alone is too soft (zoomed out). Not drawn for a node that shows a
 * ring instead, nor for one whose shadow has no line. */
export function nodeEdge(node: Shadowed, ctx: CanvasRenderingContext2D, dpr = devicePixelRatio()): void {
  const s = node.shadow?.()
  if (!s || !s.line) return
  const k = ctx.getTransform().a
  const z = k / dpr
  const b = node.boundingRect
  const e = 0.5 / k
  ctx.save()
  ctx.beginPath()
  ctx.roundRect(b[0] - node.pos[0] - e, b[1] - node.pos[1] - e, b[2] + 2 * e, b[3] + 2 * e, LiteGraph.ROUND_RADIUS + e)
  ctx.lineWidth = 1 / k
  ctx.strokeStyle = `rgba(0,0,0,${s.line * Math.min(1, 1 / (z * z))})`
  ctx.stroke()
  ctx.restore()
}

const devicePixelRatio = () => (typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1)

let mctx: CanvasRenderingContext2D | null | undefined
/** a text's width at the base title size (13 px); an estimate where there is no canvas (tests) */
export function titleTextW(s: string): number {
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

/** A node's picture across frame changes: while the next frame is still loading it keeps the last
 * one drawn, so a live run's pictures do not blink to the placeholder every step. A frame that
 * failed, or no frame at all, is never covered by an old picture. */
export class HeldPicture {
  private shown: HTMLImageElement | null = null
  /** the picture to draw for `ref`, and whether it is the previous frame's */
  pick(ref: string | null): { im: HTMLImageElement | null; stale: boolean } {
    const fresh = ref ? env.img(ref) : null
    if (fresh) {
      this.shown = fresh
      return { im: fresh, stale: false }
    }
    const stale = !!ref && !env.failed(ref) && !!this.shown
    return { im: stale ? this.shown : null, stale }
  }
}
