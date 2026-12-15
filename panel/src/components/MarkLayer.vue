<script setup lang="ts">
// Feedback marks on the panel. While marking (📍 in the composer) the bar above the work area says
// so, with how many lines were added and 完成; things are outlined with their name as the pointer
// passes, a click marks one (again: takes it back) and a drag of more than 5 px marks a free box.
// Alt+click (Alt+drag) anywhere marks once without entering marking: nothing on the page moves. A
// press that marks never reaches what is under it: while marking that is any press in the work
// area, the log and the timeline, buttons there too, but for the zoom controls, the sashes and a
// few others (takes); the title bar and the composer still work as usual. The thing marked is the
// one under the press (not the release).
// Each mark has a numbered badge on its thing; at the edge of the pane, pointing at it, when it is
// scrolled or panned out of view; or a grey one at the canvas' top left that says why (another
// step, level, run, a closed pane, gone). Hovering a badge outlines its thing, or where the click
// goes, and moves nothing; a click or Enter goes there (marks.goTo).
import Button from 'primevue/button'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { vTooltip } from '../directives/tooltip'
import { isOn, register } from '../domain/escStack'
import { boxTarget, hitTest, markable, onMoved, rectOf, sameTarget, seenOf, settling, targetName, type MarkTarget, type Rect } from '../domain/markTarget'
import { motionMs } from '../canvas/motion'
import { useMarks, type Mark, type Where } from '../stores/marks'

const { t } = useI18n()
const marks = useMarks()

const tok = (n: number) => `@${t('mk.word')}${n}`
const CIRCLED = '①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳'
const numeral = (n: number) => CIRCLED[n - 1] ?? String(n)
const nameOf = (tg: MarkTarget) => targetName(tg, t)

// ---- what marking takes ---------------------------------------------------------------------
// While marking, a press in the work area, the log or the timeline is marking's, a button there
// too (a rule row is marked, not opened); the zoom controls, the inspector header's buttons, the
// sashes, the log button, ⏭ and the connection dot keep working (markable). Alt+press takes any
// press but those on the title bar, the composer, menus, popovers, toasts and the marks' own UI.
const UI = '[data-region="titlebar"], .ag, .mk-ui, .mk-w, .p-popover, .p-menu, [role="menu"], .gc-toast'
const inUi = (el: Element | null) => !!el?.closest?.(UI)
/** a press here is the mark's: marking takes the marked area, Alt+press anything but the UI */
function takes(el: Element | null, alt: boolean): boolean {
  if (inUi(el)) return false
  return marks.picking ? markable(el) : alt
}

// ---- hover, press, drag -----------------------------------------------------------------------
const active = computed(() => marks.picking || marks.alt)
const hover = shallowRef<{ t: MarkTarget; r: Rect } | null>(null)
const dragBox = shallowRef<Rect | null>(null)
/** a press that marks: where it began and the thing under it then (the page may move before the
 * release; the thing pressed is the thing marked) */
let press: { x: number; y: number; moved: boolean; at: MarkTarget | null } | null = null
let eatClick = false
const DRAG_PX = 5

const boxOf = (x0: number, y0: number, x1: number, y1: number): Rect => ({
  x: Math.min(x0, x1),
  y: Math.min(y0, y1),
  width: Math.abs(x1 - x0),
  height: Math.abs(y1 - y0),
})

/** a box the author drew (not a picked thing) */
const drawn = (t: MarkTarget): boolean =>
  t.kind === 'box' || t.kind === 'area' || t.kind === 'around' || (t.kind === 'frame' && !t.at && !t.label)
/** what a press here would take: a drawn box under the pointer (the smallest wins), so a second
 * press inside it takes it back; else the thing under the pointer */
