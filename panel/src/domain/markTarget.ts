// What a feedback mark points at, and finding it under the pointer. The frame viewer and the canvas
// draw their own things, so each registers a surface that answers for its pixels; everything else
// on the panel that can be marked carries `data-mark` (its ref) and `data-mark-name` (its name).
// A point is asked of the frame viewers first (a frame's own pixels), then the canvases (a node or
// a group), then the closest `[data-mark]` element under it.
import { refKey, type Ref } from '../stores/selection'

/** a client rect (CSS px); a DOMRect is one */
export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export type MarkTarget =
  | { kind: 'dom'; ref: string; name: string }
  | { kind: 'node'; ref: Ref; name: string }
  /** `box`: frame pixels [x, y, w, h] */
  | { kind: 'frame'; frame: string; box: [number, number, number, number] }
  /** a free box on the panel, in client px */
  | { kind: 'box'; rect: Rect }
  /** a box drawn on the canvas, in graph units at its level (`states` or `state:<id>`): it moves
   * with the canvas as it pans and zooms */
  | { kind: 'area'; level: string; box: [number, number, number, number] }

export interface Surface {
  /** the thing at client (x, y), or null when the point is not on one of this surface's things */
  hit(x: number, y: number): MarkTarget | null
  /** where `t` is on screen now; null when this surface does not show it */
  rect(t: MarkTarget): Rect | null
  /** a dragged client rect that starts on this surface, as a target of its own (frame pixels) */
  boxed?(r: Rect): MarkTarget | null
  /** where `t` is though panned out of view (unclipped), and the area this surface shows it through */
  full?(t: MarkTarget): Seen | null
  /** true while this surface is between two views (a level change playing): what it shows is not final */
  busy?(): boolean
}
/** a thing's whole rect and the box it is seen through (null: the window) */
export interface Seen {
  r: Rect
  clip: Rect | null
}
export type SurfaceKind = 'frame' | 'canvas'

const surfaces: Record<SurfaceKind, Set<Surface>> = { frame: new Set(), canvas: new Set() }
const ORDER: SurfaceKind[] = ['frame', 'canvas']

/** Register a surface; returns the function that removes it. */
export function addSurface(kind: SurfaceKind, s: Surface): () => void {
  surfaces[kind].add(s)
  return () => surfaces[kind].delete(s)
}

function domAt(x: number, y: number): MarkTarget | null {
  if (typeof document === 'undefined' || typeof document.elementFromPoint !== 'function') return null
  const el = document.elementFromPoint(x, y)?.closest?.('[data-mark]')
  if (!(el instanceof HTMLElement) || !el.dataset.mark) return null
  return { kind: 'dom', ref: el.dataset.mark, name: el.dataset.markName || el.getAttribute('aria-label') || el.dataset.mark }
}

/** The markable thing at client (x, y): frame pixels, then the canvas, then a `[data-mark]`. */
export function hitTest(x: number, y: number): MarkTarget | null {
  for (const k of ORDER)
    for (const s of surfaces[k]) {
      const t = s.hit(x, y)
      if (t) return t
    }
  return domAt(x, y)
}

/** A dragged box: frame pixels when it starts on a frame, graph units when on the canvas, else a
 * box on the panel. */
export function boxTarget(r: Rect): MarkTarget {
  for (const k of ORDER)
    for (const s of surfaces[k]) {
      const t = s.boxed?.(r)
      if (t) return t
    }
  return { kind: 'box', rect: { x: r.x, y: r.y, width: r.width, height: r.height } }
}

/** the element a dom mark names, if it is on the page */
export function domOf(ref: string): HTMLElement | null {
  if (typeof document === 'undefined') return null
  const q = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(ref) : ref.replace(/["\\]/g, '\\$&')
  return document.querySelector<HTMLElement>(`[data-mark="${q}"]`)
}

/** Where `t` is on screen now, or null when it is not shown (another level, step, a closed pane). */
export function rectOf(t: MarkTarget): Rect | null {
  if (t.kind === 'box') return t.rect
  if (t.kind === 'dom') {
    const el = domOf(t.ref)
    if (!el || !el.isConnected) return null
    const r = el.getBoundingClientRect()
    return r.width > 0 && r.height > 0 ? { x: r.x, y: r.y, width: r.width, height: r.height } : null
  }
  for (const s of surfaces[t.kind === 'frame' ? 'frame' : 'canvas']) {
    const r = s.rect(t)
    if (r) return r
  }
  return null
}

/** one key per thing, however it was named */
export function targetKey(t: MarkTarget): string {
  switch (t.kind) {
    case 'dom':
      return `dom:${t.ref}`
    case 'node':
      return `node:${refKey(t.ref)}`
    case 'frame':
      return `frame:${t.frame}:${t.box.join(',')}`
    case 'box':
      return `box:${[t.rect.x, t.rect.y, t.rect.width, t.rect.height].map(Math.round).join(',')}`
    case 'area':
      return `area:${t.level}:${t.box.map(Math.round).join(',')}`
  }
}
export const sameTarget = (a: MarkTarget, b: MarkTarget) => targetKey(a) === targetKey(b)

/** is (x, y) inside r */
export const inside = (r: Rect, x: number, y: number) => x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height

type Tr = (key: string, args?: Record<string, unknown>) => string
/** a mark's thing in a few words, as the panel names it */
export function targetName(tg: MarkTarget, tr: Tr): string {
  switch (tg.kind) {
    case 'node':
    case 'dom':
      return tg.name
    case 'frame':
      return tr('mk.frameBox', { b: `[${tg.box.join(', ')}]` })
    case 'box':
      return tr('mk.box')
    case 'area':
      return tr('mk.area')
  }
}

const plain = (r: Rect): Rect => ({ x: r.x, y: r.y, width: r.width, height: r.height })
/** the nearest box that scrolls its content, around el */
function scroller(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const s = getComputedStyle(p)
    if (/(auto|scroll|hidden)/.test(s.overflowY + s.overflowX)) return p
  }
  return null
}
/** Where `t` is, even when scrolled or panned out of view, and what it is seen through: a badge
 * sits on it when the two meet, else at the clip's edge pointing at it. Null: not shown at all. */
export function seenOf(t: MarkTarget): Seen | null {
  if (t.kind === 'box') return { r: t.rect, clip: null }
  if (t.kind === 'dom') {
    const el = domOf(t.ref)
    if (!el || !el.isConnected) return null
    const r = el.getBoundingClientRect()
    if (!(r.width > 0 && r.height > 0)) return null
    const sc = scroller(el)
    return { r: plain(r), clip: sc ? plain(sc.getBoundingClientRect()) : null }
  }
  for (const s of surfaces[t.kind === 'frame' ? 'frame' : 'canvas']) {
    const f = s.full?.(t)
    if (f) return f
    const r = s.rect(t)
    if (r) return { r, clip: null }
  }
  return null
}

/** a surface between two views: badges keep where they were rather than call a thing gone */
export function settling(): boolean {
  for (const k of ORDER) for (const s of surfaces[k]) if (s.busy?.()) return true
  return false
}

// A surface that moves its things without the page knowing (the canvas pans, zooms, redraws) says
// so; whoever draws over it measures again.
const movers = new Set<() => void>()
export function onMoved(cb: () => void): () => void {
  movers.add(cb)
  return () => movers.delete(cb)
}
export function moved(): void {
  for (const cb of movers) cb()
}
