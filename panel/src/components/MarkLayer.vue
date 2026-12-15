<script setup lang="ts">
// Feedback marks on the panel. While marking (📍 in the composer, or Alt+click anywhere) the bar
// above the work area says so, with how many lines were added and 完成; things are outlined with
// their name as the pointer passes, a click marks one (again: takes it back) and a drag of more
// than 5 px marks a free box. A click while marking never reaches what is under it; buttons,
// sashes, the title bar and the composer still work as usual. Each mark has a numbered badge on
// its thing, or, when the thing is not on screen, a grey one at the canvas' top left that says
// why (another step, level, run, a closed pane). Hovering a badge outlines its thing (dashed)
// and moves nothing; a click or Enter goes there (marks.goTo).
import Button from 'primevue/button'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { vTooltip } from '../directives/tooltip'
import { boxTarget, hitTest, rectOf, sameTarget, type MarkTarget, type Rect } from '../domain/markTarget'
import { motionMs } from '../canvas/motion'
import { useMarks, type Mark } from '../stores/marks'

const { t } = useI18n()
const marks = useMarks()

const tok = (n: number) => `@${t('mk.word')}${n}`
const CIRCLED = '①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳'
const numeral = (n: number) => CIRCLED[n - 1] ?? String(n)

// ---- what stays usable while marking ----------------------------------------------------------
const PASS =
  'button, a[href], input, textarea, select, [role="separator"], [role="menu"], [role="menuitem"], [data-region="titlebar"], [data-region="health"], .ag, .mk-ui'
/** a press here does what it always does: a control (unless it is itself the markable thing) */
function passes(el: Element | null): boolean {
  const b = el?.closest?.(PASS)
  if (!b) return false
  const m = el!.closest('[data-mark]')
  return !m || (m !== b && m.contains(b))
}

// ---- hover, press, drag -----------------------------------------------------------------------
const alt = ref(false)
const active = computed(() => marks.picking || alt.value)
const hover = shallowRef<{ t: MarkTarget; r: Rect } | null>(null)
const dragBox = shallowRef<Rect | null>(null)
let press: { x: number; y: number; moved: boolean } | null = null
let eatClick = false
const DRAG_PX = 5

const boxOf = (x0: number, y0: number, x1: number, y1: number): Rect => ({
  x: Math.min(x0, x1),
  y: Math.min(y0, y1),
  width: Math.abs(x1 - x0),
  height: Math.abs(y1 - y0),
})