function hitAt(x: number, y: number): MarkTarget | null {
  let best: MarkTarget | null = null
  let area = Infinity
  for (const m of marks.marks) {
    if (!drawn(m.target)) continue
    const r = rectOf(m.target)
    if (!r || x < r.x || x > r.x + r.width || y < r.y || y > r.y + r.height) continue
    if (r.width * r.height < area) {
      area = r.width * r.height
      best = m.target
    }
  }
  return best ?? hitTest(x, y)
}
function look(x: number, y: number, el: Element | null): void {
  if (!active.value || inUi(el) || !markable(el)) {
    hover.value = null
    return
  }
  const tg = hitAt(x, y)
  const r = tg ? rectOf(tg) : null
  hover.value = tg && r ? { t: tg, r } : null
}
function onMove(e: PointerEvent): void {
  if (press) {
    if (!press.moved && Math.hypot(e.clientX - press.x, e.clientY - press.y) > DRAG_PX) press.moved = true
    if (press.moved) {
      dragBox.value = boxOf(press.x, press.y, e.clientX, e.clientY)
      hover.value = null
    }
    e.stopPropagation()
    return
  }
  look(e.clientX, e.clientY, e.target as Element | null)
}
function onDown(e: PointerEvent): void {
  const el = e.target as Element | null
  // the note box open after an Alt mark closes on a press elsewhere (the press still does its thing)
  if (!marks.picking && !e.altKey && marks.editing !== null && !el?.closest?.('.mk-nb')) marks.editing = null
  if (e.button !== 0 || !takes(el, e.altKey)) return
  e.preventDefault()
  e.stopPropagation()
  eatClick = false
  press = { x: e.clientX, y: e.clientY, moved: false, at: hitAt(e.clientX, e.clientY) }
}
function onUp(e: PointerEvent): void {
  const p = press
  if (!p) return
  press = null
  e.preventDefault()
  e.stopPropagation()
  // the click this press makes follows at once; nothing later is eaten
  eatClick = true
  setTimeout(() => (eatClick = false), 0)
  dragBox.value = null
  const tg = p.moved ? boxTarget(boxOf(p.x, p.y, e.clientX, e.clientY)) : p.at
  if (tg) {
    if (marks.picking) marks.toggle(tg)
    else marks.markOnce(tg)
  }
  look(e.clientX, e.clientY, e.target as Element | null)
}
/** the click (and double-click) of a press that marked is the mark's, not the page's */
function onClick(e: MouseEvent): void {
  if (!eatClick && !(marks.picking && e.type === 'dblclick' && takes(e.target as Element | null, false))) return
  eatClick = false
  e.preventDefault()
  e.stopPropagation()
}
function onKey(e: KeyboardEvent): void {
  if (marks.alt !== e.altKey) {
    marks.alt = e.altKey
    if (!marks.alt && !marks.picking) hover.value = null
  }
  if (e.type === 'keydown') undoKey(e)
  kick()
}
/** Ctrl+Z / Ctrl+Shift+Z (Ctrl+Y) anywhere but a text field, while marking or with marks or a note
 * open: the composer's history steps (an Alt+click mark is taken back from the page) */
function undoKey(e: KeyboardEvent): void {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return
  const k = e.key.toLowerCase()
  if (k !== 'z' && k !== 'y') return
  if (!marks.picking && !marks.marks.length && marks.editing === null) return
  const el = e.target as HTMLElement | null
  if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return
  e.preventDefault()
  e.stopImmediatePropagation()
  if (k === 'y' || e.shiftKey) marks.redo()
  else marks.undo()
}
function onBlur(): void {
  marks.alt = false
  press = null
  dragBox.value = null
  if (!marks.picking) hover.value = null
}
watch(
  () => marks.picking,
  (on) => {
    if (!on) {
      hover.value = null
      dragBox.value = null
      press = null
    }
  },
)
// Esc: a menu open over marking closes first (its own layer), then marking ends
const offEsc = register(
  'marking',
  () => marks.picking && !isOn('popover'),
  () => marks.stop(),
)

/** the hover outline's words: the thing's name, or that a click takes its mark back */
const hoverLabel = computed(() => {
  const h = hover.value
  if (!h) return ''
  const had = marks.marks.find((m) => sameTarget(m.target, h.t))
  if (had) return t('mk.again', { tok: tok(had.n) })
  return nameOf(h.t)
})
/** the name goes below its outline when above would leave the work area (under the bars) or
 * cover the open note box */
const nameBelow = computed(() => {
  const h = hover.value
  if (!h) return false
  const ty = h.r.y - 20
  if (ty < lid.value) return true
  const na = noteAt.value
  if (!na) return false
  const tw = Math.min(240, hoverLabel.value.length * 7 + 16)
  const x = h.r.x + 14
  return x < na.x + NOTE_W && x + tw > na.x && ty < na.y + NOTE_H && ty + 18 > na.y
})
const hoverAgain = computed(() => !!hover.value && marks.marks.some((m) => sameTarget(m.target, hover.value!.t)))

