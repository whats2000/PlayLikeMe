// What a feedback mark points at, and finding it under the pointer. The frame viewer, the canvas and
// the timeline draw their own things, so each registers a surface that answers for its pixels;
// everything else on the panel that can be marked carries `data-mark` (its ref) and
// `data-mark-name` (its name), or is one of the panel's named parts (PARTS: the breadcrumb, the
// status, the inspector's header and sections...), found again by what it is.
// A point is asked of the frame viewers first (a frame's own pixels), then the canvases (a node or
// a group), then the timeline (a step), then the innermost markable element under it.
// A dragged box anchors to the most specific thing it holds: frame pixels in the viewer, a part
// of the panel it surrounds (it stays around it as the layout moves), graph space on bare canvas,
// the pane it sits in, and the screen only when nothing holds it.
import { toRaw } from 'vue'
import { t } from '../i18n'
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
  /** `box`: frame pixels [x, y, w, h]; `label`: the labelled box of the frame it is; `at`: a point
   * in frame pixels (shown as a 16 px square on it); `whole`: the whole frame (a point on its viewer
   * outside its pixels), `box` then all of it. `step`: the seq of the step the frame is of (null: a
   * frame of another run); `view`: the part of the frame the viewer showed, frame pixels, when it
   * was zoomed in */
  | {
      kind: 'frame'
      frame: string
      box: [number, number, number, number]
      label?: string
      at?: [number, number]
      whole?: true
      step?: number | null
      view?: [number, number, number, number]
      /** with `whole`: the frame stands for an incident's whole span (除錯 on an incident) - `frame`
       * is its end (the incident's step), `span.head` the last recognised step's frame */
      span?: Span
    }
  /** a free box on the panel, in client px (nothing holds it) */
  | { kind: 'box'; rect: Rect }
  /** a box drawn on the canvas, in graph units at its level (`states` or `state:<id>`): it moves
   * with the canvas as it pans and zooms; `around`: the things it surrounded when drawn */
  | { kind: 'area'; level: string; box: [number, number, number, number]; around?: Ref[] }
  /** a box drawn on a part of the panel (`ref` as domOf finds it, `name` what it is): `edges` - it
   * surrounds the part, `d` its edges' offsets from the part's (left, top, right, bottom), so it
   * stays around it as it moves and grows; `corner` - it sits inside the part, `d` its offset from
   * the part's top left and its own size */
  | { kind: 'around'; ref: string; name: string; fit: Fit; d: [number, number, number, number] }
  /** a step on the timeline (`ref`: `#seq`) */
  | { kind: 'step'; ref: string; seq: number; name: string }
  /** a wire on the canvas at `level` (`states` or `state:<id>`) between `a` and `b` (level 1: two
   * states; level 2: two nodes by their keys), `name` "a ↔ b"; `about`: what it carries (level 1
   * the events of its edges, level 2 its event or the values read every step); `at`: the point
   * pressed, graph units */
  | { kind: 'wire'; level: string; a: string; b: string; name: string; about: Ref[]; at: [number, number] }
/** an incident's span, from the last recognised step (`from`, its state, its frame `head`) to the
 * incident's step (`to`); `gap`: the steps between them */
export interface Span {
  incident: string
  from: number
  to: number
  state: string | null
  head: string | null
  gap: number
}
/** the span a mark stands for, if it is an incident's */
export const spanOf = (t: MarkTarget): Span | null => (t.kind === 'frame' ? (t.span ?? null) : null)
export type Fit = 'edges' | 'corner'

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
  /** the picture `t` is of, whole (a whole-frame mark's frame), when this surface shows it */
  image?(t: MarkTarget): HTMLImageElement | null
}
/** a thing's whole rect and the box it is seen through (null: the window) */
export interface Seen {
  r: Rect
  clip: Rect | null
}
export type SurfaceKind = 'frame' | 'canvas' | 'strip'

