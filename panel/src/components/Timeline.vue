<script setup lang="ts">
// The run's timeline: one band per stretch of steps in one state, thick where the frame is kept,
// thin where it was cleared, hollow where the step never had one; a line at each incident, red, green when the run went on from it; a
// playhead on the current step. Dragging, clicking and the arrow keys scrub.
import Button from 'primevue/button'
import { keyHtml, onOtherTip, tipShown, vTooltip } from '../directives/tooltip'
import { useEventListener } from '@vueuse/core'
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { incidentAt, recoveredIndex } from '../domain/keyFrames'
import { frameStateAt } from '../domain/frameRanges'
import { addSurface, type MarkTarget, type Rect as ClientRect } from '../domain/markTarget'
import { runLabel } from '../domain/runStart'
import { findEvent } from '../domain/status'
import { bands, formatDuration, indexAt, positions, stateHue, stepKind } from '../domain/timelineBands'
import { useLog } from '../stores/log'
import { useMarks } from '../stores/marks'
import { takenHere } from '../domain/takenHere'
import { useRun } from '../stores/run'
import TimelineBands from './TimelineBands.vue'

const props = defineProps<{
  /** which steps the log filter keeps; the others are dimmed (null: no filter) */
  match?: ((i: number) => boolean) | null
}>()

const { t } = useI18n()
const run = useRun()

/** the far right of the track is "live": a drag or click there follows the newest step again */
const LIVE_EDGE = 0.995

const steps = computed(() => run.steps)
const n = computed(() => steps.value.length)
const ranges = computed(() => run.doc?.run?.frame_ranges ?? [])
const pos = computed(() => positions(steps.value))
const view = computed(() => bands(steps.value, ranges.value, run.doc?.run?.incidents ?? [], props.match ?? undefined))
const hueOf = computed(() => {
  const m = new Map<string, number>()
  run.doc?.scenario.states.forEach((s, k) => m.set(s.id, stateHue(k)))
  return m
})
const t0 = computed(() => run.doc?.run?.start_ms ?? steps.value[0]?.t_ms ?? 0)

const pct = (f: number) => `${f * 100}%`
const mid = (j: number) => (pos.value[j] + pos.value[j + 1]) / 2

/** a thin line where the state changes between two known states; shorter over thin stretches,
 * none inside a stretch that never had a frame */
const changes = computed(() => {
  const out: { x: number; inset: number }[] = []
  let known: string | null = null
  for (let j = 0; j < n.value; j++) {
    const s = steps.value[j].state
    if (s == null) continue
    if (known != null && s !== known) {
      const a = frameStateAt(ranges.value, j - 1)
      const b = frameStateAt(ranges.value, j)
      if (!(a === 'none' && b === 'none')) out.push({ x: pos.value[j], inset: a === 'kept' && b === 'kept' ? 3 : 9 })
    }
    known = s
  }
  return out
})

/** the worst log line of each step: an error stands for an incident, a warning is said */
const log = useLog()
const levelAt = computed(() => {
  const m = new Map<number, 'warn' | 'error'>()
  for (const l of log.lines) if (l.level === 'error' || (l.level === 'warn' && !m.has(l.i))) m.set(l.i, l.level)
  return m
})
/** a step between screens: what it waits for, how long it has waited and its limit */
function transitAt(j: number): { s: string; e: string; l: string } | null {
  const d = run.doc
  if (!d) return null
  for (let k = j; k >= 0 && steps.value[k]!.status === 'expecting'; k--) {
    const st = steps.value[k]!
    if (!st.fired.length) continue
    const ex = st.fired.map((id) => findEvent(d.scenario, id)?.expect).reverse().find((x) => x)
    if (!ex) return null
    return { s: ex.state, e: formatDuration(steps.value[j]!.t_ms - st.t_ms), l: formatDuration(ex.timeout_ms) }
  }
  return null
}
/** a step with no state, in words: the wait it is in, the screen it expects, or unknown */
function noState(j: number): string {
  const s = steps.value[j]!
  const k = stepKind(s)
  if (k === 'wait') return t(s.status === 'yielded' ? 'status.yielded' : `status.${s.status}`)
  const tr = k === 'transit' ? transitAt(j) : null
  return tr ? t('timeline.transit', tr) : t('timeline.unknown')
}