// ---- where each mark is now: measured when something changes, for a short while after --------
type Dir = 'left' | 'right' | 'up' | 'down'
interface Placed {
  m: Mark
  /** the part of its thing in view; null when none is */
  r: Rect | null
  /** in its pane but scrolled or panned out of view: the badge at the pane's edge, pointing at it */
  edge: { x: number; y: number; dir: Dir } | null
  /** away: the short tag on its grey badge */
  why: string | null
  /** away: the whole reason (its tip) */
  long: string | null
  /** made on another step than the one shown: that step */
  other: number | null
  where: Where | null
}
const placed = shallowRef<Placed[]>([])
/** the bottom of the title bar and of the bars under it: badges stay below */
const lid = ref(0)
const BADGE = 20

function cut(a: Rect, b: Rect | null): Rect | null {
  if (!b) return a
  const x0 = Math.max(a.x, b.x)
  const y0 = Math.max(a.y, b.y)
  const x1 = Math.min(a.x + a.width, b.x + b.width)
  const y1 = Math.min(a.y + a.height, b.y + b.height)
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : null
}
const clampN = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
function edgeOf(r: Rect, c: Rect): { x: number; y: number; dir: Dir } {
  const cx = r.x + r.width / 2
  const cy = r.y + r.height / 2
  const dir: Dir = cx > c.x + c.width ? 'right' : cx < c.x ? 'left' : cy < c.y ? 'up' : 'down'
  return {
    x: clampN(cx - BADGE / 2, c.x + 2, c.x + c.width - BADGE - 2),
    y: clampN(cy - BADGE / 2, c.y + 2, c.y + c.height - BADGE - 2),
    dir,
  }
}
function bottomOf(q: string): number {
  const el = document.querySelector(q)
  if (!el) return 0
  const r = el.getBoundingClientRect()
  return r.height > 0 ? r.bottom : 0
}
/** a thing not found on screen: the canvas folded away, a node no longer drawn, or its place gone */
function goneWhy(m: Mark): { why: string; long: string } {
  const tg = m.target
  if (tg.kind === 'node' || tg.kind === 'area') {
    const cv = document.querySelector('[data-region="canvas"]')?.getBoundingClientRect()
    if (cv && (cv.width < 4 || cv.height < 4)) return { why: t('mk.tagCanvas'), long: t('mk.goneCanvas') }
    if (tg.kind === 'node') return { why: t('mk.tagNode'), long: t('mk.goneNode') }
  }
  return { why: t('mk.gone'), long: t('mk.gone') }
}
function measure(): void {
  lid.value = Math.max(bottomOf('[data-region="titlebar"]'), bottomOf('.mk-w'), bottomOf('.rvb-w'))
  const was = new Map(placed.value.map((p) => [p.m.n, p]))
  const hold = settling()
  placed.value = marks.marks.map((m) => {
    const why = marks.away(m)
    if (why) return { m, r: null, edge: null, why, long: marks.awayWhy(m), other: null, where: marks.whereTo(m) }
    const seen = seenOf(m.target)
    if (!seen) {
      const old = was.get(m.n)
      if (hold && old && !old.why) return { ...old, m }
      return { m, r: null, edge: null, ...goneWhy(m), other: null, where: null }
    }
    const r = cut(seen.r, seen.clip)
    return { m, r, edge: r || !seen.clip ? null : edgeOf(seen.r, seen.clip), why: null, long: null, other: marks.otherStep(m), where: null }
  })  // the note box goes with its mark: off screen (grey, or at the edge), it closes
  const ed = marks.editing
  const pe = ed === null || hold ? null : placed.value.find((p) => p.m.n === ed)
  if (pe && !pe.r) marks.editing = null
  followNote()
}
let raf = 0
let until = 0
const FOLLOW_MS = 400
/** measure now and each frame for a little while (a pane sliding, a level changing) */
function kick(): void {
  until = Math.max(until, performance.now() + FOLLOW_MS)
  if (!raf) raf = requestAnimationFrame(loop)
}
function loop(): void {
  measure()
  raf = performance.now() < until || settling() ? requestAnimationFrame(loop) : 0
}
watch(
  () => [marks.marks, marks.picking, marks.editing, marks.marks.map((m) => marks.away(m)).join('|')] as const,
  () => {
    measure()
    kick()
  },
)
const offMoved = onMoved(kick)
let ro: ResizeObserver | undefined
let mo: MutationObserver | undefined
const watched = new WeakSet<Element>()
function watchRegions(): void {
  if (!ro) return
  for (const el of document.querySelectorAll('[data-region]'))
    if (!watched.has(el)) {
      watched.add(el)
      ro.observe(el)
      kick()
    }
}

/** where badges of things not on screen line up: after the canvas' breadcrumb, inside the canvas
 * (else the window), clear of the zoom controls, the composer and the open note box */
