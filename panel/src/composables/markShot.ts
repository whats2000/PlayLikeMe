// Pictures for feedback marks: the panel as the author sees it (badges drawn) for the handoff, and
// a small picture of what a mark points at, kept for when the thing is gone. html-to-image draws
// the page; a canvas or a frame under the mark is cut from its own pixels.
import { toCanvas, toPng } from 'html-to-image'
import type { Rect } from '../domain/markTarget'

/** the composer and floating tips are not part of what the author points at */
const skip = (n: HTMLElement) => !(n instanceof HTMLElement) || !n.matches?.('.ag, .plm-tip, .p-tooltip, [data-mark-skip]')

/** The whole panel as a PNG (base64, no data: prefix), or null when it cannot be drawn. */
export async function panelShot(): Promise<string | null> {
  try {
    const url = await toPng(document.body, {
      pixelRatio: 1,
      width: window.innerWidth,
      height: window.innerHeight,
      backgroundColor: getComputedStyle(document.body).backgroundColor || undefined,
      filter: skip,
    })
    const at = url.indexOf(',')
    return at >= 0 ? url.slice(at + 1) : null
  } catch {
    return null
  }
}

const THUMB = 160

/** cut `r` (client px) out of a canvas or an image drawn at `on` (client px), scaled to THUMB */
function cut(src: CanvasImageSource, sw: number, sh: number, on: DOMRect, r: Rect): string | null {
  const kx = sw / Math.max(1, on.width)
  const ky = sh / Math.max(1, on.height)
  const k = Math.min(1, THUMB / Math.max(r.width, r.height, 1))
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(r.width * k))
  c.height = Math.max(1, Math.round(r.height * k))
  const ctx = c.getContext('2d')
  if (!ctx) return null
  ctx.drawImage(src, (r.x - on.left) * kx, (r.y - on.top) * ky, r.width * kx, r.height * ky, 0, 0, c.width, c.height)
  return c.toDataURL('image/png')
}

/** A small picture of what is at `r` now, or null. */
export async function thumbOf(r: Rect | null): Promise<string | null> {
  if (!r || r.width < 1 || r.height < 1 || typeof document === 'undefined') return null
  try {
    const el = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
    if (el instanceof HTMLCanvasElement) return cut(el, el.width, el.height, el.getBoundingClientRect(), r)
    const img = el?.closest?.('.fv')?.querySelector('img')
    if (img instanceof HTMLImageElement && img.complete && img.naturalWidth) return cut(img, img.naturalWidth, img.naturalHeight, img.getBoundingClientRect(), r)
    const host = el?.closest?.('[data-mark]')
    if (!(host instanceof HTMLElement)) return null
    const whole = await toCanvas(host, { pixelRatio: 1, filter: skip })
    return cut(whole, whole.width, whole.height, host.getBoundingClientRect(), r)
  } catch {
    return null
  }
}
