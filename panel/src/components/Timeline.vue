<script setup lang="ts">
// The run's timeline: one band per stretch of steps in one state, thick where the frame is kept,
// thin where it was cleared, hollow where the step never had one; a line at each incident, red, green when the run went on from it; a
// playhead on the current step; a triangle at each warning. Dragging, clicking and the arrow keys
// scrub. It shows a part of a long run, or the part drawn on the strip above it, which is the whole
// run (RunOverview).
import Button from 'primevue/button'
import { keyHtml, onOtherTip, tipShown, vTooltip } from '../directives/tooltip'
import { useEventListener } from '@vueuse/core'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { clock, dayClock } from '../domain/clock'
import { incidentAt, recoveredIndex } from '../domain/keyFrames'
import { frameStateAt } from '../domain/frameRanges'
import { addSurface, type MarkTarget, type Rect as ClientRect } from '../domain/markTarget'
import { runLabel } from '../domain/runStart'
import { findEvent } from '../domain/status'
import { bands, drawnBands, formatDuration, indexAt, markAt, positions, stateHue, stepKind } from '../domain/timelineBands'
import { useLog } from '../stores/log'
import { useMarks } from '../stores/marks'
import { takenHere } from '../domain/takenHere'
import { useRun } from '../stores/run'
import RunOverview from './RunOverview.vue'
import TimelineBands from './TimelineBands.vue'

const props = defineProps<{
  /** which steps the log filter keeps; the others are dimmed (null: no filter) */
  match?: ((i: number) => boolean) | null
}>()

const { t } = useI18n()
const run = useRun()

/** the far right of the track is "live": a drag or click there follows the newest step again */
const LIVE_EDGE = 0.995

/** the whole run is above, in a strip of its own: from the start, as most scenarios have a run and
 * the canvas would be pushed up when it is read */
const strip = computed(() => !run.doc || !!run.doc.run)
const steps = computed(() => run.steps)
const n = computed(() => steps.value.length)
const ranges = computed(() => run.doc?.run?.frame_ranges ?? [])
/** the time of day the track is: for a long run what the overview's box holds, else the whole run */
const axis = computed(() => {
  if (run.full) return run.window
  const [a, z] = [steps.value[0], steps.value.at(-1)]
  return a && z ? { from: a.at, to: z.at + (z.at - a.at) / Math.max(1, n.value - 1) } : { from: 0, to: 0 }
})
const pos = computed(() => positions(steps.value, run.full ? axis.value : undefined))
/** another stretch is being read: the bands are a thread until it is here, then open on it */
const folded = ref(false)
let unfold = 0
watch(() => run.full && run.reading, (on) => {
  cancelAnimationFrame(unfold)
  if (on) folded.value = true
  // once the new one is drawn: that frame is a long one, and would take the opening with it
  else unfold = requestAnimationFrame(() => (unfold = requestAnimationFrame(() => (folded.value = false))))
})
onBeforeUnmount(() => cancelAnimationFrame(unfold))
/** where the playhead stands: on its step, or at the very time while the run stood still */
const head = computed(() => {
  const { from, to } = run.aim ?? axis.value
  if (run.aim && run.aimAt !== null) return Math.min(1, Math.max(0, (run.aimAt - from) / (to - from)))
  return run.still !== null && to > from ? Math.min(1, Math.max(0, (run.still - from) / (to - from))) : mid(run.index)
})
/** what is marked and may be pressed: not a step from before the box, only here for what follows it */
const inBox = (j: number) => !run.full || steps.value[j]!.at >= axis.value.from
const ticks = computed(() => view.value.ticks.filter(inBox))
const view = computed(() => bands(steps.value, ranges.value, run.doc?.run?.incidents ?? [], props.match ?? undefined))
const drawn = computed(() => drawnBands(view.value.bands, pos.value))
const hueOf = computed(() => {
  const m = new Map<string, number>()
  run.doc?.scenario.states.forEach((s, k) => m.set(s.id, stateHue(k)))
  return m
})
const t0 = computed(() => run.doc?.run?.start_ms ?? steps.value[0]?.t_ms ?? 0)

