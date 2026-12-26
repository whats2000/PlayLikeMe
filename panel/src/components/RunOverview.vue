<script setup lang="ts">
// The whole run in one strip over the timeline: how much it did in each hour, where a
// warning or an incident was, and a box on the stretch the timeline shows. A press goes to that
// time, a press on or beside a mark to its step. A drag on an empty part draws a new box, one on the
// box takes it along as it is. The timeline goes there when it is let go.
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { keyHtml, onOtherTip, tipShown } from '../directives/tooltip'
import { clock, dayClock } from '../domain/clock'
import { motionMs } from '../canvas/motion'
import { cutBars, drawnBars, lengthName, picked, spanAt, type Bar, type OverviewEvent, type Span } from '../domain/stretch'
import { useRun } from '../stores/run'

/** a press is over: the keys are the timeline's again, so an arrow moves one step, not one hour */
const emit = defineEmits<{ jumped: [] }>()
const { t, locale } = useI18n()
const run = useRun()
const el = ref<HTMLElement | null>(null)

const HOUR = 3_600_000
/** quiet steps older than this are only counted (the daemon's FULL_MS) */
const FULL_MS = 48 * HOUR
/** marks closer than one of these parts of the strip are drawn as one */
const SLOTS = 600

const size = computed(() => Math.max(1, run.bounds.to - run.bounds.from))
const at = (ms: number) => Math.min(1, Math.max(0, (ms - run.bounds.from) / size.value))
const pct = (f: number) => `${f * 100}%`
const isOld = (ms: number) => run.bounds.to - ms > FULL_MS

const drawn = computed(() => drawnBars(run.bars))
/** the run got so long that a bar stands for more: the ones before, while they run together */
const merging = shallowRef<{ old: Bar[]; as: 'old' | 'now' } | null>(null)
let merged = 0
let barsOf = run.doc?.run?.id
watch(() => run.bars, (now, was) => {
  const of = run.doc?.run?.id
  const same = of === barsOf
  barsOf = of
  if (now.ms === was.ms) return
  window.clearTimeout(merged)
  merging.value = null
  if (!same || !was.buckets.length || !now.buckets.length || !motionMs()) return
  merging.value = { old: drawnBars(was), as: 'old' }
  void nextTick(() => {
    if (!merging.value) return
    void el.value?.offsetWidth // drawn as they were: it goes on from there
    merging.value = { ...merging.value, as: 'now' }
    merged = window.setTimeout(() => (merging.value = null), motionMs())
  })
})
onBeforeUnmount(() => window.clearTimeout(merged))
const bars = computed(() =>
  (merging.value ? cutBars(merging.value.old, drawn.value, merging.value.as) : drawn.value).map((b) => ({ ...b, key: `${b.from}-${b.to}`, x: at(b.from), w: at(b.to) - at(b.from), old: isOld(b.from) })),
)
/** the worst of each place: an open incident, a recovered one, a warning */
const rank = (e: OverviewEvent) => (e.level === 'warn' ? 0 : e.back === null ? 2 : 1)
const marks = computed(() => {
  const out = new Map<number, OverviewEvent>()
  for (const e of run.overview?.events ?? []) {
    const k = Math.round(at(e.at) * SLOTS)
    const was = out.get(k)
    if (!was || rank(e) > rank(was)) out.set(k, e)
  }
  return [...out.values()]
})
const midnights = computed(() => {
  const out: number[] = []
  const d = new Date(run.bounds.from)
  d.setHours(24, 0, 0, 0)
  for (; d.getTime() < run.bounds.to; d.setDate(d.getDate() + 1)) out.push(d.getTime())
  return out
})
/** the box being drawn or moved, until it is let go */
const draft = ref<Span | null>(null)
const shown = computed(() => draft.value ?? run.span)
const box = computed(() => ({ x: at(shown.value.from), w: at(shown.value.to) - at(shown.value.from) }))

// -- pointer -------------------------------------------------------------------------------------

