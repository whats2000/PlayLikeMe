// Pictures for feedback marks: each mark's own picture, cut by the panel when it is made - a canvas
// item from the canvas, a frame mark from the frame, a part of the panel by html-to-image on that
// element only (never the whole panel). It is the mark's peek, its 預覽 thumbnail, the picture
// shown when the thing is gone, and the picture the handoff sends for it.
import { toSvg } from 'html-to-image'
import { frameUrl } from '../api/client'
import type { Rect } from '../domain/markTarget'

/** the composer, the marks' own layer and floating tips are not part of what the author points at */
const OVER = '.ag, .mk-layer, .mk-ui, .plm-tip, .p-tooltip, [data-mark-skip]'
const skip = (n: HTMLElement) => !(n instanceof HTMLElement) || !n.matches?.(OVER)

/** the most PNG bytes the daemon takes for one mark's picture */
export const PIC_MAX = 8 * 1024 * 1024

/** how long one picture may take before the mark goes without it */
const PIC_MS = 8000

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
/** tag every scrolled box in root (root included) with "top,left"; returns the function that takes
 * the tags off */
export function markScrolled(root: HTMLElement): () => void {
  const tagged: HTMLElement[] = []
  for (const el of [root, ...root.querySelectorAll<HTMLElement>('*')]) {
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

/** the colour under an element: its own background, else the nearest one behind it, else the page's */
function backdrop(el: HTMLElement): string {
  for (let e: HTMLElement | null = el; e; e = e.parentElement) {
    const c = getComputedStyle(e).backgroundColor
    if (c && c !== 'transparent' && !/^rgba\(.*,\s*0\)$/.test(c)) return c
  }
  return '#fff'
}

/** The copy is drawn alone from its own top left corner: where the page puts the element (its
 * offsets, a margin, a slide) would move it out of its picture, so the report, which is placed from
 * the window's right edge, had only its left part drawn. */
const AT_CORNER = {
  position: 'relative',
  ...Object.fromEntries(
    ['top', 'right', 'bottom', 'left', 'insetBlockStart', 'insetBlockEnd', 'insetInlineStart', 'insetInlineEnd'].map((k) => [k, 'auto']),
  ),
  margin: '0',
  transform: 'none',
} as Partial<CSSStyleDeclaration>

/** `el` alone drawn again by html-to-image at `px` output px per css px (scrolled boxes as the
 * author sees them): vector text and borders at the output's own px, so nothing is scaled up */
async function drawEl(el: HTMLElement, px: number): Promise<HTMLCanvasElement | null> {
  const b = el.getBoundingClientRect()
  const off = markScrolled(el)
  let url: string
  try {
    url = await toSvg(el, { width: b.width, height: b.height, filter: skip, style: AT_CORNER })
  } finally {
    off()
  }
  const svg = unscroll(decodeURIComponent(url.slice(url.indexOf(',') + 1)))
  const img = new Image()
  img.decoding = 'sync'
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
  await img.decode()
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(b.width * px))
  c.height = Math.max(1, Math.round(b.height * px))
  const ctx = c.getContext('2d')
  if (!ctx) return null
  ctx.fillStyle = backdrop(el)
  ctx.fillRect(0, 0, c.width, c.height)
  ctx.drawImage(img, 0, 0, c.width, c.height)
  return c
}

/** what the page shows at (x, y) under the composer, the marks' layer and tips */
function under(x: number, y: number): Element[] {
  const all = typeof document.elementsFromPoint === 'function' ? document.elementsFromPoint(x, y) : [document.elementFromPoint(x, y)]
  return all.filter((e): e is Element => !!e && !e.closest?.(OVER))
}
const SLACK = 1
/** `b` holds all of `r` */
const holds = (b: DOMRect, r: Rect) =>
  b.left <= r.x + SLACK && b.top <= r.y + SLACK && b.right >= r.x + r.width - SLACK && b.bottom >= r.y + r.height - SLACK
/** From `el` up, the first element whose box holds all of `r`, and `r`. Never past a pane (a
 * `[data-region]`): a box that spills out of it is drawn with that pane alone, cut at its edge, so
 * the panel around it is never drawn; nor the page itself. */
function holderOf(el: Element | null, r: Rect): { box: HTMLElement; r: Rect } | null {
  for (let e = el; e && e !== document.body && e !== document.documentElement; e = e.parentElement) {
    if (!(e instanceof HTMLElement)) continue
    const b = e.getBoundingClientRect()
    if (holds(b, r)) return { box: e, r }
    if (e.matches('[data-region]')) {
      const x = Math.max(r.x, b.left)
      const y = Math.max(r.y, b.top)
      const w = Math.min(r.x + r.width, b.right) - x
      const h = Math.min(r.y + r.height, b.bottom) - y
      return w >= 1 && h >= 1 ? { box: e, r: { x, y, width: w, height: h } } : null
    }
  }
  return null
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

async function picture(r: Rect, host: HTMLElement | null): Promise<string | null> {
  const [el] = under(r.x + r.width / 2, r.y + r.height / 2)
  let px = shotScale() * grow(r.width, r.height, [SHOWN.peek, SHOWN.pv, SHOWN.lost])
  // a canvas item from the canvas's own pixels, while all of it is on the canvas
  if (!host && el instanceof HTMLCanvasElement && holds(el.getBoundingClientRect(), r)) return cut(el, el.width, el.height, el.getBoundingClientRect(), r, px)
  // a frame mark from the frame; a box that also holds what is around the frame is a part of the panel
  const img = host ? null : el?.closest?.('.fv')?.querySelector('img')
  if (img instanceof HTMLImageElement && img.complete && img.naturalWidth && holds(img.closest('.fv')!.getBoundingClientRect(), r)) return cut(img, img.naturalWidth, img.naturalHeight, img.getBoundingClientRect(), r, px)
  // a part of the panel: that element alone (or the nearest one holding all of the box drawn on it)
  const held = holderOf(host ?? el ?? null, r)
  if (!held) return null
  if (held.r !== r) px = shotScale() * grow(held.r.width, held.r.height, [SHOWN.peek, SHOWN.pv, SHOWN.lost])
  const drawn = await drawEl(held.box, px)
  return drawn ? cut(drawn, drawn.width, drawn.height, held.box.getBoundingClientRect(), held.r, px) : null
}

/** A picture of what is at `r` now, or null: as large as the largest box it is shown in (or its
 * own size, for the zoom), times shotScale(). `host`: the part of the panel the mark names (it is
 * drawn alone); without one, what the page shows at `r`. Never the whole panel. */
export async function thumbOf(r: Rect | null, host: HTMLElement | null = null): Promise<string | null> {
  if (!r || r.width < 1 || r.height < 1 || typeof document === 'undefined') return null
  return within(picture(r, host).catch(() => null), PIC_MS)
}

/** the long side of a whole-frame mark's picture, at most */
const WHOLE_MAX = 1280
/** A picture of the whole of `img` (a whole-frame mark's frame), at its own pixels up to WHOLE_MAX
 * on its long side; null until it has loaded. */
export function imageThumb(img: HTMLImageElement | null | undefined): string | null {
  if (!img || !img.complete || !img.naturalWidth || !img.naturalHeight || typeof document === 'undefined') return null
  const k = Math.min(1, WHOLE_MAX / Math.max(img.naturalWidth, img.naturalHeight))
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(img.naturalWidth * k))
  c.height = Math.max(1, Math.round(img.naturalHeight * k))
  const ctx = c.getContext('2d')
  if (!ctx) return null
  ctx.drawImage(img, 0, 0, c.width, c.height)
  return c.toDataURL('image/png')
}

/** how long a frame may take to load for a whole-frame mark's picture */
const FRAME_MS = 8000
/** A picture of the whole frame `ref`, loaded from the daemon as the frame viewer loads it, for a
 * whole-frame mark no screen shows now (the viewer is on another frame, or none). Null when the
 * frame cannot be loaded: it is gone (cleared) or the daemon does not answer. */
export async function frameThumb(ref: string): Promise<string | null> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return null
  const img = new Image()
  const loaded = new Promise<boolean>((done) => {
    img.onload = () => done(true)
    img.onerror = () => done(false)
  })
  img.src = frameUrl(ref)
  const ok = await within(loaded, FRAME_MS)
  return ok ? imageThumb(img) : null
}

/** a data: URL's PNG bytes as base64 (what the daemon takes), and how many bytes they are */
export function pngOf(url: string | null | undefined): { b64: string; bytes: number } | null {
  if (!url?.startsWith('data:image/png;base64,')) return null
  const b64 = url.slice('data:image/png;base64,'.length)
  return { b64, bytes: Math.floor((b64.length * 3) / 4) - (b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0) }
}

