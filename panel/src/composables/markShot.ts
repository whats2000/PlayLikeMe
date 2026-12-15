// Pictures for feedback marks: the panel as the author sees it (badges drawn) for the handoff, and
// a small picture of what a mark points at, kept for when the thing is gone. html-to-image draws
// the page; a canvas or a frame under the mark is cut from its own pixels.
import { toCanvas, toSvg } from 'html-to-image'
import type { Rect } from '../domain/markTarget'

/** the composer and floating tips are not part of what the author points at */
const skip = (n: HTMLElement) => !(n instanceof HTMLElement) || !n.matches?.('.ag, .plm-tip, .p-tooltip, [data-mark-skip]')

/** the most PNG bytes the daemon takes for a handoff's screenshot */
export const SHOT_MAX = 8 * 1024 * 1024

/** how long the screenshot may take before the handoff goes without it */
const SHOT_MS = 8000

/** p's value, or null when it fails or takes longer than `ms` */
export function within<T>(p: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((done) => {
    const timer = setTimeout(() => done(null), ms)
    p.then(
      (v) => {
        clearTimeout(timer)
        done(v)
      },
      () => {
        clearTimeout(timer)
        done(null)
      },
    )
  })
}

// html-to-image draws a copy of the page, and a copy is not scrolled: each scrolled box is tagged
// with its offset first, and in the drawn copy its children move up (left) by that much.
const TAG = 'data-plm-scroll'
/** tag every scrolled box under root with "top,left"; returns the function that takes the tags off */
export function markScrolled(root: HTMLElement): () => void {
  const tagged: HTMLElement[] = []
  for (const el of root.querySelectorAll<HTMLElement>('*')) {
    if (el.scrollTop > 0 || el.scrollLeft > 0) {
      el.setAttribute(TAG, `${Math.round(el.scrollTop)},${Math.round(el.scrollLeft)}`)
      tagged.push(el)
    }
  }
  return () => tagged.forEach((el) => el.removeAttribute(TAG))
}
/** the drawn copy (SVG text) with each tagged box's children moved by its offset */
export function unscroll(svg: string): string {
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml')
  const tagged = [...doc.getElementsByTagName('*')].filter((el) => el.hasAttribute(TAG))
  for (const box of tagged) {
    const [top, left] = (box.getAttribute(TAG) ?? '0,0').split(',').map(Number)
    box.removeAttribute(TAG)
    for (const child of box.children) {
      const st = (child.getAttribute('style') ?? '').trim()
      const was = /(?:^|;)\s*transform:\s*([^;]+)/.exec(st)?.[1]?.trim()
      const move = `translate(${-(left || 0)}px, ${-(top || 0)}px)`
      const rest = st.replace(/(?:^|;)\s*transform:\s*[^;]+;?/, ';').replace(/^;+/, '')
      child.setAttribute('style', `${rest}${rest && !rest.endsWith(';') ? ';' : ''} transform: ${move}${was && was !== 'none' ? ` ${was}` : ''};`)
    }
  }
  return new XMLSerializer().serializeToString(doc)
}

/** device px per css px in every mark picture: the display's pixel ratio, at least 1 and at most 2 */
export function shotScale(): number {
  const r = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1
  return Math.min(2, Math.max(1, r))
}

/** the boxes (css px) a mark picture is shown in, each with object-fit: contain - the chip's peek,
 * a 預覽 thumbnail, the gone note's picture; the zoom shows it at its own size */
export const SHOWN = {
  peek: { w: 166, h: 110 },
  pv: { w: 120, h: 64 },
  lost: { w: 96, h: 64 },
} as const

/** css px per css px of the thing, so a w x h thing fills the largest of `boxes` it is shown in
 * and is never below its own size */
function grow(w: number, h: number, boxes: readonly { w: number; h: number }[]): number {
  return Math.max(1, ...boxes.map((b) => Math.min(b.w / Math.max(1, w), b.h / Math.max(1, h))))
}

async function draw(): Promise<string | null> {
  const w = window.innerWidth
  const h = window.innerHeight
  const k = shotScale()
  const off = markScrolled(document.body)
  let url: string
  try {
    url = await toSvg(document.body, { width: w, height: h, filter: skip })
  } finally {
    off()
  }
  const at = url.indexOf(',')
  const svg = unscroll(decodeURIComponent(url.slice(at + 1)))
  const img = new Image()
  img.decoding = 'sync'
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
  await img.decode()
  const c = document.createElement('canvas')
  c.width = Math.round(w * k)
  c.height = Math.round(h * k)
  const ctx = c.getContext('2d')
  if (!ctx) return null
  ctx.fillStyle = getComputedStyle(document.body).backgroundColor || '#fff'
  ctx.fillRect(0, 0, c.width, c.height)
  // the SVG is vector: drawn k times larger it is rasterised at device px, not scaled up
  ctx.drawImage(img, 0, 0, c.width, c.height)
  const png = c.toDataURL('image/png')
  const k2 = png.indexOf(',')
  return k2 >= 0 ? png.slice(k2 + 1) : null
}

