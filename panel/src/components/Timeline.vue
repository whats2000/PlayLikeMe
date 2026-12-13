<script setup lang="ts">
// The run's timeline: one band per stretch of steps in one state, thick where the frame is kept,
// thin where it was cleared, hollow where the step never had one; red ticks at incidents; a
// playhead on the current step. Dragging, clicking and the arrow keys scrub.
import Button from 'primevue/button'
import vTooltip from 'primevue/tooltip'
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { frameStateAt } from '../domain/frameRanges'
import { bands, formatDuration, indexAt, positions, stateHue } from '../domain/timelineBands'
import { useRun } from '../stores/run'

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

const KEPT = { y: 6, h: 12 }
const THIN = { y: 10, h: 4 }
function fill(state: string | null): string {
  if (state == null) return 'var(--warn)'
  const h = hueOf.value.get(state)
  return h == null ? 'var(--border-strong)' : `hsl(${h} var(--state-s) var(--state-l))`
}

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

function stepText(j: number): string {
  const s = steps.value[j]
  if (!s) return ''
  const parts = [`#${s.seq}`, formatDuration(s.t_ms - t0.value), s.state ?? t('timeline.unknown')]
  if (view.value.ticks.includes(j)) parts.push(t('timeline.incident'))
  const f = frameStateAt(ranges.value, j)
  if (f !== 'kept') parts.push(t(f === 'cleared' ? 'timeline.cleared' : 'timeline.none'))
  return parts.join(' · ')
}

const current = computed(() => (n.value ? stepText(run.index) : ''))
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
const tip = ref<{ text: string; x: number; y: number } | null>(null)
const tipLeft = ref(0)

function at(clientX: number): { j: number; live: boolean; x: number } | null {
  const r = track.value?.getBoundingClientRect()
  if (!r || !n.value || r.width <= 0) return null
  const x = Math.min(r.width, Math.max(0, clientX - r.left))
  const f = x / r.width
  const live = f >= LIVE_EDGE
  return { j: live ? n.value - 1 : indexAt(pos.value, f), live, x }
}

async function showTip(text: string, clientX: number): Promise<void> {
  const r = track.value?.getBoundingClientRect()
  if (!r) return
  tip.value = { text, x: clientX, y: r.top }
  tipLeft.value = clientX
  await nextTick()
  const w = tipEl.value?.offsetWidth ?? 0
  const vw = document.documentElement.clientWidth || window.innerWidth
  tipLeft.value = Math.min(Math.max(4, clientX - w / 2), Math.max(4, vw - w - 4))
}
function hideTip(): void {
  tip.value = null
}

function hoverAt(e: PointerEvent): void {
  const a = at(e.clientX)
  if (!a) return
  hoverX.value = a.x
  void showTip(stepText(a.j) + (a.live ? `\n${t('timeline.releaseLive')}` : ''), e.clientX)
}

function go(e: PointerEvent): void {
  const a = at(e.clientX)
  if (!a) return
  if (a.live) run.goLive()
  else run.select(a.j)
  hoverAt(e)
}