/** a step in words; `bare`: without the filter's answer, which the tip says with an icon */
function stepText(j: number, bare = false): string {
  const s = steps.value[j]
  if (!s) return ''
  const parts = [`#${s.seq}`, formatDuration(s.t_ms - t0.value), s.state != null && stepKind(s) === 'state' ? s.state : noState(j)]
  const lv = levelAt.value.get(j)
  if (view.value.ticks.includes(j) || lv === 'error') {
    parts.push(t('timeline.incident'))
    const inc = incidentAt(run.doc?.run?.incidents, s.seq)
    const back = inc && view.value.ticks.includes(j) ? steps.value[recoveredIndex(steps.value, inc)] : null
    if (back) parts.push(t('insp.recoveredAt', { n: back.seq }))
  }
  else if (lv === 'warn') parts.push(t('timeline.warning'))
  const f = frameStateAt(ranges.value, j)
  if (f !== 'kept') parts.push(t(f === 'cleared' ? 'timeline.cleared' : 'timeline.none'))
  if (props.match && !bare) parts.push(t(props.match(j) ? 'timeline.match' : 'timeline.noMatch'))
  return parts.join(' · ')
}

const current = computed(() => (n.value ? stepText(run.index) : ''))
/** ⏭ goes to the newest step, or to the hosted run while another run is viewed */
const liveName = computed(() => {
  const h = run.hostedRun
  const s = run.doc?.scenario.id
  return run.elsewhere && h && s ? t('timeline.toHosted', { r: runLabel(s, h) }) : t('timeline.live')
})
const liveTip = computed(() => (run.elsewhere ? liveName.value : t('timeline.liveTip')))
const position = computed(() => {
  const s = steps.value[run.index]
  return s ? t('timeline.pos', { s: s.seq, i: run.index + 1, n: n.value }) : '—'
})
const posTip = computed(() => {
  const s = steps.value[run.index]
  if (!s) return t('timeline.empty')
  return `${t('timeline.since', { d: formatDuration(s.t_ms - t0.value) })} · ${run.follow ? t('timeline.following') : t('timeline.back')}`
})

// -- pointer -------------------------------------------------------------------

const track = ref<HTMLElement | null>(null)
const tipEl = ref<HTMLElement | null>(null)
const dragging = ref(false)
/** the hover line, in px from the track's left edge */
const hoverX = ref<number | null>(null)
/** `match`: whether the log filter keeps the step (null: no filter) */
const tip = ref<{ text: string; x: number; y: number; match: boolean | null } | null>(null)
const tipLeft = ref(0)

/** the incident whose line is at or beside client (x, y), as its step's index: in a long run a step is far less
 * than a pixel wide, so its own place on the track could not be pointed at */
const TICK_R = 7
function tickAt(clientX: number): { j: number; live: boolean; x: number } | null {
  const r = track.value?.getBoundingClientRect()
  if (!r || r.width <= 0) return null
  let best: { j: number; live: boolean; x: number } | null = null
  let near = TICK_R
  for (const j of view.value.ticks) {
    const x = mid(j) * r.width
    const d = Math.abs(clientX - r.left - x)
    // the newest step is still the way back to live
    if (d <= near) [best, near] = [{ j, live: j === n.value - 1, x }, d]
  }
  return best
}
function at(clientX: number): { j: number; live: boolean; x: number } | null {
  const r = track.value?.getBoundingClientRect()
  if (!r || !n.value || r.width <= 0) return null
  const x = Math.min(r.width, Math.max(0, clientX - r.left))
  const f = x / r.width
  const live = f >= LIVE_EDGE
  return { j: live ? n.value - 1 : indexAt(pos.value, f), live, x }
}