function shelf(): { x: number; y: number; area: Rect; obstacles: Rect[] } {
  const box = (q: string) => {
    const r = document.querySelector(q)?.getBoundingClientRect()
    return r && r.width > 0 && r.height > 0 ? { x: r.x, y: r.y, width: r.width, height: r.height } : null
  }
  const vw = typeof window === 'undefined' ? 1200 : window.innerWidth
  const vh = typeof window === 'undefined' ? 800 : window.innerHeight
  const cv = box('[data-region="canvas"]')
  const area = cv && cv.width > 60 && cv.height > 60 ? cv : { x: 0, y: lid.value, width: vw, height: vh - lid.value }
  const bc = box('[data-region="canvas"] .bc')
  const obstacles = [box('[data-region="canvas"] .cc'), box('.ag'), box('.mk-nb')].filter((r): r is Rect => !!r)
  return { x: (bc ? bc.x + bc.width : area.x) + 8, y: area.y + 8, area, obstacles }
}
const ROW = 28
/** each mark's own outline on its thing while that is in view (dashed when made on another step;
 * lit while its badge or token is hovered) - a badge never stands without its thing outlined */
const outlines = computed(() =>
  placed.value
    .filter((p): p is Placed & { r: Rect } => !!p.r && p.r.width >= 1 && p.r.height >= 1)
    .map((p) => ({ n: p.m.n, r: p.r, other: p.other !== null, hot: (peek.value ?? marks.hovered) === p.m.n })),
)
const badges = computed(() => {
  const vw = typeof window === 'undefined' ? 1200 : window.innerWidth
  const vh = typeof window === 'undefined' ? 800 : window.innerHeight
  const top = lid.value + 2
  const sh = shelf()
  const right = sh.area.x + sh.area.width - 8
  let sx = sh.x
  let sy = sh.y
  return placed.value.map(({ m, r, edge, why, long, other }) => {
    const away = !r && !edge
    let x: number
    let y: number
    if (r) {
      x = r.x - BADGE / 2
      y = r.y - BADGE / 2
    } else if (edge) {
      ;({ x, y } = edge)
    } else {
      // the next free place on the shelf: past a control in the way, else on a new row
      const w = BADGE + 6 + (why ? Math.min(160, why.length * 7 + 10) : 0)
      const hit = () => sx + w > right || sh.obstacles.some((b) => meets({ x: sx, y: sy, width: w, height: BADGE }, b))
      for (let k = 0; k < 12 && hit(); k++) {
        const b = sh.obstacles.find((o) => meets({ x: sx, y: sy, width: w, height: BADGE }, o))
        if (b && sx < b.x && b.x + b.width + 8 + w <= right) sx = b.x + b.width + 8
        else {
          sx = sh.area.x + 8
          sy += ROW
        }
      }
      x = sx
      y = sy
      sx += w
    }
    x = clampN(x, 2, vw - BADGE - 2)
    y = clampN(y, top, vh - BADGE - 2)
    const base = t('mk.badgeTip', { tok: tok(m.n), x: nameOf(m.target) })
    const tip = edge
      ? t('mk.edge', { tok: tok(m.n) })
      : away && long
        ? `${base} · ${long}`
        : other !== null
          ? `${base} · ${t('mk.otherStep', { n: other })}`
          : base
    return { n: m.n, x, y, away, edge: edge?.dir ?? null, why, tip, other }
  })
})

// ---- badge hover, or a token hovered in the composer: a dashed outline only; goTo ------------
const peek = ref<number | null>(null)
const GOES: Record<Where, string> = {
  run: '[data-region="titlebar"] .scn',
  canvas: '[data-region="canvas"]',
  timeline: '[data-region="timeline"]',
  inspector: '[data-region="titlebar"] .tb-insp',
  log: '[data-log-button]',
}
const peekRect = computed((): Rect | null => {
  const n = peek.value ?? marks.hovered
  if (n === null) return null
  const p = placed.value.find((x) => x.m.n === n)
  if (!p) return null
  if (p.r) return p.r
  // not on screen: where the click goes first
  const el = p.where ? document.querySelector(GOES[p.where]) : null
  const r = el?.getBoundingClientRect()
  return r && r.width > 0 && r.height > 0 ? { x: r.x, y: r.y, width: r.width, height: r.height } : null
})
function go(n: number): void {
  peek.value = null
  void marks.goTo(n)
}