const surfaces: Record<SurfaceKind, Set<Surface>> = { frame: new Set(), canvas: new Set(), strip: new Set() }
const ORDER: SurfaceKind[] = ['frame', 'canvas', 'strip']
/** the surface that shows a target of this kind */
const surfaceOf = (t: MarkTarget): SurfaceKind => (t.kind === 'frame' ? 'frame' : t.kind === 'step' ? 'strip' : 'canvas')

/** The surface a target was taken from. A frame may be on screen twice (the frame viewer and the
 * report's strip): its outline goes where it was pressed while that still shows it. */
const takenFrom = new WeakMap<object, Surface>()
function took(t: MarkTarget | null | undefined, s: Surface): MarkTarget | null {
  if (t) takenFrom.set(t, s)
  return t ?? null
}
/** the surfaces that may show `t`, the one it was taken from first */
function showing(t: MarkTarget): Surface[] {
  const all = [...surfaces[surfaceOf(t)]]
  const own = takenFrom.get(toRaw(t))
  return own && all.includes(own) ? [own, ...all.filter((s) => s !== own)] : all
}

/** Register a surface; returns the function that removes it. */
export function addSurface(kind: SurfaceKind, s: Surface): () => void {
  surfaces[kind].add(s)
  return () => surfaces[kind].delete(s)
}

// ---- the panel's named parts ------------------------------------------------------------------
/** one line of an element's words, spaces folded */
const clean = (s: string | null | undefined, n: number) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n)
const words = (el: Element | null | undefined) => clean((el as HTMLElement | null)?.innerText || el?.textContent, 60)
/** the first line of an element's visible words: a name for a piece of chrome */
function firstLine(el: Element): string {
  const lines = String((el as HTMLElement).innerText || el.textContent || '').split('\n').map((x) => x.trim()).filter(Boolean)
  return clean(lines[0], 40)
}
interface Part {
  sel: string
  ref: string
  /** several on the page: told apart (and found again) by their words */
  many?: boolean
  name(el: Element): string
  /** what tells one of `many` apart, where its words do not (a picture's are only its step number); its words by default */
  key?(el: Element): string
}
/** Small, named parts of the panel that can be marked as they are, without a `data-mark` of their
 * own. Blank pane space is none of them, so it is no target. */