const NEAR = 5
const tip = ref<{ text: string; y: number } | null>(null)
const tipEl = ref<HTMLElement | null>(null)
const tipLeft = ref(0)
/** the mark a press would go to: it is drawn in full, and larger */
const hot = shallowRef<OverviewEvent | null>(null)
/** the hover line, px from the strip's left edge */
const hover = ref<number | null>(null)
const dragging = ref(false)
/** what a press takes here: a mark, or the box, which can be taken along; else a new one is drawn */
const over = ref<'mark' | 'box' | null>(null)
const overAt = (x: number, r: DOMRect) => (spot(x)?.mark ? 'mark' : onBox(x, r) ? 'box' : null)
/** where the press was, and the box it took hold of (null: an empty part) */
let pressed: { x: number; ms: number; box: Span | null } | null = null

function spot(x: number): { ms: number; mark: OverviewEvent | null } | null {
  const r = el.value?.getBoundingClientRect()
  if (!r || r.width <= 0) return null
  const px = Math.min(r.width, Math.max(0, x - r.left))
  let mark: OverviewEvent | null = null
  let near = NEAR
  for (const m of marks.value) {
    const d = Math.abs(at(m.at) * r.width - px)
    if (d < near || (mark && d === near && rank(m) > rank(mark))) [mark, near] = [m, d]
  }
  return { ms: mark?.at ?? run.bounds.from + (px / r.width) * size.value, mark }
}
const fmt = (n: number) => n.toLocaleString(locale.value)
function say({ ms, mark }: { ms: number; mark: OverviewEvent | null }): string {
  if (mark) {
    const what = t(mark.level === 'error' ? 'timeline.incident' : 'timeline.warning')
    return [dayClock(mark.at), what, ...(mark.level === 'error' && mark.back !== null ? [t('insp.recovered')] : [])].join(' · ')
  }
  const b = run.bars.buckets.find((x) => ms >= x.t && ms < x.t + run.bars.ms)
  if (!b) return dayClock(ms)
  const bits = [t('overview.acts', { n: fmt(b.acts) })]
  if (b.warns) bits.push(t('overview.warns', { n: fmt(b.warns) }))
  if (b.errors) bits.push(t('overview.errors', { n: fmt(b.errors) }))
  return [dayClock(ms), `${clock(b.t, run.bars.ms < 60_000)}–${clock(b.t + run.bars.ms, run.bars.ms < 60_000)} · ${bits.join(' · ')}`, ...(isOld(ms) ? [t('overview.thin')] : [])].join('\n')
}
/** (with seconds where minutes would say the same twice) */
const sayBox = (s: Span) => {
  const fine = s.to - s.from < 600_000
  return `${dayClock(s.from, fine)} – ${clock(s.to, fine)} · ${lengthName(t, s.to - s.from)}`
}
async function showTip(x: number): Promise<void> {
  const s = spot(x)
  const r = el.value?.getBoundingClientRect()
  if (!s || !r) return
  hot.value = draft.value ? null : s.mark
  hover.value = draft.value || s.mark ? null : Math.min(r.width, Math.max(0, x - r.left))
  tip.value = { text: draft.value ? sayBox(draft.value) : say(s), y: r.top }
  tipShown('overview')
  tipLeft.value = x
  await nextTick()
  const w = tipEl.value?.offsetWidth ?? 0
  tipLeft.value = Math.min(Math.max(4, x - w / 2), Math.max(4, document.documentElement.clientWidth - w - 4))
}
function hide(): void {
  tip.value = null
  hover.value = null
  hot.value = null
}
onBeforeUnmount(onOtherTip('overview', hide))