// ---- the flash after goTo: the outline lights once (a static highlight for 1 s, reduced motion) -
const flashing = shallowRef<{ n: number; k: number } | null>(null)
let flashTimer: ReturnType<typeof setTimeout> | undefined
watch(
  () => marks.flash,
  (f) => {
    clearTimeout(flashTimer)
    flashing.value = f
    if (f) flashTimer = setTimeout(() => (flashing.value = null), Math.max(1000, motionMs() * 4))
  },
)
const flashRect = computed(() => {
  const f = flashing.value
  return f ? (placed.value.find((p) => p.m.n === f.n)?.r ?? null) : null
})

// ---- the note box beside the newest mark (marking, or after an Alt mark) -----------------------
const noteEl = ref<HTMLInputElement | null>(null)
const editingMark = computed(() => (marks.editing !== null ? (placed.value.find((p) => p.m.n === marks.editing) ?? null) : null))
const note = computed({
  get: () => (editingMark.value ? marks.noteOfRaw(editingMark.value.m.n) : ''),
  set: (v: string) => {
    if (marks.editing !== null) marks.setNote(marks.editing, v)
  },
})
const NOTE_W = 260
const NOTE_H = 30
const meets = (a: Rect, b: Rect) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
/** how much of a and b overlap (px²) */
function over(a: Rect, b: Rect | null): number {
  if (!b) return 0
  return Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))
}
/** the open composer's box, which the note box never covers */
function composerBox(): Rect | null {
  const r = document.querySelector('.ag')?.getBoundingClientRect()
  return r && r.width > 0 && r.height > 0 ? { x: r.x, y: r.y, width: r.width, height: r.height } : null
}
/** where the note box stands: its place, its offset from its mark, and the mark's rect it was put by */
const noteAt = shallowRef<{ n: number; x: number; y: number; off: [number, number]; at: Rect } | null>(null)
/** The note box beside its mark `r`: of the spots on each side (at the mark's top, bottom or middle),
 * the nearest that is inside the window and below the bars, never under the composer, and as little
 * as can be over its own mark, the mark's name tag and other marks. */
function placeNote(n: number, r: Rect): void {
  const vw = window.innerWidth
  const vh = window.innerHeight
  const top = lid.value + 4
  const W = NOTE_W
  const H = NOTE_H
  const cx = r.x + r.width / 2
  const cy = r.y + r.height / 2
  const spots: [number, number][] = []
  for (const y of [r.y, r.y + r.height - H, cy - H / 2]) spots.push([r.x + r.width + 8, y], [r.x - 8 - W, y])
  for (const x of [r.x, r.x + r.width - W, cx - W / 2]) spots.push([x, r.y + r.height + 8], [x, r.y - 8 - H])
  const ag = composerBox()
  const own: Rect = { x: r.x - 12, y: r.y - 12, width: r.width + 12, height: r.height + 12 }
  const tag: Rect = { x: r.x + 10, y: r.y - 22, width: 140, height: 22 }
  const others = placed.value.filter((p) => p.m.n !== n && p.r).map((p) => ({ x: p.r!.x - 12, y: p.r!.y - 12, width: p.r!.width + 12, height: p.r!.height + 12 }))
  let best: [number, number] = [r.x, r.y]
  let score = Infinity
  spots.forEach(([x0, y0], k) => {
    const x = clampN(x0, 6, vw - W - 6)
    const y = clampN(y0, top, vh - H - 6)
    const b = { x, y, width: W, height: H }
    const sc = over(b, ag) * 1e6 + over(b, own) * 1e4 + others.reduce((a, o) => a + over(b, o), 0) * 20 + over(b, tag) * 10 + Math.hypot(x + W / 2 - cx, y + H / 2 - cy) + k * 0.5
    if (sc < score) {
      score = sc
      best = [x, y]
    }
  })
  noteAt.value = { n, x: best[0], y: best[1], off: [best[0] - r.x, best[1] - r.y], at: { ...r } }
}
/** The note box follows its mark (a pan, a zoom, the layout moving) at its offset; it is put again
 * when that would cover the mark or leave the window. */