/** the title bar's two parts that can be marked: the status and the version chip */
const TITLE_PARTS = '[data-region="titlebar"] .st, [data-region="titlebar"] .vc'
const FLY = '[data-region="incident"]:not([inert])'
const PARTS: Part[] = [
  { sel: '[data-region="titlebar"] .st', ref: 'status', name: (el) => clean(el.getAttribute('aria-label'), 60) || firstLine(el) },
  { sel: '[data-region="titlebar"] .vc', ref: 'versions', name: (el) => clean(el.getAttribute('aria-label'), 60) || firstLine(el) },
  { sel: '[data-region="canvas"] .bc', ref: 'breadcrumb', name: firstLine },
  { sel: '[data-region="canvas"] .cc', ref: 'canvas-controls', name: (el) => el.getAttribute('aria-label') || 'controls' },
  { sel: '[data-region="inspector"] .ih', ref: 'inspector-header', name: (el) => clean(`${words(el.querySelector('.ih-t'))} ${words(el.querySelector('.ih-sub'))}`, 60) },
  { sel: '[data-region="inspector"] .ib .alert', ref: 'alert', many: true, name: words },
  { sel: '[data-region="inspector"] .ib .sec', ref: 'section', many: true, name: words },
  { sel: '[data-region="inspector"] .ib .kv', ref: 'kv', many: true, name: words },
  { sel: '[data-region="inspector"] .ib .row', ref: 'row', many: true, name: words },
  // the incident flyout slides out beside the inspector and is marked as the inspector is; shut (inert), it is behind the inspector and nothing
  { sel: FLY + ' .fly-h', ref: 'incident-header', name: (el) => clean(`${words(el.querySelector('.fly-t'))} ${words(el.querySelector('.fly-s'))}`, 60) },
  // the report's album: its big picture by its caption, a group by its head; a picture of the strip is
  // its step's whole frame (the report says so itself), by its caption only where the step kept none
  { sel: FLY + ' .rep-big', ref: 'incident-picture', name: (el) => clean(el.getAttribute('aria-label'), 60) || 'picture' },
  { sel: FLY + ' .rep-t', ref: 'incident-frame', many: true, name: (el) => clean(el.getAttribute('aria-label'), 60), key: (el) => clean(el.getAttribute('aria-label'), 60) },
  { sel: FLY + ' .ib .rep-gh', ref: 'incident-section', many: true, name: words },
  { sel: FLY + ' .ib .kv', ref: 'incident-kv', many: true, name: words },
  { sel: '[data-region="log"] .evf', ref: 'log-header', name: (el) => el.closest('[aria-label]')?.getAttribute('aria-label') || 'log' },
  // the review's parts are named as the demo names them: the card by its place in the draft, a row
  // by its number and place, the scenario settings pill as such (the other changes' pill by its words)
  {
    sel: '[data-region="inspector"] .ic-card',
    ref: 'review-card',
    many: true,
    name: (el) => {
      const d = (el as HTMLElement).dataset
      return d.i && d.of ? t('rv.mkCard', { i: d.i, n: d.of }) : firstLine(el)
    },
  },
  {
    sel: '[data-region="inspector"] .ic-row',
    ref: 'review-row',
    many: true,
    name: (el) => {
      const p = words(el.querySelector('.ic-rs') ?? el)
      const i = words(el.querySelector('.ic-no'))
      return i ? t('rv.mkRow', { i, p }) : p
    },
  },
  { sel: '[data-region="canvas"] .gc-rvc', ref: 'review-pill', name: (el) => ((el as HTMLElement).dataset.settings === 'true' ? t('rv.mkPill') : words(el)) },
]
const PART_SEL = PARTS.map((p) => p.sel).join(', ')
/** never marked: the marks' own layer, the composer and its full-size picture, open menus and popovers, the health strip */
const OFF = '.mk-layer, .mk-ui, .ag, .pv-zoom, .p-popover, .p-menu, [role="menu"], [data-region="health"]'
/** what marking covers: the work area (canvas and inspector), the log and the timeline - not the
 * title bar (but for its status and version chip, TITLE_PARTS), the bars above the work area or the
 * health strip */
const AREA = '.work, [data-region="log"], [data-region="timeline"]'
/** inside it, what keeps working as usual while marking: the zoom controls, the minimap, the
 * inspector header's buttons, the sashes, the log button, ⏭, the connection dot, and the code
 * reader's tabs, search and 問 AI */
const SPARE = '.cc, [data-mark="minimap"], .ih-btns, [role="separator"], [data-log-button], .tl-live, .hs, .cr-h, .cr-ask, .cr-find'

/** a press here is marking's (while marking): inside the marked area, not one of the spared
 * controls, not blank pane space; of the title bar, its status and version chip */
export function markable(el: Element | null | undefined): boolean {
  if (!el?.closest || el.closest(OFF)) return false
  if (el.closest(TITLE_PARTS)) return true
  if (!el.closest(AREA) || el.closest(SPARE)) return false
  return true
}
/** one of the title bar's parts that can be marked (the rest of the title bar is not marking's) */
export const titlePart = (el: Element | null | undefined): boolean => !!el?.closest?.(TITLE_PARTS)

const partRef = (p: Part, el: Element) => (p.many ? `${p.ref}:${(p.key ?? words)(el)}` : p.ref)
function partOfEl(el: Element): Part | null {
  return PARTS.find((p) => el.matches(p.sel)) ?? null
}
/** the innermost markable element at or around `el`: a `[data-mark]` or one of PARTS */
export function markableAt(el: Element | null | undefined): HTMLElement | null {
  if (!markable(el)) return null
  el = el!
  const m = el.closest<HTMLElement>('[data-mark]')
  const p = PART_SEL ? el.closest<HTMLElement>(PART_SEL) : null
  if (m && p) return m.contains(p) ? p : m
  return m ?? p
}
/** the ref and name a markable element is marked by */
function named(el: HTMLElement): { ref: string; name: string } | null {
  if (el.dataset.mark) return { ref: el.dataset.mark, name: el.dataset.markName || el.getAttribute('aria-label') || el.dataset.mark }
  const p = partOfEl(el)
  if (!p) return null
  const name = p.name(el)
  return name ? { ref: partRef(p, el), name } : null
}