function look(x: number, y: number, el: Element | null): void {
  if (!active.value || passes(el)) {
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
  if (e.button !== 0 || !(marks.picking || e.altKey) || passes(e.target as Element | null)) return
  e.preventDefault()
  e.stopPropagation()
  eatClick = false
  // Alt+click from anywhere: marking starts with this click
  if (!marks.picking) marks.start()
  press = { x: e.clientX, y: e.clientY, moved: false }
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
  if (p.moved) marks.toggle(boxTarget(boxOf(p.x, p.y, e.clientX, e.clientY)))
  else {
    const tg = hitTest(e.clientX, e.clientY)
    if (tg) marks.toggle(tg)
  }
  look(e.clientX, e.clientY, e.target as Element | null)
}
/** the click (and double-click) of a press that marked is the mark's, not the page's */
function onClick(e: MouseEvent): void {
  if (!eatClick && !(marks.picking && e.type === 'dblclick' && !passes(e.target as Element | null))) return
  eatClick = false
  e.preventDefault()
  e.stopPropagation()
}
function onKey(e: KeyboardEvent): void {
  if (alt.value !== e.altKey) {
    alt.value = e.altKey
    if (!alt.value && !marks.picking) hover.value = null
  }
}
function onBlur(): void {
  alt.value = false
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

/** the hover outline's words: the thing's name, or that a click takes its mark back */
const hoverLabel = computed(() => {
  const h = hover.value
  if (!h) return ''
  const had = marks.marks.find((m) => sameTarget(m.target, h.t))
  if (had) return t('mk.again', { tok: tok(had.n) })
  return nameOf(h.t)
})
function nameOf(tg: MarkTarget): string {
  switch (tg.kind) {
    case 'node':
    case 'dom':
      return tg.name
    case 'frame':
      return t('mk.frameBox', { b: `[${tg.box.join(', ')}]` })
    case 'box':
      return t('mk.box')
  }
}
const hoverAgain = computed(() => !!hover.value && marks.marks.some((m) => sameTarget(m.target, hover.value!.t)))

// ---- where each mark is now: measured each frame while there are any --------------------------
interface Placed {
  m: Mark
  r: Rect | null
  why: string | null
}
const placed = shallowRef<Placed[]>([])
let raf = 0
function measure(): void {
  placed.value = marks.marks.map((m) => {
    const why = marks.away(m)
    return { m, r: why ? null : rectOf(m.target), why }
  })
}
function loop(): void {
  measure()
  raf = marks.marks.length || marks.picking ? requestAnimationFrame(loop) : 0
}
watch(
  () => [marks.marks, marks.picking] as const,
  () => {
    measure()
    if (!raf && (marks.marks.length || marks.picking)) raf = requestAnimationFrame(loop)
  },
  { deep: false },
)

const BADGE = 20
/** the canvas' top left, after its breadcrumb: where badges of things not on screen line up */
function strip(): { x: number; y: number } {
  const cv = document.querySelector('[data-region="canvas"]')?.getBoundingClientRect()
  const bc = document.querySelector('[data-region="canvas"] .bc')?.getBoundingClientRect()
  if (!cv) return { x: 8, y: 48 }
  return { x: (bc && bc.width ? bc.right : cv.left) + 8, y: cv.top + 8 }
}
const badges = computed(() => {
  const vw = typeof window === 'undefined' ? 1200 : window.innerWidth
  const vh = typeof window === 'undefined' ? 800 : window.innerHeight
  const s = strip()
  let off = 0
  return placed.value.map(({ m, r, why }) => {
    const away = !r
    let x: number
    let y: number
    if (r) {
      x = Math.max(2, Math.min(vw - BADGE - 2, r.x - BADGE / 2))
      y = Math.max(2, Math.min(vh - BADGE - 2, r.y - BADGE / 2))
    } else {
      x = s.x + off
      y = s.y
      off += BADGE + 6 + (why ? Math.min(140, why.length * 7 + 10) : 0)
    }
    return { n: m.n, x, y, away, why, tip: t('mk.badgeTip', { tok: tok(m.n), x: nameOf(m.target) }), text: m.text }
  })
})

// ---- badge hover (dashed outline only) and goTo ------------------------------------------------
const peek = ref<number | null>(null)
const peekRect = computed(() => (peek.value === null ? null : (placed.value.find((p) => p.m.n === peek.value)?.r ?? null)))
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

// ---- the note box beside the newest mark, while marking ----------------------------------------
const noteEl = ref<HTMLInputElement | null>(null)
const editingMark = computed(() => (marks.picking && marks.editing !== null ? (placed.value.find((p) => p.m.n === marks.editing) ?? null) : null))
const note = computed({
  get: () => editingMark.value?.m.text ?? '',
  set: (v: string) => {
    if (marks.editing !== null) marks.setNote(marks.editing, v)
  },
})
const NOTE_W = 220
const noteStyle = computed(() => {
  const r = editingMark.value?.r
  if (!r) return null
  const vw = window.innerWidth
  const vh = window.innerHeight
  let left = r.x + r.width + 8
  let top = r.y
  if (left + NOTE_W > vw - 6) {
    left = Math.max(6, Math.min(vw - NOTE_W - 6, r.x))
    top = r.y + r.height + 8
  }
  return { left: `${left}px`, top: `${Math.max(6, Math.min(vh - 34, top))}px`, width: `${NOTE_W}px` }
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
  window.addEventListener('click', onClick, true)
  window.addEventListener('dblclick', onClick, true)
  window.addEventListener('keydown', onKey, true)
  window.addEventListener('keyup', onKey, true)
  window.addEventListener('blur', onBlur)
  measure()
})
onBeforeUnmount(() => {
  cancelAnimationFrame(raf)
  clearTimeout(flashTimer)
  window.removeEventListener('pointerdown', onDown, true)
  window.removeEventListener('pointermove', onMove, true)
  window.removeEventListener('pointerup', onUp, true)
  window.removeEventListener('click', onClick, true)
  window.removeEventListener('dblclick', onClick, true)
  window.removeEventListener('keydown', onKey, true)
  window.removeEventListener('keyup', onKey, true)
  window.removeEventListener('blur', onBlur)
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
        :class="{ away: b.away }"
        :data-badge="b.n"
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