function onDown(e: PointerEvent): void {
  if (e.button !== 0 || !n.value) return
  // the press focuses the track by itself, as a mouse focus (no ring, no keyboard tip)
  track.value?.setPointerCapture?.(e.pointerId)
  dragging.value = true
  go(e)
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

// -- keys ----------------------------------------------------------------------

/** the keyboard gets the same tip, over the step it landed on, with the keys */
function keyTip(): void {
  const r = track.value?.getBoundingClientRect()
  if (!r || !n.value) return
  void showTip(`${current.value}\n${t('timeline.keys')}`, r.left + mid(run.index) * r.width)
}

/** ← → step one at a time (never skipping cleared or no-frame steps); Home and End go to the ends. */
function stepKey(key: string): boolean {
  if (!n.value) return false
  if (key === 'ArrowLeft') run.step(-1)
  else if (key === 'ArrowRight') run.step(1)
  else if (key === 'Home') run.home()
  else if (key === 'End') run.end()
  else return false
  return true
}

function onKey(e: KeyboardEvent): void {
  if (e.altKey || e.ctrlKey || e.metaKey) return
  if (!stepKey(e.key)) return
  e.preventDefault()
  hoverX.value = null
  keyTip()
}

const focusVisible = (el: Element | null) => {
  try { return !!el?.matches(':focus-visible') } catch { return true }
}
function onFocus(): void {
  if (!dragging.value && focusVisible(track.value)) requestAnimationFrame(keyTip)
}

// The same keys work from the canvas or with nothing focused; a text field, the sash or any
// other control keeps its own arrow keys.
function onWindowKey(e: KeyboardEvent): void {
  if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return
  const el = document.activeElement
  const free = !el || el === document.body || (el as HTMLElement).dataset?.region === 'canvas'
  if (free && stepKey(e.key)) e.preventDefault()
}

onMounted(() => window.addEventListener('keydown', onWindowKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onWindowKey))
</script>

<template>
  <div class="tl" :class="{ past: run.past }">
    <div
      ref="track"
      class="tl-track"
      :class="{ drag: dragging, empty: !n }"
      role="slider"
      tabindex="0"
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
      <svg v-if="n" class="tl-svg" aria-hidden="true">
        <template v-for="b in view.bands" :key="b.from">
          <g
            v-if="b.frame === 'none'"
            class="tl-band"
            data-frame="none"
            :data-dim="b.dim || undefined"
          >
            <line :x1="pct(pos[b.from])" :x2="pct(pos[b.to + 1])" :y1="THIN.y + 0.5" :y2="THIN.y + 0.5" />
            <line :x1="pct(pos[b.from])" :x2="pct(pos[b.to + 1])" :y1="THIN.y + THIN.h - 0.5" :y2="THIN.y + THIN.h - 0.5" />
          </g>
          <rect
            v-else
            class="tl-band"
            :data-frame="b.frame"
            :data-dim="b.dim || undefined"
            :x="pct(pos[b.from])"
            :width="pct(pos[b.to + 1] - pos[b.from])"
            :y="b.frame === 'kept' ? KEPT.y : THIN.y"
            :height="b.frame === 'kept' ? KEPT.h : THIN.h"
            :style="{ fill: fill(b.state) }"
          />
        </template>
        <rect
          v-for="(c, k) in changes"
          :key="k"
          class="tl-change"
          :x="pct(c.x)"
          :y="c.inset"
          width="1"
          :height="24 - 2 * c.inset"
        />
      </svg>
      <i v-for="j in view.ticks" :key="j" class="tl-tick" :style="{ left: pct(mid(j)) }" />
      <i v-if="hoverX != null" class="tl-hov" :style="{ left: `${hoverX}px` }" />
      <div v-if="n" class="tl-cur" :style="{ left: pct(mid(run.index)) }" />
    </div>
    <span v-tooltip.top="posTip" class="tl-pos">{{ position }}</span>
    <Button
      v-tooltip.top="t('timeline.liveTip') + ' · End'"
      class="tl-live"
      :class="{ ghost: !run.past }"
      variant="text"
      severity="secondary"
      size="small"
      :aria-label="t('timeline.live')"
      :tabindex="run.past ? undefined : -1"
      @click="run.goLive()"
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M3 3.5l5 4.5-5 4.5zM8.5 3.5l5 4.5-5 4.5z" />
        <path class="bar" d="M14 3v10" />
      </svg>
    </Button>
    <Teleport to="body">
      <div
        v-if="tip"
        ref="tipEl"
        class="tl-tip"
        role="tooltip"
        :style="{ left: `${tipLeft}px`, top: `${tip.y}px` }"
      >{{ tip.text }}</div>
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
    background-color var(--motion) ease-out,
    filter var(--motion) ease-out,
    opacity var(--motion) ease-out;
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
.tl-svg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  overflow: hidden;
  border-radius: 4px;
}
.tl-band {
  transition: opacity var(--motion) ease-out;
}
/* never had a frame: no fill, no state colour, a dashed grey line above and below */
.tl-band[data-frame='none'] line {
  stroke: var(--muted);
  stroke-width: 1;
  stroke-dasharray: 3 3;
}
/* the log filter dims what it rejects (thin stretches less, or they would vanish) */
.tl-band[data-dim][data-frame='kept'] {
  opacity: 0.16;
}
.tl-band[data-dim]:not([data-frame='kept']) {
  opacity: 0.32;
}
.tl-change {
  fill: var(--fg);
}
.tl-tick {
  position: absolute;
  top: 0;
  width: 3px;
  height: 9px;
  margin-left: -1.5px;
  border-radius: 1px;
  background: var(--danger);
  pointer-events: none;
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
  transition: left var(--motion) ease-out;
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
  animation: tl-live-in var(--motion) ease-out;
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
.tl-tip {
  position: fixed;
  z-index: 20;
  transform: translateY(calc(-100% - 8px));
  white-space: pre;
  padding: 6px 8px;
  border-radius: 6px;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--bg);
  background: var(--fg);
  pointer-events: none;
}
</style>