function domAt(x: number, y: number): MarkTarget | null {
  if (typeof document === 'undefined' || typeof document.elementFromPoint !== 'function') return null
  const el = markableAt(document.elementFromPoint(x, y))
  const n = el ? named(el) : null
  return n ? { kind: 'dom', ...n } : null
}

/** The markable thing at client (x, y): frame pixels, then the canvas, then the timeline, then the
 * innermost `[data-mark]` or named part. */
export function hitTest(x: number, y: number): MarkTarget | null {
  for (const k of ORDER)
    for (const s of surfaces[k]) {
      const t = took(s.hit(x, y), s)
      if (t) return t
    }
  return domAt(x, y)
}

// ---- a free box: what holds it -----------------------------------------------------------------
/** a thing a box may anchor to: `hold` - a pane, which only ever holds a box (never "surrounded") */
export interface Holder {
  ref: string
  name: string
  r: Rect
  hold?: boolean
}
export interface Anchor {
  ref: string
  name: string
  fit: Fit
  d: [number, number, number, number]
}
const SLACK = 1
const within = (a: Rect, b: Rect) =>
  a.x >= b.x - SLACK && a.y >= b.y - SLACK && a.x + a.width <= b.x + b.width + SLACK && a.y + a.height <= b.y + b.height + SLACK
const q1 = (v: number) => Math.round(v * 10) / 10
const area = (r: Rect) => r.width * r.height
/** How much of a box has to be on the frame viewer to be a box on the game's frame. */
const MOSTLY = 0.8
/** Box `r` is drawn on `on`, give or take a hand's overshoot: a larger box, whose middle only happens
 * to be there, is of what is around it too. */
export function mostlyOn(r: Rect, on: Rect): boolean {
  const w = Math.min(r.x + r.width, on.x + on.width) - Math.max(r.x, on.x)
  const h = Math.min(r.y + r.height, on.y + on.height) - Math.max(r.y, on.y)
  return w > 0 && h > 0 && w * h >= MOSTLY * area(r)
}

/** What box `r` anchors to: the largest part it surrounds (it stays around it), else the smallest
 * thing it sits inside (kept at its offset from that thing's corner), else nothing. */
export function chooseAnchor(r: Rect, things: Holder[]): Anchor | null {
  const round = (ds: number[]) => ds.map(q1) as [number, number, number, number]
  const held = things.filter((h) => !h.hold && h.r.width > 0 && h.r.height > 0 && within(h.r, r))
  if (held.length) {
    const h = held.reduce((a, b) => (area(b.r) > area(a.r) ? b : a))
    const e = h.r
    return { ref: h.ref, name: h.name, fit: 'edges', d: round([r.x - e.x, r.y - e.y, r.x + r.width - (e.x + e.width), r.y + r.height - (e.y + e.height)]) }
  }
  const holds = things.filter((h) => h.r.width > 0 && h.r.height > 0 && within(r, h.r))
  if (!holds.length) return null
  const h = holds.reduce((a, b) => (area(b.r) < area(a.r) ? b : a))
  return { ref: h.ref, name: h.name, fit: 'corner', d: round([r.x - h.r.x, r.y - h.r.y, r.width, r.height]) }
}
/** Where a box anchored with `fit`/`d` is, on a thing now at `e`. */
export function placeOn(e: Rect, fit: Fit, d: readonly number[]): Rect {
  if (fit === 'corner') return { x: e.x + d[0], y: e.y + d[1], width: d[2], height: d[3] }
  const x = e.x + d[0]
  const y = e.y + d[1]
  return { x, y, width: Math.max(1, e.x + e.width + d[2] - x), height: Math.max(1, e.y + e.height + d[3] - y) }
}
const plainOf = (r: DOMRect | Rect): Rect => ({ x: r.x, y: r.y, width: r.width, height: r.height })
/** the things on the page a box may anchor to: every markable part, and the panes as holders */
function holders(): Holder[] {
  if (typeof document === 'undefined') return []
  const out: Holder[] = []
  const sel = PART_SEL ? `[data-mark], ${PART_SEL}` : '[data-mark]'
  for (const el of document.querySelectorAll<HTMLElement>(sel)) {
    if (el.closest(OFF)) continue
    const n = named(el)
    if (n) out.push({ ...n, r: plainOf(el.getBoundingClientRect()) })
  }
  for (const el of document.querySelectorAll<HTMLElement>('[data-region]')) {
    const k = el.dataset.region!
    // a pane that is shut (inert: the incident flyout, out of sight behind the inspector) holds nothing
    if (k === 'health' || el.closest('[inert]')) continue
    out.push({ ref: `region:${k}`, name: el.getAttribute('aria-label') || k, r: plainOf(el.getBoundingClientRect()), hold: true })
  }
  return out
}
function boxedBy(k: SurfaceKind, r: Rect): MarkTarget | null {
  for (const s of surfaces[k]) {
    const t = took(s.boxed?.(r), s)
    if (t) return t
  }
  return null
}