const pct = (f: number) => `${f * 100}%`
const mid = (j: number) => markAt(pos.value, j, steps.value)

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
      // (one a pixel is enough)
      const near = out.length > 0 && pos.value[j] - out[out.length - 1].x < 1 / 1200
      if (!near && !(a === 'none' && b === 'none')) out.push({ x: pos.value[j], inset: a === 'kept' && b === 'kept' ? 3 : 9 })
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
const warns = computed(() => {
  const ticks = new Set(view.value.ticks)
  return [...levelAt.value].filter(([j, l]) => l === 'warn' && j >= 0 && j < n.value && !ticks.has(j) && inBox(j)).map(([j]) => j)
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
  // (Observe never hands over: it only could not see the game)
  if (k === 'wait') return t(s.status === 'yielded' ? (run.doc?.run?.mode === 'observe' ? 'status.outOfView' : 'status.yielded') : `status.${s.status}`)
  const tr = k === 'transit' ? transitAt(j) : null
  return tr ? t('timeline.transit', tr) : t('timeline.unknown')
}

/** a step in words; `bare`: without the filter's answer, which the tip says with an icon */
function stepText(j: number, bare = false): string {
  const s = steps.value[j]
  if (!s) return ''
  const parts = [`#${s.seq}`, dayClock(s.at, true), s.state != null && stepKind(s) === 'state' ? s.state : noState(j)]
  const lv = levelAt.value.get(j)
  if (view.value.ticks.includes(j) || lv === 'error') {
    parts.push(t('timeline.incident'))
    const inc = incidentAt(run.doc?.run?.incidents, s.seq)
    const back = inc && view.value.ticks.includes(j) ? steps.value[recoveredIndex(steps.value, inc)] : null
    if (back) parts.push(t('insp.recoveredAt', { n: back.seq }))
  }
  else if (lv === 'warn') parts.push(t('timeline.warning'))
  const f = frameStateAt(ranges.value, j)
  if (f !== 'kept') parts.push(t(f === 'cleared' ? (run.doc?.run?.limit_cut ? 'timeline.clearedLimit' : 'timeline.cleared') : 'timeline.none'))
  if (props.match && !bare) parts.push(t(props.match(j) ? 'timeline.match' : 'timeline.noMatch'))
  return parts.join(' · ')
}

/** a time the run stood still at: when, and since when */
const stillText = (j: number, at: number) => [dayClock(at, true), t('timeline.still'), t('timeline.stillSince', { a: dayClock(steps.value[j]!.at) })].join(' · ')
const current = computed(() => (!n.value ? '' : run.still !== null ? stillText(run.index, run.still) : stepText(run.index)))
/** ⏭ goes to the newest step, or to the hosted run while another run is viewed */
const liveName = computed(() => {
  const h = run.hostedRun
  const s = run.doc?.scenario.id
  return run.elsewhere && h && s ? t('timeline.toHosted', { r: runLabel(s, h) }) : t('timeline.live')
})
const liveTip = computed(() => (run.elsewhere ? liveName.value : t('timeline.liveTip')))
const position = computed(() => {
  const s = steps.value[run.index]
  const at = (run.aim ? run.aimAt : null) ?? run.still ?? s?.at
  return at === undefined ? '—' : run.back || run.aim ? dayClock(at) : clock(at)
})
const posTip = computed(() => {
  const s = steps.value[run.index]
  if (!s) return t('timeline.empty')
  if (run.still !== null) return stillText(run.index, run.still)
  return `#${s.seq} · ${t('timeline.since', { d: formatDuration(s.t_ms - t0.value) })} · ${run.follow ? t('timeline.following') : t('timeline.back')}`
})

// -- pointer -------------------------------------------------------------------

const track = ref<HTMLElement | null>(null)
const tipEl = ref<HTMLElement | null>(null)
const dragging = ref(false)
/** the hover line, in px from the track's left edge */
const hoverX = ref<number | null>(null)
/** the mark a press would go to: it is drawn in full, and larger, over its own (here, not in the
 * bands, which a hover does not draw again) */
const hot = ref<{ x: number; level: 'warn' | 'error' | 'ok' } | null>(null)
/** `match`: whether the log filter keeps the step (null: no filter) */
const tip = ref<{ text: string; x: number; y: number; match: boolean | null } | null>(null)
const tipLeft = ref(0)

/** a place on the track: the step, and the time of day where the run stood still */
interface Spot {
  j: number
  live: boolean
  x: number
  at?: number
}
/** the incident or warning whose mark is at or beside client (x, y), as its step's index: in a long run a step is far less
 * than a pixel wide, so its own place on the track could not be pointed at */
const TICK_R = 7
const WARN_R = 5
function tickAt(clientX: number): Spot | null {
  const r = track.value?.getBoundingClientRect()
  if (!r || r.width <= 0) return null
  let best: Spot | null = null
  let near = TICK_R
  for (const j of ticks.value) {
    const x = mid(j) * r.width
    const d = Math.abs(clientX - r.left - x)
    // the newest step is still the way back to live
    if (d <= near) [best, near] = [{ j, live: j === n.value - 1, x }, d]
  }
  near = Math.min(near, WARN_R)
  for (const j of warns.value) {
    const x = mid(j) * r.width
    const d = Math.abs(clientX - r.left - x)
    if (d < near) [best, near] = [{ j, live: j === n.value - 1, x }, d]
  }
  return best
}
function at(clientX: number): Spot | null {
  const r = track.value?.getBoundingClientRect()
  if (!r || !n.value || r.width <= 0) return null
  const x = Math.min(r.width, Math.max(0, clientX - r.left))
  const f = x / r.width
  const live = !run.back && f >= LIVE_EDGE
  const j = live ? n.value - 1 : indexAt(pos.value, f)
  const { from, to } = axis.value
  return { j, live, x, ...(stepKind(steps.value[j]!) === 'wait' ? { at: from + f * (to - from) } : {}) }
}

async function showTip(j: number, more: string, clientX: number, at?: number): Promise<void> {
  const r = track.value?.getBoundingClientRect()
  if (!r) return
  tip.value = { text: (at === undefined ? stepText(j, true) : stillText(j, at)) + (more && `\n${more}`), x: clientX, y: r.top, match: props.match ? props.match(j) : null }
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
  const mark = tickAt(e.clientX)
  const a = mark ?? at(e.clientX)
  if (!a) return
  hot.value = mark && { x: mid(mark.j), level: !view.value.ticks.includes(mark.j) ? 'warn' : view.value.recovered.includes(mark.j) ? 'ok' : 'error' }
  hoverX.value = mark ? null : a.x
  void showTip(a.j, a.live ? t('timeline.releaseLive') : '', e.clientX, a.at)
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
  if (a.live && !run.back) run.end()
  else run.select(a.j, a.at)
  hoverX.value = a.x
  void showTip(a.j, a.live ? t('timeline.releaseLive') : '', e.clientX, a.at)
}

function onDown(e: PointerEvent): void {
  if (e.button !== 0 || !n.value) return
  // the press focuses the track by itself, as a mouse focus (no ring, no keyboard tip)
  track.value?.setPointerCapture?.(e.pointerId)
  dragging.value = true
  hot.value = null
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
  hot.value = null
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
/** the overview stays drawn while its room closes (--motion) */
const foldAway = (_el: Element, done: () => void) => void setTimeout(done, 180)
function onFocus(): void {
  // drawn next frame, and only if the focus is still here (Tab passing through leaves no tip behind)
  if (!dragging.value && focusVisible(track.value)) requestAnimationFrame(() => document.activeElement === track.value && keyTip())
}

// The same keys work from wherever the focus is (a title-bar or inspector button too), as in the
// demo; what has arrow keys of its own keeps them: a field, a sash, a slider, an open menu or
// popover, and marking. Home and End also stay with what scrolls (the inspector, the log, a scenario's code).
const OWN_KEYS = 'input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="separator"], [role="slider"], [role="menu"], [role="menubar"], [role="listbox"], [role="dialog"], .p-popover'
const OWN_ENDS = '.ib-sc, .evl-list, .cr'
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
  <!-- dragstart: text already selected under a press (Ctrl+A) would be dragged by the browser, which
       ends the slider's own drag; so it is on everything here that is dragged by hand -->
  <div class="tl" :class="{ past: run.past, whole: strip }" @dragstart.prevent>
    <!-- the far left of the row: the event log's button -->
    <slot name="start" />
    <!-- the other end of ⏭ -->
    <Button
      v-if="strip"
      v-tooltip.top="t('timeline.first') + ' · Home'"
      class="tl-first"
      variant="text"
      severity="secondary"
      size="small"
      :aria-label="t('timeline.first')"
      :aria-disabled="run.first || undefined"
      @click="run.first || run.home()"
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M13 3.5L8 8l5 4.5zM7.5 3.5L2.5 8l5 4.5z" />
        <path class="bar" d="M2 3v10" />
      </svg>
    </Button>
    <div class="tl-mid">
      <div class="tl-over" :inert="!strip">
        <Transition :css="false" @leave="foldAway">
          <RunOverview v-if="strip" @jumped="track?.focus({ preventScroll: true })" />
        </Transition>
      </div>
      <div
        ref="track"
        class="tl-track"
        :class="{ drag: dragging, empty: !n, fold: folded }"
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
        :aria-busy="folded || undefined"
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
          :bands="drawn"
          :pos="pos"
          :changes="changes"
          :steps="steps"
          :still="t('timeline.still')"
          :ticks="ticks"
          :recovered="view.recovered"
          :warns="warns"
          :hues="hueOf"
          :match="props.match ?? null"
        />
        <i v-if="hot && !folded" class="tl-hot" :data-level="hot.level" :style="{ left: pct(hot.x) }" />
        <i v-if="hoverX != null" class="tl-hov" :style="{ left: `${hoverX}px` }" />
        <div v-if="n" class="tl-cur" :style="{ left: pct(head) }" />
      </div>
    </div>
    <span v-tooltip.top="posTip" class="tl-pos">{{ position }}</span>
    <Button
      v-tooltip.top="liveTip + ' · End'"
      class="tl-live"
      variant="text"
      severity="secondary"
      size="small"
      :aria-label="liveName"
      :aria-disabled="!run.past || undefined"
      @click="run.past && run.goLive()"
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
  user-select: none;
}
/* filter and opacity: the offline greying of every region (App), kept alongside the tint and the
   height; .region, as App's own rule for it has the same weight and comes later */
.tl.region {
  transition:
    height var(--motion) var(--ease),
    background-color var(--motion) var(--ease),
    filter var(--motion) var(--ease),
    opacity var(--motion) var(--ease);
}
.tl-mid {
  flex: 1;
  min-width: 0;
  align-self: stretch;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  padding-bottom: 6px;
}
.tl-over {
  height: 0;
  opacity: 0;
  transition:
    height var(--motion) var(--ease),
    opacity var(--motion) var(--ease);
}
/* with a run: two lines. Beside the whole run, how fresh the picture is; beside the stretch shown,
   ⏮ and ⏭ on either side of it, then the time it stands on. The log button is on the left. */
.tl.whole {
  height: 46px;
  padding-top: 2px;
  display: grid;
  grid-template: 22px 18px / auto minmax(0, 1fr) auto auto;
  align-content: start;
  gap: 0 6px;
}
.tl.whole .tl-over {
  height: 18px;
  opacity: 1;
}
.tl.whole > .tl-mid {
  grid-area: 1 / 2 / 3 / 3;
  height: 43px;
  padding-bottom: 3px;
}
.tl.whole > :deep([data-log-button]) {
  grid-area: 1 / 1 / 2 / 2;
  height: 20px;
}
.tl.whole > .tl-first {
  grid-area: 2 / 1 / 3 / 2;
  height: 18px;
}
.tl.whole > :deep(.hs) {
  grid-area: 1 / 3 / 2 / 5;
  justify-self: end;
  height: 20px;
}
/* the track is lower here, its stretches as thick as ever: the empty edge above and below them goes */
.tl.whole .tl-track {
  height: 18px;
}
.tl.whole .tl-track :deep(.tl-svg) {
  clip-path: inset(3px 0 round 4px);
}
/* more to press than is drawn */
.tl.whole .tl-track::before {
  content: '';
  position: absolute;
  inset: -2px 0 -3px;
}
.tl.whole .tl-cur {
  top: -2px;
  bottom: -2px;
}
.tl.whole > .tl-live {
  grid-area: 2 / 3 / 3 / 4;
  height: 18px;
}
.tl.whole > .tl-pos {
  grid-area: 2 / 4 / 3 / 5;
  padding-right: 6px;
}
/* looking back: tinted a little blue, and the way back to live shows */
.tl.past {
  background: color-mix(in srgb, var(--past) 7%, var(--side));
}

.tl-track {
  position: relative;
  flex: none;
  min-width: 0;
  height: 24px;
  transition: opacity var(--motion) var(--ease);
  border-radius: 4px;
  background: var(--track);
  cursor: pointer;
  touch-action: none;
  outline-offset: 2px;
}
/* another stretch is being read: the bands draw together to a thread, then open on the new one
   (the store waits for the first half: FOLD_MS) */
.tl-track :deep(.tl-svg) {
  transition: transform var(--motion) var(--ease);
}
.tl-track.fold :deep(.tl-svg) {
  transform: scaleY(0.17);
  transition-duration: min(120ms, var(--motion));
}
.tl-track.fold :deep(.tl-warn),
.tl-track.fold :deep(.tl-tick),
.tl-track.fold :deep(.tl-still) {
  opacity: 0;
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
/* the mark a press would go to */
.tl-hot {
  position: absolute;
  z-index: 2;
  top: 0;
  bottom: 0;
  width: 4px;
  margin-left: -2px;
  background: var(--danger);
  pointer-events: none;
}
.tl-hot[data-level='ok'] {
  background: var(--ok);
}
.tl-hot[data-level='warn'] {
  bottom: auto;
  width: 10px;
  height: 8px;
  margin-left: -5px;
  background: var(--warn);
  clip-path: polygon(0 0, 100% 0, 50% 100%);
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

.tl-first,
.tl-live {
  flex: none;
  width: 28px;
  height: 28px;
  padding: 0;
  transition:
    opacity var(--motion) var(--ease),
    color var(--motion) var(--ease);
}
.tl-live {
  color: var(--accent);
}
/* at that end already: it keeps its place, dimmed */
.tl-first[aria-disabled],
.tl-live[aria-disabled] {
  color: var(--muted);
  opacity: 0.4;
  cursor: default;
}
.tl-first svg,
.tl-live svg {
  width: 16px;
  height: 16px;
  fill: currentColor;
  stroke: currentColor;
  stroke-width: 1.4;
  stroke-linejoin: round;
}
.tl-first .bar,
.tl-live .bar {
  fill: none;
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
