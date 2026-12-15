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

function look(x: number, y: number, el: Element | null): void {
  if (!active.value || inUi(el) || !markable(el)) {
    hover.value = null
    return
  }
  const tg = hitTest(x, y)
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
  if (!marks.picking && !e.altKey && marks.editing !== null && !el?.closest?.('.mk-note')) marks.editing = null
  if (e.button !== 0 || !takes(el, e.altKey)) return
  e.preventDefault()
  e.stopPropagation()
  eatClick = false
  press = { x: e.clientX, y: e.clientY, moved: false, at: hitTest(e.clientX, e.clientY) }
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
const hoverAgain = computed(() => !!hover.value && marks.marks.some((m) => sameTarget(m.target, hover.value!.t)))

// ---- where each mark is now: measured when something changes, for a short while after --------
type Dir = 'left' | 'right' | 'up' | 'down'
interface Placed {
  m: Mark
  /** the part of its thing in view; null when none is */
  r: Rect | null
  /** in its pane but scrolled or panned out of view: the badge at the pane's edge, pointing at it */
  edge: { x: number; y: number; dir: Dir } | null
  why: string | null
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
function measure(): void {
  lid.value = Math.max(bottomOf('[data-region="titlebar"]'), bottomOf('.mk-w'), bottomOf('.rvb-w'))
  const was = new Map(placed.value.map((p) => [p.m.n, p]))
  const hold = settling()
  placed.value = marks.marks.map((m) => {
    const why = marks.away(m)
    if (why) return { m, r: null, edge: null, why, where: marks.whereTo(m) }
    const seen = seenOf(m.target)
    if (!seen) {
      const old = was.get(m.n)
      if (hold && old && !old.why) return { ...old, m }
      return { m, r: null, edge: null, why: t('mk.gone'), where: null }
    }
    const r = cut(seen.r, seen.clip)
    return { m, r, edge: r || !seen.clip ? null : edgeOf(seen.r, seen.clip), why: null, where: null }
  })  // the note box goes with its mark: off screen (grey, or at the edge), it closes
  const ed = marks.editing
  const pe = ed === null || hold ? null : placed.value.find((p) => p.m.n === ed)
  if (pe && !pe.r) marks.editing = null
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

/** the canvas' top left, after its breadcrumb: where badges of things not on screen line up */
function strip(): { x: number; y: number } {
  const cv = document.querySelector('[data-region="canvas"]')?.getBoundingClientRect()
  const bc = document.querySelector('[data-region="canvas"] .bc')?.getBoundingClientRect()
  if (!cv || !cv.height) return { x: 8, y: 48 }
  return { x: (bc && bc.width ? bc.right : cv.left) + 8, y: cv.top + 8 }
}
const badges = computed(() => {
  const vw = typeof window === 'undefined' ? 1200 : window.innerWidth
  const vh = typeof window === 'undefined' ? 800 : window.innerHeight
  const top = lid.value + 2
  const s = strip()
  let off = 0
  return placed.value.map(({ m, r, edge, why }) => {
    const away = !r && !edge
    let x: number
    let y: number
    if (r) {
      x = r.x - BADGE / 2
      y = r.y - BADGE / 2
    } else if (edge) {
      ;({ x, y } = edge)
    } else {
      x = s.x + off
      y = s.y
      off += BADGE + 6 + (why ? Math.min(160, why.length * 7 + 10) : 0)
    }
    x = clampN(x, 2, vw - BADGE - 2)
    y = clampN(y, top, vh - BADGE - 2)
    const base = t('mk.badgeTip', { tok: tok(m.n), x: nameOf(m.target) })
    const tip = edge ? t('mk.edge', { tok: tok(m.n) }) : away && why ? `${base} · ${why}` : base
    return { n: m.n, x, y, away, edge: edge?.dir ?? null, why, tip }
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
const NOTE_W = 220
const NOTE_H = 26
const meets = (a: Rect, b: Rect) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
/** beside its thing, on the first side where it covers no other mark and stays in the window */
const noteStyle = computed(() => {
  const em = editingMark.value
  const r = em?.r
  if (!r) return null
  const vw = window.innerWidth
  const vh = window.innerHeight
  const top = lid.value + 4
  const others = placed.value.filter((p) => p.m.n !== em!.m.n && p.r).map((p) => p.r!)
  const sides: Rect[] = [
    { x: r.x + r.width + 8, y: r.y, width: NOTE_W, height: NOTE_H },
    { x: r.x - NOTE_W - 8, y: r.y, width: NOTE_W, height: NOTE_H },
    { x: r.x, y: r.y + r.height + 8, width: NOTE_W, height: NOTE_H },
    { x: r.x, y: r.y - NOTE_H - 8, width: NOTE_W, height: NOTE_H },
    { x: r.x + r.width - NOTE_W, y: r.y + r.height + 8, width: NOTE_W, height: NOTE_H },
    { x: r.x + r.width - NOTE_W, y: r.y - NOTE_H - 8, width: NOTE_W, height: NOTE_H },
  ]
  const fits = (b: Rect) => b.x >= 6 && b.y >= top && b.x + b.width <= vw - 6 && b.y + b.height <= vh - 6
  const at = sides.find((b) => fits(b) && !others.some((o) => meets(b, o))) ?? sides.find(fits) ?? sides[0]
  return {
    left: `${clampN(at.x, 6, vw - NOTE_W - 6)}px`,
    top: `${clampN(at.y, top, vh - NOTE_H - 6)}px`,
    width: `${NOTE_W}px`,
  }
})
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
    marks.editing = null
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
  <div class="mk-w" :class="{ on: marks.picking }" :inert="!marks.picking || undefined">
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
      <div v-if="hover" class="mk-hl" :class="{ again: hoverAgain }" :style="px(hover.r)" aria-hidden="true">
        <span class="mk-name" :class="{ below: hover.r.y < 22 }">{{ hoverLabel }}</span>
      </div>
      <div v-if="dragBox" class="mk-drag" :style="px(dragBox)" aria-hidden="true" />
      <div v-if="peekRect" class="mk-peek" :style="px(peekRect)" aria-hidden="true" />
      <div v-if="flashRect && flashing" :key="flashing.k" class="mk-flash" :style="px(flashRect)" aria-hidden="true" />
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
      </button>
      <input
        v-if="noteStyle"
        ref="noteEl"
        v-model="note"
        class="mk-note mk-ui"
        :style="noteStyle"
        :placeholder="t('mk.note')"
        :aria-label="t('mk.noteAria', { tok: tok(marks.editing ?? 0) })"
        @keydown="noteKey"
      />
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
.mk-why {
  font-size: 11px;
  white-space: nowrap;
}
.mk-badge:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
.mk-note {
  position: fixed;
  box-sizing: border-box;
  height: 26px;
  padding: 0 6px;
  border: 1px solid var(--review);
  border-radius: 6px;
  background: var(--card);
  color: var(--fg);
  font: inherit;
  font-size: 12px;
  outline: none;
  pointer-events: auto;
  box-shadow: 0 4px 14px rgb(0 0 0 / 0.16);
}
</style>