/** A dragged box, anchored to the most specific thing it holds: frame pixels on the frame viewer,
 * a part of the panel it surrounds, graph units on bare canvas, the pane it sits in; a box on the
 * screen only when nothing holds it. */
export function boxTarget(r: Rect): MarkTarget {
  const fr = boxedBy('frame', r)
  if (fr) return fr
  const a = chooseAnchor(r, holders())
  if (a?.fit === 'edges') return { kind: 'around', ...a }
  const t = boxedBy('canvas', r) ?? boxedBy('strip', r)
  if (t) return t
  if (a) return { kind: 'around', ...a }
  return { kind: 'box', rect: { x: r.x, y: r.y, width: r.width, height: r.height } }
}

/** the element a dom mark (or a box around one) names, if it is on the page: its `data-mark`, a
 * pane (`region:<name>`), or a named part found again by what it is */
export function domOf(ref: string): HTMLElement | null {
  if (typeof document === 'undefined') return null
  const esc = (s: string) => (typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(s) : s.replace(/["\\]/g, '\\$&'))
  const el = document.querySelector<HTMLElement>(`[data-mark="${esc(ref)}"]`)
  if (el) return el
  if (ref.startsWith('region:')) {
    const pane = document.querySelector<HTMLElement>(`[data-region="${esc(ref.slice('region:'.length))}"]`)
    return pane?.matches('[data-region="incident"][inert]') ? null : pane
  }
  for (const p of PARTS) {
    if (p.many ? !ref.startsWith(`${p.ref}:`) : ref !== p.ref) continue
    for (const e of document.querySelectorAll<HTMLElement>(p.sel)) if (!e.closest(OFF) && partRef(p, e) === ref) return e
  }
  return null
}
function shown(el: HTMLElement | null): Rect | null {
  if (!el || !el.isConnected) return null
  const r = el.getBoundingClientRect()
  return r.width > 0 && r.height > 0 ? plainOf(r) : null
}

/** Where `t` is on screen now, or null when it is not shown (another level, step, a closed pane). */
export function rectOf(t: MarkTarget): Rect | null {
  if (t.kind === 'box') return t.rect
  if (t.kind === 'dom') return shown(domOf(t.ref))
  if (t.kind === 'around') {
    const e = shown(domOf(t.ref))
    return e ? placeOn(e, t.fit, t.d) : null
  }
  for (const s of showing(t)) {
    const r = s.rect(t)
    if (r) return r
  }
  return null
}

/** where event `id` is defined in a scenario: in `state` (else the first state that has it), the
 * any-time events or the unknown-screen events - a rule's ref for the agent */
export function eventPath(
  sc: { states: { id: string; events: { id: string }[] }[]; global_events: { id: string }[]; on_unknown: { id: string }[] } | null | undefined,
  id: string,
  state?: string | null,
): string {
  const has = (s: { events: { id: string }[] }) => s.events.some((e) => e.id === id)
  const st = sc?.states.find((s) => s.id === state && has(s)) ?? sc?.states.find(has)
  if (st) return `states.${st.id}.events.${id}`
  if (sc?.global_events.some((e) => e.id === id)) return `global_events.${id}`
  if (sc?.on_unknown.some((e) => e.id === id)) return `on_unknown.${id}`
  return id
}

/** one key per thing, however it was named (steps may share a frame: a whole frame is its step's) */
export function targetKey(t: MarkTarget): string {
  switch (t.kind) {
    case 'dom':
      return `dom:${t.ref}`
    case 'node':
      return `node:${refKey(t.ref)}`
    case 'frame':
      return t.span ? `frame:${t.frame}:span:${t.span.incident}` : t.whole ? `frame:${t.frame}:whole${t.step == null ? '' : `:${t.step}`}` : t.at ? `frame:${t.frame}:@${t.at.join(',')}` : `frame:${t.frame}:${t.box.join(',')}`
    case 'box':
      return `box:${[t.rect.x, t.rect.y, t.rect.width, t.rect.height].map(Math.round).join(',')}`
    case 'area':
      return `area:${t.level}:${t.box.map(Math.round).join(',')}`
    case 'around':
      return `around:${t.ref}:${t.d.map(Math.round).join(',')}`
    case 'step':
      return `step:${t.seq}`
    case 'wire':
      return `wire:${t.level}:${t.a}|${t.b}`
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
    case 'step':
    case 'wire':
      return tg.name
    case 'frame':
      if (tg.span) return tr('mk.span', { a: tg.span.from, b: tg.span.to })
      if (tg.whole) return tr('mk.whole', { n: tg.step ?? '?' })
      if (tg.label) return `${tr('mk.box')} ${tg.label}`
      if (tg.at) return tr('mk.point', { p: `(${tg.at.join(', ')})` })
      return tr('mk.frameBox', { b: `[${tg.box.join(', ')}]` })
    case 'box':
      return tr('mk.box')
    case 'area':
      return tr('mk.area')
    case 'around':
      return `${tr('mk.box')} · ${tg.name}`
  }
}

const plain = (r: Rect): Rect => ({ x: r.x, y: r.y, width: r.width, height: r.height })
/** the nearest box that scrolls its content, around el */
export function scroller(el: HTMLElement): HTMLElement | null {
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
  if (t.kind === 'dom' || t.kind === 'around') {
    const el = domOf(t.ref)
    const r = shown(el)
    if (!r) return null
    const sc = scroller(el!)
    return { r: t.kind === 'around' ? placeOn(r, t.fit, t.d) : r, clip: sc ? plain(sc.getBoundingClientRect()) : null }
  }
  for (const s of showing(t)) {
    const f = s.full?.(t)
    if (f) return f
    const r = s.rect(t)
    if (r) return { r, clip: null }
  }
  return null
}

/** the part of the screen a mark's picture is cut from: a wire's point with room round it, else
 * where the thing is */
export function pictureRect(t: MarkTarget, r: Rect | null): Rect | null {
  if (!r || t.kind !== 'wire') return r
  const cx = r.x + r.width / 2
  const cy = r.y + r.height / 2
  return { x: cx - WIRE_PIC.w / 2, y: cy - WIRE_PIC.h / 2, width: WIRE_PIC.w, height: WIRE_PIC.h }
}
/** a wire mark's picture: this much of the canvas round the point pressed, css px */
const WIRE_PIC = { w: 160, h: 100 }

/** the whole picture `t` is of, as a surface shows it (a whole-frame mark's frame); null when none does */
export function imageOf(t: MarkTarget): HTMLImageElement | null {
  for (const s of surfaces[surfaceOf(t)]) {
    const i = s.image?.(t)
    if (i) return i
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