const timeAt = (x: number, r: DOMRect) => run.bounds.from + Math.min(1, Math.max(0, (x - r.left) / r.width)) * size.value
/** whether client x is on the box (10 px of it at least, as it is drawn) */
function onBox(x: number, r: DOMRect): boolean {
  // (all of the run is shown: there is nowhere to take it, so a drag draws one)
  if (!run.full) return false
  const off = (x - r.left) / r.width - (box.value.x + box.value.w / 2)
  return Math.abs(off) <= Math.max(box.value.w, 10 / r.width) / 2
}
function onDown(e: PointerEvent): void {
  if (e.button !== 0) return
  const r = el.value!.getBoundingClientRect()
  if (r.width <= 0) return
  el.value!.setPointerCapture?.(e.pointerId)
  pressed = { x: e.clientX, ms: timeAt(e.clientX, r), box: onBox(e.clientX, r) ? { ...run.span } : null }
}
function onMove(e: PointerEvent): void {
  const r = el.value?.getBoundingClientRect()
  if (!r || r.width <= 0) return
  if (pressed && (dragging.value || Math.abs(e.clientX - pressed.x) >= 3)) {
    dragging.value = true
    over.value = pressed.box ? 'box' : null
    const ms = timeAt(e.clientX, r)
    const { box: b } = pressed
    if (b) {
      const len = b.to - b.from
      draft.value = spanAt(b.from + len / 2 + ms - pressed.ms, run.bounds, len)
    } else draft.value = picked(pressed.ms, ms, run.bounds, run.bars.buckets, run.bars.ms)
  } else if (!pressed) over.value = overAt(e.clientX, r)
  void showTip(e.clientX)
}
/** the time stood on, after the box is moved or drawn: at the same place in a box moved along; in
 * a new one where it was, or its middle when it was elsewhere */
function standIn(to: Span, from: Span | null): number {
  const now = run.still ?? run.steps[run.index]?.at ?? to.to
  if (from && now >= from.from && now <= from.to) return to.from + now - from.from
  return now >= to.from && now <= to.to ? now : (to.from + to.to) / 2
}
function onUp(e: PointerEvent): void {
  if (!pressed) return
  const { box: b } = pressed
  let to = draft.value
  if (to) {
    // the far right is live again, as on the timeline
    if (at(to.to) >= 0.995) to = b ? spanAt(run.bounds.to, run.bounds, to.to - to.from) : { from: to.from, to: run.bounds.to }
    void run.goSpan(to, standIn(to, b))
  } else {
    const s = spot(e.clientX)
    if (s?.mark) void run.goSeq(s.mark.seq, s.mark.at)
    else if (s && !b) void run.goTime(s.ms)
  }
  drop()
  // (a press beside it brought the box under the pointer)
  over.value = overAt(e.clientX, el.value!.getBoundingClientRect())
  emit('jumped')
}
function drop(): void {
  pressed = null
  dragging.value = false
  draft.value = null
}
/** the length picked in the log again, round here */
function onDouble(e: MouseEvent): void {
  const s = spot(e.clientX)
  if (!s) return
  void run.goUsual(s.ms)
}
function onLeave(): void {
  if (pressed) return
  over.value = null
  hide()
}

function onKey(e: KeyboardEvent): void {
  if (e.altKey || e.ctrlKey || e.metaKey) return
  const now = (run.span.from + run.span.to) / 2
  if (e.key === 'ArrowLeft') void run.goTime(Math.max(run.bounds.from, now - HOUR))
  else if (e.key === 'ArrowRight' && now + HOUR < run.bounds.to) void run.goTime(now + HOUR)
  else if (e.key === 'ArrowRight' || e.key === 'End') run.end()
  else if (e.key === 'Home') run.home()
  else return
  e.preventDefault()
  e.stopPropagation()
}
</script>

<template>
  <div
    ref="el"
    class="ov"
    :class="{ drag: dragging, grab: over === 'box', hit: over === 'mark' }"
    role="slider"
    tabindex="0"
    :aria-label="t('overview.name')"
    aria-valuemin="0"
    aria-valuemax="100"
    :aria-valuenow="Math.round(box.x * 100)"
    :aria-valuetext="`${dayClock(shown.from)} – ${dayClock(shown.to)}`"
    data-testid="overview"
    data-mark="overview"
    :data-mark-name="t('overview.name')"
    @pointerdown="onDown"
    @pointermove="onMove"
    @pointerup="onUp"
    @pointercancel="drop"
    @dblclick="onDouble"
    @pointerleave="onLeave"
    @keydown="onKey"
    @blur="hide"
  >
    <div class="ov-clip">
      <i
        v-for="b in bars"
        :key="b.key"
        class="ov-bar"
        :data-old="b.old || undefined"
        :style="{ left: pct(b.x), width: pct(b.w), height: pct(b.h), borderRightWidth: b.gap ? '1px' : '0px' }"
      />
      <i v-for="d in midnights" :key="d" class="ov-day" :style="{ left: pct(at(d)) }" />
    </div>
    <i
      v-for="m in marks"
      :key="`${m.seq}${m.level}`"
      class="ov-mark"
      :data-bad="m.level === 'error' || undefined"
      :data-ok="(m.level === 'error' && m.back !== null) || undefined"
      :data-hot="(m.seq === hot?.seq && m.level === hot.level) || undefined"
      :style="{ left: pct(at(m.at)) }"
    />
    <i v-if="hover != null" class="ov-hov" :style="{ left: `${hover}px` }" />
    <!-- none round all of the run: it would say nothing -->
    <i class="ov-box" :class="{ back: run.back, all: !run.full && !draft }" :style="{ left: pct(box.x + box.w / 2), width: pct(box.w) }" />
    <Teleport to="body">
      <Transition name="plm-tip">
        <div v-if="tip" class="tl-tip-at" :style="{ left: `${tipLeft}px`, top: `${tip.y}px` }">
          <div ref="tipEl" class="tl-tip plm-tip above" role="tooltip"><span v-html="keyHtml(tip.text)" /></div>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<style scoped>