function followNote(): void {
  const em = editingMark.value
  const r = em?.r
  if (!em || !r) {
    noteAt.value = null
    return
  }
  const na = noteAt.value
  if (!na || na.n !== em.m.n) return placeNote(em.m.n, r)
  const a = na.at
  if (Math.abs(a.x - r.x) < 0.5 && Math.abs(a.y - r.y) < 0.5 && Math.abs(a.width - r.width) < 0.5 && Math.abs(a.height - r.height) < 0.5) return
  const x = r.x + na.off[0]
  const y = r.y + na.off[1]
  const cx = clampN(x, 6, window.innerWidth - NOTE_W - 6)
  const cy = clampN(y, lid.value + 4, window.innerHeight - NOTE_H - 6)
  const b = { x: cx, y: cy, width: NOTE_W, height: NOTE_H }
  if (cx !== x || cy !== y || meets(b, { x: r.x - 12, y: r.y - 12, width: r.width + 12, height: r.height + 12 })) placeNote(em.m.n, r)
  else noteAt.value = { ...na, x, y, at: { ...r } }
}
const noteStyle = computed(() => {
  const na = noteAt.value
  return na ? { left: `${na.x}px`, top: `${na.y}px`, width: `${NOTE_W}px`, height: `${NOTE_H}px` } : null
})
/** × (or Enter): the note box closes, the mark and its note stay; the keys go back to the prompt,
 * or to 完成 while marking with the composer closed, else to 🤖 */
function closeNote(): void {
  const box = document.querySelector('.mk-nb')
  const had = !!box && box.contains(document.activeElement)
  marks.editing = null
  if (!had) return
  const ta = document.querySelector<HTMLElement>('.ag textarea')
  const to = ta ?? (marks.picking ? document.querySelector<HTMLElement>('.mk-done') : document.querySelector<HTMLElement>('[data-agent]'))
  to?.focus({ preventScroll: true })
}
// a new mark's note box takes the keys: typing writes the note into its line at once
watch(
  () => marks.editing,
  async (n) => {
    if (n === null) return
    await nextTick()
    noteEl.value?.focus({ preventScroll: true })
  },
)
function noteKey(e: KeyboardEvent): void {
  if (e.key === 'Escape' || e.key === 'Enter') {
    e.preventDefault()
    e.stopPropagation()
    closeNote()
  }
}

const count = computed(() => (marks.marks.length ? t('mk.countN', { n: marks.marks.length }, marks.marks.length) : t('mk.count0')))
const px = (r: Rect) => ({ left: `${r.x}px`, top: `${r.y}px`, width: `${r.width}px`, height: `${r.height}px` })

onMounted(() => {
  window.addEventListener('pointerdown', onDown, true)
  window.addEventListener('pointermove', onMove, true)
  window.addEventListener('pointerup', onUp, true)
  window.addEventListener('pointerup', kick)
  window.addEventListener('click', onClick, true)
  window.addEventListener('dblclick', onClick, true)
  window.addEventListener('keydown', onKey, true)
  window.addEventListener('keyup', onKey, true)
  window.addEventListener('blur', onBlur)
  window.addEventListener('resize', kick)
  window.addEventListener('scroll', kick, true)
  window.addEventListener('wheel', kick, { capture: true, passive: true })
  if (typeof ResizeObserver !== 'undefined') {
    ro = new ResizeObserver(kick)
    watchRegions()
    // a pane mounted later (the log opening, the inspector docked again) is watched too
    if (typeof MutationObserver !== 'undefined') {
      mo = new MutationObserver(watchRegions)
      mo.observe(document.body, { childList: true, subtree: true })
    }
  }
  measure()
})
onBeforeUnmount(() => {
  cancelAnimationFrame(raf)
  clearTimeout(flashTimer)
  offEsc()
  offMoved()
  ro?.disconnect()
  mo?.disconnect()
  window.removeEventListener('pointerdown', onDown, true)
  window.removeEventListener('pointermove', onMove, true)
  window.removeEventListener('pointerup', onUp, true)
  window.removeEventListener('pointerup', kick)
  window.removeEventListener('click', onClick, true)
  window.removeEventListener('dblclick', onClick, true)
  window.removeEventListener('keydown', onKey, true)
  window.removeEventListener('keyup', onKey, true)
  window.removeEventListener('blur', onBlur)
  window.removeEventListener('resize', kick)
  window.removeEventListener('scroll', kick, true)
  window.removeEventListener('wheel', kick, true)
})
</script>