async function showTip(j: number, more: string, clientX: number): Promise<void> {
  const r = track.value?.getBoundingClientRect()
  if (!r) return
  tip.value = { text: stepText(j, true) + (more && `\n${more}`), x: clientX, y: r.top, match: props.match ? props.match(j) : null }
  // one tip at a time: any other gives way to this one
  tipShown('timeline')
  tipLeft.value = clientX
  await nextTick()
  const w = tipEl.value?.offsetWidth ?? 0
  const vw = document.documentElement.clientWidth || window.innerWidth
  tipLeft.value = Math.min(Math.max(4, clientX - w / 2), Math.max(4, vw - w - 4))
}
function hideTip(): void {
  tip.value = null
}
// ...and this one gives way to any other (the demo's one Tip)
onBeforeUnmount(onOtherTip('timeline', hideTip))

function hoverAt(e: PointerEvent): void {
  const a = (dragging.value ? null : tickAt(e.clientX)) ?? at(e.clientX)
  if (!a) return
  hoverX.value = a.x
  void showTip(a.j, a.live ? t('timeline.releaseLive') : '', e.clientX)
}

/** where a press took an incident's line: until the pointer really moves, it stays on that step */
let tickX: number | null = null
function go(e: PointerEvent, press = false): void {
  const tick = press ? tickAt(e.clientX) : null
  if (press) tickX = tick ? e.clientX : null
  else if (tickX !== null && Math.abs(e.clientX - tickX) < 4) return
  else tickX = null
  const a = tick ?? at(e.clientX)
  if (!a) return
  // the far right is this run's newest step; only ⏭ and End go to another (the hosted) run
  if (a.live) run.end()
  else run.select(a.j)
  hoverX.value = a.x
  void showTip(a.j, a.live ? t('timeline.releaseLive') : '', e.clientX)
}

function onDown(e: PointerEvent): void {
  if (e.button !== 0 || !n.value) return
  // the press focuses the track by itself, as a mouse focus (no ring, no keyboard tip)
  track.value?.setPointerCapture?.(e.pointerId)
  dragging.value = true
  go(e, true)
}
function onMove(e: PointerEvent): void {
  if (dragging.value) go(e)
  else hoverAt(e)
}
function onUp(e: PointerEvent): void {
  if (!dragging.value) return
  dragging.value = false
  track.value?.releasePointerCapture?.(e.pointerId)
}
function onLeave(): void {
  if (dragging.value) return
  hoverX.value = null
  hideTip()
}

// -- feedback marks: a mark on the track is the step under the pointer, drawn at that step's x ----

const MARK_W = 8
const offMark = addSurface('strip', {
  hit: (x: number, y: number): MarkTarget | null => {
    const tr = track.value
    const top = document.elementFromPoint?.(x, y)
    if (!tr || !top || !tr.contains(top)) return null
    const a = tickAt(x) ?? at(x)
    const s = a ? steps.value[a.j] : undefined
    return s ? { kind: 'step', ref: `#${s.seq}`, seq: s.seq, name: t('mk.timeline', { n: s.seq }) } : null
  },
  rect: (tg: MarkTarget): ClientRect | null => {
    const r = track.value?.getBoundingClientRect()
    if (tg.kind !== 'step' || !r || r.width <= 0) return null
    const j = steps.value.findIndex((s) => s.seq === tg.seq)
    if (j < 0) return null
    return { x: r.left + mid(j) * r.width - MARK_W / 2, y: r.top, width: MARK_W, height: r.height }
  },
})
onBeforeUnmount(offMark)

// -- keys ----------------------------------------------------------------------

/** the keyboard gets the same tip, over the step it landed on, with the keys */
function keyTip(): void {
  const r = track.value?.getBoundingClientRect()
  if (!r || !n.value) return
  void showTip(run.index, `${t('timeline.keys')}${props.match ? ` · ${t('timeline.f8')}` : ''}`, r.left + mid(run.index) * r.width)
}

/** ← → step one at a time (never skipping cleared or no-frame steps); PageUp / PageDown by 10 (on
 * the track); Home and End go to the ends. */