/* the timeline's own track, thinner */
.ov {
  position: relative;
  height: 14px;
  border-radius: 4px;
  background: var(--track);
  cursor: crosshair;
  touch-action: none;
  outline-offset: 2px;
}
/* more to hit than is drawn, up to the row's edge and the track */
.ov::before {
  content: '';
  position: absolute;
  inset: -4px 0 -2px;
}
.ov:focus-visible {
  outline: 2px solid var(--accent);
}
.ov-clip {
  position: absolute;
  inset: 0;
  overflow: hidden;
  border-radius: 4px;
  pointer-events: none;
}
.ov-bar {
  position: absolute;
  bottom: 0;
  box-sizing: border-box;
  /* the gap to the next one */
  border-right: 0 solid transparent;
  background-color: color-mix(in srgb, var(--muted) 42%, transparent);
  background-clip: padding-box;
  transition:
    height var(--motion) var(--ease),
    border-right-width var(--motion) var(--ease);
}
/* older than what is kept in full */
.ov-bar[data-old] {
  background-color: color-mix(in srgb, var(--muted) 20%, transparent);
}
.ov-day {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 1px;
  background: var(--border-strong);
}
/* as on the timeline: a triangle for a warning, a line for an incident, green once recovered */
.ov-mark {
  position: absolute;
  top: 0;
  width: 6px;
  height: 5px;
  margin-left: -3px;
  background: var(--warn);
  clip-path: polygon(0 0, 100% 0, 50% 100%);
  pointer-events: none;
  opacity: 0.65;
  transform-origin: top;
  transition:
    transform var(--motion) var(--ease),
    opacity var(--motion) var(--ease);
}
/* the one a press would go to */
.ov-mark[data-hot] {
  z-index: 1;
  opacity: 1;
  transform: scale(1.7);
}
.ov-mark[data-hot][data-bad] {
  transform: scaleX(2);
}
.ov-mark[data-bad] {
  width: 2px;
  height: 100%;
  margin-left: -1px;
  background: var(--danger);
  clip-path: none;
}
.ov-mark[data-ok] {
  background: var(--ok);
}
.ov-hov {
  position: absolute;
  top: 1px;
  bottom: 1px;
  width: 1px;
  background: var(--muted);
  opacity: 0.8;
  pointer-events: none;
}
.ov-box {
  position: absolute;
  top: -1px;
  bottom: -1px;
  transform: translateX(-50%);
  box-sizing: border-box;
  /* (not a max() in the width: steps faster than it moves would nest one in the next, for good) */
  min-width: 10px;
  border: 2px solid var(--fg);
  border-radius: 4px;
  pointer-events: none;
  transition:
    left var(--motion) var(--ease),
    width var(--motion) var(--ease),
    opacity var(--motion) var(--ease),
    border-color var(--motion) var(--ease);
}
.ov-box.all {
  opacity: 0;
}
.ov-box.back {
  border-color: var(--past);
}
.ov.hit {
  cursor: pointer;
}
.ov.grab {
  cursor: grab;
}
.ov.grab.drag {
  cursor: grabbing;
}
.ov.drag .ov-box {
  transition: none;
}
</style>