<template>
  <div class="mk-w" data-mark-skip :class="{ on: marks.picking }" :inert="!marks.picking || undefined">
    <div class="mk-bar mk-ui" role="toolbar" :aria-label="t('mk.picking')">
      <Button
        v-tooltip.bottom="t('mk.barPinTip')"
        class="mk-pin"
        variant="text"
        severity="secondary"
        size="small"
        aria-pressed="true"
        data-a="pin"
        :aria-label="t('mk.barPinTip')"
        @click="marks.stop()"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0z" /><circle cx="12" cy="10" r="3" /></svg>
      </Button>
      <b class="mk-t">{{ t('mk.picking') }}</b>
      <span class="mk-how">· {{ t('mk.how') }}</span>
      <span class="mk-gap" />
      <span :key="marks.marks.length" class="mk-n" role="status">{{ count }}</span>
      <Button v-tooltip.bottom="t('mk.doneTip')" class="mk-done" size="small" data-a="done" @click="marks.stop()">{{ t('mk.done') }}</Button>
    </div>
  </div>
  <Teleport to="body">
    <div class="mk-layer" :class="{ picking: marks.picking }">
      <div v-if="hover" data-mark-skip class="mk-hl" :class="{ again: hoverAgain }" :style="px(hover.r)" aria-hidden="true">
        <span class="mk-name" :class="{ below: nameBelow }">{{ hoverLabel }}</span>
      </div>
      <div v-if="dragBox" data-mark-skip class="mk-drag" :style="px(dragBox)" aria-hidden="true" />
      <div v-if="peekRect" data-mark-skip class="mk-peek" :style="px(peekRect)" aria-hidden="true" />
      <div v-if="flashRect && flashing" :key="flashing.k" data-mark-skip class="mk-flash" :style="px(flashRect)" aria-hidden="true" />
      <div
        v-for="o in outlines"
        :key="`o${o.n}`"
        class="mk-o"
        :class="{ other: o.other, hot: o.hot }"
        :data-mark-n="o.n"
        :style="px(o.r)"
        aria-hidden="true"
      />
      <button
        v-for="b in badges"
        :key="b.n"
        v-tooltip.bottom="b.tip"
        type="button"
        class="mk-badge mk-ui"
        :class="{ away: b.away, edge: !!b.edge }"
        :data-badge="b.n"
        :data-edge="b.edge ?? undefined"
        :style="{ left: `${b.x}px`, top: `${b.y}px` }"
        :aria-label="b.tip"
        @click="go(b.n)"
        @keydown.enter.prevent="go(b.n)"
        @mouseenter="peek = b.n"
        @mouseleave="peek = null"
        @focus="peek = b.n"
        @blur="peek = null"
      >
        <span class="mk-num">{{ numeral(b.n) }}</span>
        <svg v-if="b.edge" class="mk-arrow" viewBox="0 0 10 10" aria-hidden="true"><path d="M2 5h6M5 2l3 3-3 3" /></svg>
        <span v-if="b.away && b.why" class="mk-why">{{ b.why }}</span>
        <span v-if="b.other !== null && !b.away" class="mk-step">#{{ b.other }}</span>
      </button>
      <div v-if="noteStyle && marks.editing !== null" data-mark-skip class="mk-nb mk-ui" :style="noteStyle">
        <span class="mk-chip">{{ tok(marks.editing) }}</span>
        <input
          ref="noteEl"
          v-model="note"
          class="mk-note"
          :placeholder="t('mk.notePh')"
          :aria-label="t('mk.noteAria', { tok: tok(marks.editing) })"
          spellcheck="false"
          @keydown="noteKey"
        />
        <button v-tooltip.bottom="`${t('mk.noteClose')} · Enter`" type="button" class="mk-nb-x" :aria-label="t('mk.noteClose')" @click="closeNote">
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
        </button>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