function stepKey(key: string, pages = false): boolean {
  if (!n.value) return false
  if (key === 'ArrowLeft') run.step(-1)
  else if (key === 'ArrowRight') run.step(1)
  else if (pages && key === 'PageUp') run.step(-10)
  else if (pages && key === 'PageDown') run.step(10)
  else if (key === 'Home') run.home()
  else if (key === 'End') run.goLive()
  else return false
  return true
}

function onKey(e: KeyboardEvent): void {
  if (e.altKey || e.ctrlKey || e.metaKey) return
  if (!stepKey(e.key, true)) return
  e.preventDefault()
  hoverX.value = null
  keyTip()
}

const focusVisible = (el: Element | null) => {
  try { return !!el?.matches(':focus-visible') } catch { return true }
}
function onFocus(): void {
  // drawn next frame, and only if the focus is still here (Tab passing through leaves no tip behind)
  if (!dragging.value && focusVisible(track.value)) requestAnimationFrame(() => document.activeElement === track.value && keyTip())
}

// The same keys work from wherever the focus is (a title-bar or inspector button too), as in the
// demo; what has arrow keys of its own keeps them: a field, a sash, a slider, an open menu or
// popover, and marking. Home and End also stay with a list that scrolls (the inspector, the log).
const OWN_KEYS = 'input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="separator"], [role="slider"], [role="menu"], [role="menubar"], [role="listbox"], [role="dialog"], .p-popover'
const OWN_ENDS = '.ib-sc, .evl-list'
const marks = useMarks()
function onWindowKey(e: KeyboardEvent): void {
  if (takenHere(e) || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || marks.picking) return
  if (document.querySelector('[role="menu"], .p-popover')) return
  const el = document.activeElement
  if (el?.closest?.(OWN_KEYS)) return
  if ((e.key === 'Home' || e.key === 'End') && el?.closest?.(OWN_ENDS)) return
  if (stepKey(e.key)) e.preventDefault()
}

// bound at mount, so the window's keys reach the handlers in the order they mounted
onMounted(() => useEventListener(window, 'keydown', onWindowKey))
</script>

<template>
  <div class="tl" :class="{ past: run.past }">
    <!-- the far left of the row: the event log's button -->
    <slot name="start" />
    <div
      ref="track"
      class="tl-track"
      :class="{ drag: dragging, empty: !n }"
      role="slider"
      tabindex="0"
      data-mark="timeline"
      :data-mark-name="t('mk.timeline', { n: run.steps[run.index]?.seq ?? '' })"
      :aria-label="t('region.timeline')"
      aria-valuemin="0"
      :aria-valuemax="Math.max(0, n - 1)"
      :aria-valuenow="run.index"
      :aria-valuetext="current || t('timeline.empty')"
      :aria-disabled="!n || undefined"
      @pointerdown="onDown"
      @pointermove="onMove"
      @pointerup="onUp"
      @pointercancel="onUp"
      @pointerleave="onLeave"
      @keydown="onKey"
      @focus="onFocus"
      @blur="hideTip"
    >
      <TimelineBands
        v-if="n"
        :bands="view.bands"
        :pos="pos"
        :changes="changes"
        :ticks="view.ticks"
        :recovered="view.recovered"
        :hues="hueOf"
        :match="props.match ?? null"
      />
      <i v-if="hoverX != null" class="tl-hov" :style="{ left: `${hoverX}px` }" />
      <div v-if="n" class="tl-cur" :style="{ left: pct(mid(run.index)) }" />
    </div>
    <span v-tooltip.top="posTip" class="tl-pos">{{ position }}</span>
    <Button
      v-tooltip.top="liveTip + ' · End'"
      class="tl-live"
      :class="{ ghost: !run.past }"
      variant="text"
      severity="secondary"
      size="small"
      :aria-label="liveName"
      :tabindex="run.past ? undefined : -1"
      @click="run.goLive()"
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M3 3.5l5 4.5-5 4.5zM8.5 3.5l5 4.5-5 4.5z" />
        <path class="bar" d="M14 3v10" />
      </svg>
    </Button>
    <!-- the far right of the row: the connection dot -->
    <slot name="end" />
    <Teleport to="body">
      <Transition name="plm-tip">
        <div v-if="tip" class="tl-tip-at" :style="{ left: `${tipLeft}px`, top: `${tip.y}px` }">
          <div ref="tipEl" class="tl-tip plm-tip above" role="tooltip">
            <!-- the log filter: a solid funnel for a step it keeps, a hollow dashed one for a step it drops -->
            <svg v-if="tip.match !== null" class="tl-match" :data-match="tip.match" viewBox="0 0 16 16" role="img" :aria-label="t(tip.match ? 'timeline.match' : 'timeline.noMatch')">
              <path d="M1.8 2.5h12.4L9.6 8.2v5.6l-3.2-1.9V8.2z" />
            </svg><span v-html="keyHtml(tip.text)" />
          </div>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<style scoped>
