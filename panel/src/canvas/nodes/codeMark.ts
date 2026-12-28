// The </> in a title: this runs code of the scenario's own, and a click opens it. Drawn as the |→ is,
// and pressed over the same 22-unit square; with several nodes behind it, how many is beside it.
import { env } from '../env'
import { FONT, LiteGraph } from '../lg'
import { rr } from './draw'

/** what has a </> in its title */
export interface Coded {
  /** the scenario's own nodes in it, each once */
  codes: string[]
  /** the middle of the glyph as last drawn, from the node's left; null when none is */
  codeX: number | null
  hoverCode: boolean
}
const HALF = 11
/** how much room its </> takes in the title (graph units); 0 with none */
export function codeW(n: Pick<Coded, 'codes'>): number {
  const many = env.code ? n.codes.length : 0
  return many > 1 ? 32 : many ? 2 * HALF : 0
}

/** Draw it with its right edge at `right`, and keep where it is for the presses. */
export function drawCode(ctx: CanvasRenderingContext2D, n: Coded, right: number, y: number): void {
  const w = codeW(n)
  n.codeX = w ? right - w + HALF : null
  if (n.codeX === null) return
  const P = env.pal
  ctx.save()
  ctx.translate(n.codeX, y)
  if (n.hoverCode) {
    ctx.fillStyle = P.dark ? 'rgba(255,255,255,.12)' : 'rgba(0,0,0,.07)'
    rr(ctx, -HALF, -HALF, w, 2 * HALF, 5)
    ctx.fill()
  }
  // amber while the scenario waits to be trusted, as its bar is
  const ink = env.code === 'waits' ? P.warn : n.hoverCode ? P.text : P.sub
  ctx.strokeStyle = ink
  ctx.fillStyle = ink
  ctx.lineWidth = 1.6
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.beginPath()
  for (const s of [-1, 1]) {
    ctx.moveTo(3.5 * s, -3.5)
    ctx.lineTo(7 * s, 0)
    ctx.lineTo(3.5 * s, 3.5)
  }
  ctx.moveTo(1.3, -4.5)
  ctx.lineTo(-1.3, 4.5)
  ctx.stroke()
  if (n.codes.length > 1) {
    ctx.font = `600 11px ${FONT}`
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    ctx.fillText(String(n.codes.length), HALF, 0.5)
  }
  ctx.restore()
}

type Placed = Coded & { hidden: boolean; pos: ArrayLike<number> }
/** from where to where it was last drawn (graph x), or null when it is not */
export function codeSpan(n: Placed): [number, number] | null {
  const w = codeW(n)
  if (n.hidden || !w || n.codeX === null) return null
  const x = n.pos[0]! + n.codeX - HALF
  return [x, x + w]
}
/** whether graph point (x, y) is on it: the title's height */
export function codeHit(n: Placed, x: number, y: number): boolean {
  const s = codeSpan(n)
  return !!s && x >= s[0] && x <= s[1] && y >= n.pos[1]! - LiteGraph.NODE_TITLE_HEIGHT && y <= n.pos[1]!
}