/* the marking bar slides in above the work area, which moves down with it */
.mk-w {
  flex: none;
  height: 0;
  overflow: hidden;
  transition: height var(--motion) var(--ease);
}
.mk-w.on {
  height: 34px;
}
.mk-bar {
  height: 34px;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 8px 0 4px;
  background: color-mix(in srgb, var(--review) 14%, var(--bg));
  border-bottom: 1px solid color-mix(in srgb, var(--review) 40%, var(--border));
  color: var(--fg);
  font-size: 12.5px;
}
.mk-bar svg {
  width: 16px;
  height: 16px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.mk-bar .p-button.mk-pin {
  width: 28px;
  height: 28px;
  padding: 0;
  color: var(--review);
  background: color-mix(in srgb, var(--review) 18%, transparent);
}
.mk-t {
  color: var(--review);
  font-weight: 600;
}
.mk-how {
  color: var(--muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
}
.mk-gap {
  flex: 1;
}
.mk-n {
  color: var(--muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
  animation: mk-bump var(--motion) var(--ease);
}
@keyframes mk-bump {
  from {
    transform: translateY(-3px);
    opacity: 0.4;
  }
}
.mk-bar .p-button.mk-done {
  height: 26px;
  padding: 0 12px;
  border-radius: 6px;
  font-size: 12px;
  border: 1px solid var(--review);
  background: var(--review);
  color: var(--bg);
  flex: none;
}
</style>

<style>
/* teleported to <body>: not scoped */
.mk-layer {
  position: fixed;
  inset: 0;
  z-index: 1050;
  pointer-events: none;
}
body:has(.mk-layer.picking) .region:not([data-region='titlebar']):not([data-region='health']) {
  cursor: crosshair;
}
body:has(.mk-layer.picking) .region :is(button, [role='separator'], a[href], input, textarea) {
  cursor: default;
}
.mk-hl,
.mk-drag,
.mk-peek,
.mk-flash {
  position: fixed;
  box-sizing: border-box;
  border-radius: 3px;
  pointer-events: none;
}
.mk-o {
  position: fixed;
  box-sizing: border-box;
  border: 2px solid var(--review);
  border-radius: 4px;
}
.mk-o.other {
  border-style: dashed;
  opacity: 0.75;
}
.mk-o.hot {
  border-width: 3px;
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--review) 30%, transparent);
}
.mk-hl {
  outline: 2px solid var(--accent);
  background: color-mix(in srgb, var(--accent) 10%, transparent);
}
.mk-hl.again {
  outline: 2px dashed var(--review);
  outline-offset: 3px;
  background: none;
}
.mk-name {
  position: absolute;
  left: -2px;
  bottom: calc(100% + 4px);
  max-width: 280px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--fg);
  color: var(--bg);
  font-size: 11.5px;
  line-height: 17px;
}
.mk-name.below {
  bottom: auto;
  top: calc(100% + 4px);
}
.mk-hl.again .mk-name {
  background: var(--review);
}
.mk-drag {
  border: 1.5px dashed var(--review);
  background: color-mix(in srgb, var(--review) 8%, transparent);
}
.mk-peek {
  outline: 2px dashed var(--review);
  outline-offset: 2px;
}
.mk-flash {
  outline: 3px solid var(--review);
  outline-offset: 2px;
  opacity: 0;
  animation: mk-flash calc(var(--motion) * 4) var(--ease) 1;
}
@keyframes mk-flash {
  0%,
  45% {
    opacity: 1;
  }
}
/* reduced motion: no flash, the outline lit in place for its second */
@media (prefers-reduced-motion: reduce) {
  .mk-flash {
    animation: none;
    opacity: 1;
  }
}
.mk-badge {
  position: fixed;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 20px;
  min-width: 20px;
  box-sizing: border-box;
  padding: 0;
  border: 0;
  border-radius: 10px;
  background: var(--review);
  color: #fff;
  font-size: 13px;
  line-height: 20px;
  cursor: pointer;
  pointer-events: auto;
  box-shadow: 0 1px 3px rgb(0 0 0 / 0.25);
}
:root.dark .mk-badge {
  color: #10131a;
}
.mk-num {
  display: inline-block;
  width: 20px;
  text-align: center;
}
.mk-badge.edge {
  padding-right: 4px;
}
.mk-arrow {
  width: 10px;
  height: 10px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.mk-badge[data-edge='left'] .mk-arrow {
  transform: rotate(180deg);
}
.mk-badge[data-edge='up'] .mk-arrow {
  transform: rotate(-90deg);
}
.mk-badge[data-edge='down'] .mk-arrow {
  transform: rotate(90deg);
}
.mk-badge.away {
  background: var(--muted);
  padding-right: 7px;
}
.mk-step {
  padding-right: 7px;
  font-size: 11px;
  white-space: nowrap;
}
.mk-why {
  font-size: 11px;
  white-space: nowrap;
}
.mk-badge:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
.mk-nb {
  position: fixed;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 2px 0 6px;
  border: 1px solid var(--review);
  border-radius: 6px;
  background: var(--card);
  color: var(--fg);
  pointer-events: auto;
  box-shadow: 0 4px 14px rgb(0 0 0 / 0.16);
}
.mk-chip {
  flex: none;
  padding: 0 5px;
  border-radius: 4px;
  background: color-mix(in srgb, var(--review) 16%, transparent);
  color: var(--review);
  font-size: 12px;
  line-height: 18px;
  white-space: nowrap;
}
.mk-note {
  flex: 1;
  min-width: 0;
  height: 100%;
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  font-size: 12px;
  outline: none;
}
.mk-nb-x {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: none;
  color: var(--muted);
  cursor: pointer;
}
.mk-nb-x:hover {
  background: color-mix(in srgb, var(--fg) 8%, transparent);
  color: var(--fg);
}
.mk-nb-x:focus-visible {
  outline: 2px solid var(--accent);
}
.mk-nb-x svg {
  width: 12px;
  height: 12px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
}
</style>
