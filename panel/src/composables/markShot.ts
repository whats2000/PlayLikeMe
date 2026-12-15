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

async function draw(): Promise<string | null> {
  const w = window.innerWidth
  const h = window.innerHeight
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
  c.width = w
  c.height = h
  const ctx = c.getContext('2d')
  if (!ctx) return null
  ctx.fillStyle = getComputedStyle(document.body).backgroundColor || '#fff'
  ctx.fillRect(0, 0, w, h)
  ctx.drawImage(img, 0, 0, w, h)
  const png = c.toDataURL('image/png')
  const k = png.indexOf(',')
  return k >= 0 ? png.slice(k + 1) : null
}

/** The whole panel as a PNG (base64, no data: prefix), as the author sees it (scrolled boxes
 * included), or null when it cannot be drawn in time. */
export function panelShot(): Promise<string | null> {
  return within(draw(), SHOT_MS)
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

/** room kept around a mark in its picture, and the widest that picture is (css px) */
const CROP_PAD = 24
const CROP_W = 240

/** Mark `r` (client px) cut from the panel picture `shot` (base64 PNG, one px per css px) with room
 * around it and its place outlined, as a data URL; null when it cannot be drawn. */
export async function cropOf(shot: string, r: Rect): Promise<string | null> {
  try {
    const img = new Image()
    img.src = `data:image/png;base64,${shot}`
    await img.decode()
    const x0 = Math.max(0, Math.floor(r.x - CROP_PAD))
    const y0 = Math.max(0, Math.floor(r.y - CROP_PAD))
    const x1 = Math.min(img.naturalWidth, Math.ceil(r.x + r.width + CROP_PAD))
    const y1 = Math.min(img.naturalHeight, Math.ceil(r.y + r.height + CROP_PAD))
    if (x1 <= x0 || y1 <= y0) return null
    const k = Math.min(1, CROP_W / (x1 - x0))
    const c = document.createElement('canvas')
    c.width = Math.max(1, Math.round((x1 - x0) * k))
    c.height = Math.max(1, Math.round((y1 - y0) * k))
    const ctx = c.getContext('2d')
    if (!ctx) return null
    ctx.drawImage(img, x0, y0, x1 - x0, y1 - y0, 0, 0, c.width, c.height)
    ctx.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue('--review').trim() || '#8b5cf6'
    ctx.lineWidth = 2
    ctx.strokeRect((r.x - x0) * k, (r.y - y0) * k, r.width * k, r.height * k)
    return c.toDataURL('image/png')
  } catch {
    return null
  }
}