.tl {
  height: 36px;
  flex: none;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 6px;
  min-width: 0;
  border-top: 1px solid var(--border);
  background: var(--side);
  /* filter and opacity: the offline greying of every region (App), kept alongside the tint */
  transition:
    background-color var(--motion) var(--ease),
    filter var(--motion) var(--ease),
    opacity var(--motion) var(--ease);
}
/* looking back: tinted a little blue, and the way back to live shows */
.tl.past {
  background: color-mix(in srgb, var(--past) 7%, var(--side));
}

.tl-track {
  position: relative;
  flex: 1;
  min-width: 0;
  height: 24px;
  border-radius: 4px;
  background: var(--track);
  cursor: pointer;
  touch-action: none;
  outline-offset: 2px;
}
.tl-track.empty {
  cursor: default;
}
.tl-track:focus-visible {
  outline: 2px solid var(--accent);
}
.tl-match {
  /* on the words' own line (the page's base style makes every svg a block) */
  display: inline-block;
  width: 13px;
  height: 13px;
  margin-right: 6px;
  vertical-align: -2px;
  fill: currentColor;
  stroke: currentColor;
  stroke-width: 1.4;
  stroke-linejoin: round;
}
.tl-match[data-match='false'] {
  fill: none;
  stroke-dasharray: 2.2 1.7;
}
.tl-hov {
  position: absolute;
  top: 2px;
  bottom: 2px;
  width: 1px;
  background: var(--muted);
  opacity: 0.8;
  pointer-events: none;
}
/* the playhead: full height over thick, thin and hollow stretches alike */
.tl-cur {
  position: absolute;
  top: -3px;
  bottom: -3px;
  width: 3px;
  margin-left: -1.5px;
  border-radius: 2px;
  background: var(--fg);
  box-shadow: 0 0 0 2px var(--side);
  pointer-events: none;
  transition: left var(--motion) var(--ease);
}
.tl-track.drag .tl-cur {
  transition: none;
}

.tl-pos {
  flex: none;
  min-width: 64px;
  text-align: right;
  font-size: 11.5px;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.tl-live {
  flex: none;
  width: 28px;
  height: 28px;
  padding: 0;
  color: var(--accent);
}
.tl-live svg {
  width: 16px;
  height: 16px;
  fill: currentColor;
  stroke: currentColor;
  stroke-width: 1.4;
  stroke-linejoin: round;
}
.tl-live .bar {
  fill: none;
}
.tl-live:not(.ghost) {
  animation: tl-live-in var(--motion) var(--ease);
}
.tl-live.ghost {
  visibility: hidden;
}
@keyframes tl-live-in {
  from {
    transform: translateX(6px);
    opacity: 0;
  }
}
</style>

<style>
/* teleported to <body>, so not scoped */
/* placed above the track; the look is the shared tip's (tip.css) */
.tl-tip-at {
  position: fixed;
  z-index: 20;
  transform: translateY(calc(-100% - 6px));
  pointer-events: none;
}
.tl-tip {
  width: max-content;
  font-variant-numeric: tabular-nums;
}
</style>