/** The whole panel as a PNG (base64, no data: prefix), as the author sees it (scrolled boxes
 * included) at shotScale() device px per css px, or null when it cannot be drawn in time. */
export function panelShot(): Promise<string | null> {
  return within(draw(), SHOT_MS)
}

/** cut `r` (client px) out of a canvas or an image drawn at `on` (client px), at `px` output px per
 * css px - taken from the source's own pixels, scaled down only when they are finer than that */
function cut(src: CanvasImageSource, sw: number, sh: number, on: DOMRect, r: Rect, px: number): string | null {
  const kx = sw / Math.max(1, on.width)
  const ky = sh / Math.max(1, on.height)
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(r.width * px))
  c.height = Math.max(1, Math.round(r.height * px))
  const ctx = c.getContext('2d')
  if (!ctx) return null
  ctx.drawImage(src, (r.x - on.left) * kx, (r.y - on.top) * ky, r.width * kx, r.height * ky, 0, 0, c.width, c.height)
  return c.toDataURL('image/png')
}

/** A picture of what is at `r` now, or null: as large as the largest box it is shown in (or its
 * own size, for the zoom), times shotScale(). */
export async function thumbOf(r: Rect | null): Promise<string | null> {
  if (!r || r.width < 1 || r.height < 1 || typeof document === 'undefined') return null
  const px = shotScale() * grow(r.width, r.height, [SHOWN.peek, SHOWN.pv, SHOWN.lost])
  try {
    const el = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
    if (el instanceof HTMLCanvasElement) return cut(el, el.width, el.height, el.getBoundingClientRect(), r, px)
    const img = el?.closest?.('.fv')?.querySelector('img')
    if (img instanceof HTMLImageElement && img.complete && img.naturalWidth) return cut(img, img.naturalWidth, img.naturalHeight, img.getBoundingClientRect(), r, px)
    const host = el?.closest?.('[data-mark]')
    if (!(host instanceof HTMLElement)) return null
    // a page element is drawn again at the output's own px, so its text is sharp, not scaled up
    const whole = await toCanvas(host, { pixelRatio: px, filter: skip })
    return cut(whole, whole.width, whole.height, host.getBoundingClientRect(), r, px)
  } catch {
    return null
  }
}

/** room kept around a mark in its picture (css px) */
const CROP_PAD = 24

/** Mark `r` (client px) cut from the panel picture `shot` (base64 PNG at shotScale() px per css px)
 * with room around it and its place outlined, as a data URL; null when it cannot be drawn. It keeps
 * the screenshot's own pixels: the zoom shows it at its own size, 預覽 smaller. */
export async function cropOf(shot: string, r: Rect): Promise<string | null> {
  try {
    const img = new Image()
    img.src = `data:image/png;base64,${shot}`
    await img.decode()
    const k = shotScale()
    const x0 = Math.max(0, Math.floor(r.x - CROP_PAD))
    const y0 = Math.max(0, Math.floor(r.y - CROP_PAD))
    const x1 = Math.min(img.naturalWidth / k, Math.ceil(r.x + r.width + CROP_PAD))
    const y1 = Math.min(img.naturalHeight / k, Math.ceil(r.y + r.height + CROP_PAD))
    if (x1 <= x0 || y1 <= y0) return null
    // a thing smaller than 預覽's thumbnail box is drawn larger, not scaled up by the browser
    const px = k * grow(x1 - x0, y1 - y0, [SHOWN.pv])
    const c = document.createElement('canvas')
    c.width = Math.max(1, Math.round((x1 - x0) * px))
    c.height = Math.max(1, Math.round((y1 - y0) * px))
    const ctx = c.getContext('2d')
    if (!ctx) return null
    ctx.drawImage(img, x0 * k, y0 * k, (x1 - x0) * k, (y1 - y0) * k, 0, 0, c.width, c.height)
    ctx.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue('--review').trim() || '#8b5cf6'
    ctx.lineWidth = 2 * k
    ctx.strokeRect((r.x - x0) * px, (r.y - y0) * px, r.width * px, r.height * px)
    return c.toDataURL('image/png')
  } catch {
    return null
  }
}
