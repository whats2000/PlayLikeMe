<script setup lang="ts">
// An incident's details, slid out beside the inspector: the three screens that tell its story, then
// the plain fields in panel words and the decisions the run took before the pause. The step detail
// already has the reason, the frame and the rules, so none of that is here. It belongs to the step
// shown: the alert's toggle opens it; ✕, Esc, the toggle again, any move of the timeline, another
// selection or a closed inspector shut it.
// Where it goes: attached to the inspector's open side, over the canvas, while the canvas keeps
// room beside it; where it does not (a narrow window, the bottom dock, a maximised inspector) it
// covers the inspector below its frame viewer, which stays in view: a key frame picked here is
// looked at there, in the inspector's own viewer, with the timeline where it was. The inspector
// itself never moves. It is a pane of its own for feedback marks (data-region), marked as the inspector is. The element stays mounted; it slides in and out (instant with reduced motion).
import { useEventListener, useResizeObserver } from '@vueuse/core'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { vTooltip } from '../directives/tooltip'
import { api, frameUrl } from '../api/client'
import type { Incident } from '../api/contract'
import { motionMs } from '../canvas/motion'
import { isSide } from '../domain/dock'
import { register } from '../domain/escStack'
import { frameRefFor } from '../domain/frameRanges'
import { decisionsBefore, incidentAt, incidentIndex, keyFrames, type KeyFrame } from '../domain/keyFrames'
import { incidentWords } from '../domain/statusWords'
import { formatDuration } from '../domain/timelineBands'
import { useConnection } from '../stores/connection'
import { useInspector } from '../stores/inspector'
import { useLayout } from '../stores/layout'
import { useReview } from '../stores/review'
import { useRun } from '../stores/run'
import { refKey, useSelection } from '../stores/selection'
import InspectorScroll from './InspectorScroll.vue'
import LoadingSpin from './LoadingSpin.vue'
import './inspector.css'

const props = defineProps<{
  /** the inspector's width (side dock) or height (bottom dock) on screen, px */
  basis: number
  /** the canvas + inspector area's width, px */
  areaW: number
}>()
/** the flyout's width beside the inspector, and the least the canvas keeps next to it */
const FLY_W = 280
const CANVAS_MIN = 120

const { t, locale } = useI18n()
const ins = useInspector()
const run = useRun()
const layout = useLayout()
const sel = useSelection()
const review = useReview()
const conn = useConnection()

const step = computed(() => run.steps[run.index] ?? null)
const inc = computed(() => incidentAt(run.doc?.run?.incidents, step.value?.seq))
/** the step the incident is on: the key frames are read around it, wherever the stop marker's repeat of its seq stands */
const at = computed(() => (inc.value ? incidentIndex(run.steps, inc.value.seq) : -1))
const beside = computed(() => isSide(layout.dock) && props.areaW - props.basis - FLY_W >= CANVAS_MIN)
const fit = computed(() => (beside.value ? 'beside' : 'cover'))

// ---- shutting it: it belongs to this step's incident, so any other step, selection or a closed
// inspector (or a review taking the inspector over) shuts it; the timeline's own presses and keys
// do too, also where they move nothing (the first step, a click in place)
function close(back = false): void {
  if (!ins.flyOpen) return
  ins.flyOpen = false
  if (back) document.querySelector<HTMLElement>('[data-region="inspector"] .inc-tg')?.focus({ preventScroll: true })
}
const selKey = computed(() => sel.items.map(refKey).join('|'))
// (a list of sources, so only a value that changed counts: a run read again, the same, shuts nothing)
watch([() => run.index, () => run.doc?.run?.id, () => inc.value?.id, selKey, () => layout.inspectorOpen, () => review.active], () => close())
const inTimeline = (e: Event) => !!(e.target as Element | null)?.closest?.('[data-region="timeline"]')
useEventListener(document, 'pointerdown', (e) => {
  if (ins.flyOpen && inTimeline(e)) close()
})
const STEP_KEYS = ['ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End']
useEventListener(document, 'keydown', (e) => {
  if (ins.flyOpen && STEP_KEYS.includes(e.key) && inTimeline(e)) close()
})
const offEsc = register('flyout', () => ins.flyOpen, () => close(true))

// ---- the key frames: picking one shows its frame in the inspector's viewer (the timeline stays);
// opening picks the incident's own; shutting gives the step's own frame back
const keys = computed(() => keyFrames(run.steps, at.value))
const words = computed(() => (inc.value ? incidentWords({ kind: inc.value.kind, reason: inc.value.reason }, t, locale.value) : ''))
interface KeyRow {
  k: KeyFrame
  line: string
  /** the run knew the screen (✓), or did not (⚠) */
  ok: boolean
  ref: string | null
}
const keyRows = computed<KeyRow[]>(() => {
  const k = keys.value
  if (!k) return []
  const ranges = run.doc?.run?.frame_ranges ?? []
  const refOf = (f: KeyFrame) => frameRefFor(run.steps, ranges, f.idx)
  const out: KeyRow[] = []
  if (k.before) out.push({ k: k.before, line: `#${k.before.seq} · ${k.before.state ?? t('insp.unknown')}`, ok: true, ref: refOf(k.before) })
  out.push({ k: k.incident, line: `#${k.incident.seq} · ${words.value}`, ok: false, ref: refOf(k.incident) })
  if (k.after) out.push({ k: k.after, line: `#${k.after.seq} · ${k.after.state ?? t('insp.fly.still')}`, ok: !!k.after.state, ref: refOf(k.after) })
  return out
})
const picked = computed(() => ins.peek?.role ?? null)
function pick(f: KeyFrame): void {
  ins.peek = { idx: f.idx, role: f.role }
}
watch(
  [() => ins.flyOpen, () => keys.value?.incident.idx],
  ([open, idx]) => {
    ins.peek = open && idx !== undefined ? { idx, role: 'incident' } : null
  },
  { immediate: true },
)
// ↑ ↓ move between the rows
const listEl = ref<HTMLElement | null>(null)
function onListKey(e: KeyboardEvent): void {
  if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
  const rows = [...(listEl.value?.querySelectorAll<HTMLElement>('button.kf') ?? [])]
  const from = rows.indexOf(document.activeElement as HTMLElement)
  if (from < 0) return
  e.preventDefault()
  rows[Math.max(0, Math.min(rows.length - 1, from + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus()
}

// ---- covering the inspector: it starts where the frame viewer ends
const root = ref<HTMLElement | null>(null)
const viewer = ref<HTMLElement | null>(null)
const coverTop = ref(0)
function measure(): void {
  const host = root.value?.parentElement
  viewer.value = host?.querySelector<HTMLElement>('[data-region="inspector"] .fvw') ?? null
  if (!host || !viewer.value) return
  coverTop.value = Math.max(0, Math.round(viewer.value.getBoundingClientRect().bottom - host.getBoundingClientRect().top + 2))
}
useResizeObserver(viewer, measure)
useResizeObserver(() => root.value?.parentElement, measure)
watch([() => ins.flyOpen, fit, () => layout.dock, () => props.basis], () => void nextTick(measure), { flush: 'post' })

// ---- what is read from the daemon: the incident's own fields, once it is opened (and again after
// a reconnect, if it could not be read)
const x = ref<Incident | null>(null)
const error = ref<string | null>(null)
let ask = 0
async function load(): Promise<void> {
  const id = inc.value?.id
  if (!ins.flyOpen || !id || x.value?.id === id) return
  const n = ++ask
  error.value = null
  try {
    const got = await api.incident(id)
    if (n === ask) x.value = got
  } catch (e) {
    if (n === ask) error.value = e instanceof Error ? e.message : String(e)
  }
}
watch([() => ins.flyOpen, () => inc.value?.id], load, { immediate: true })
const offSnapshot = conn.on('snapshot', () => {
  if (error.value) void load()
})

// the thumbnails and the fields are asked for only once it is opened, and kept while it slides away
const warm = ref(ins.flyOpen)
let warmTimer: ReturnType<typeof setTimeout> | undefined
watch(
  () => ins.flyOpen,
  (on) => {
    clearTimeout(warmTimer)
    if (on) warm.value = true
    else warmTimer = setTimeout(() => (warm.value = false), motionMs() + 20)
  },
)

onBeforeUnmount(() => {
  offEsc()
  offSnapshot?.()
  clearTimeout(warmTimer)
  ins.peek = null
})

const mine = computed(() => (x.value && x.value.id === inc.value?.id ? x.value : null))
const since = computed(() => {
  const s = step.value
  const first = run.steps[0]
  return s && first ? t('insp.fly.since', { t: formatDuration(s.t_ms - first.t_ms) }) : ''
})
/** every field in the panel's words; the daemon's English sentence is the kind's tip, where it is not the words */
const fields = computed(() => {
  const i = mine.value
  if (!i) return []
  return [
    { k: t('insp.fly.kind'), v: words.value, tip: inc.value && inc.value.reason !== words.value ? inc.value.reason : '' },
    { k: t('insp.fly.expected'), v: i.expected ?? '—', tip: '' },
    { k: t('insp.fly.status'), v: inc.value?.recovered ? t('insp.recovered') : t('insp.stuck'), tip: '' },
    { k: t('insp.fly.time'), v: since.value, tip: '' },
    { k: t('insp.fly.version'), v: i.version === null ? '—' : `v${i.version}`, tip: '' },
  ]
})
const trace = computed(() => (mine.value ? decisionsBefore(run.steps, at.value, mine.value.trace) : []))
</script>

<template>
  <aside
    id="incident-flyout"
    ref="root"
    data-region="incident"
    class="fly"
    :class="{ on: ins.flyOpen, past: run.past }"
    :data-dock="layout.dock"
    :data-fit="fit"
    :style="{ '--fly-basis': `${basis}px`, '--fly-w': `${FLY_W}px`, '--fly-top': `${fit === 'cover' ? coverTop : 0}px` }"
    :aria-label="t('insp.viewIncident')"
    :inert="!ins.flyOpen || undefined"
  >
    <header class="fly-h">
      <svg class="fly-ic" viewBox="0 0 24 24" aria-hidden="true">
        <path d="m21.7 18-8-14a2 2 0 0 0-3.4 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3" /><path d="M12 9v4M12 17h.01" />
      </svg>
      <span class="fly-t">{{ t('insp.fly.title', { n: inc?.seq ?? '' }) }}</span>
      <span class="fly-s">· {{ words }}</span>
      <span class="fly-sp" />
      <button v-tooltip.bottom="t('insp.fly.close')" type="button" class="fly-x" :aria-label="t('insp.fly.close')" @click="close(true)">
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
      </button>
    </header>
    <div class="ib">
      <InspectorScroll>
        <div class="sec">{{ t('insp.fly.keys') }}</div>
        <div v-if="keyRows.length" ref="listEl" role="group" :aria-label="t('insp.fly.keysAria', { n: keyRows.length })" @keydown="onListKey">
          <button
            v-for="r in keyRows"
            :key="r.k.role"
            type="button"
            class="row kf"
            :class="{ on: picked === r.k.role }"
            :aria-pressed="picked === r.k.role"
            :aria-label="`${t(`insp.fly.${r.k.role}`)}: ${r.line}`"
            @click="pick(r.k)"
          >
            <span class="kf-img" :style="{ aspectRatio: `${run.doc?.scenario.viewport?.[0] ?? 16} / ${run.doc?.scenario.viewport?.[1] ?? 9}` }">
              <img v-if="warm && r.ref" :src="frameUrl(r.ref, 160)" alt="" loading="lazy" />
            </span>
            <span class="row-nm">{{ r.line }}</span>
            <svg v-if="r.ok" class="kf-ok" viewBox="0 0 16 16" aria-hidden="true"><path d="m3.5 8.5 3 3 6-7" /></svg>
            <svg v-else class="kf-bad" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.5l6 11H2z M8 6.5v3.2 M8 11.6v.1" /></svg>
          </button>
        </div>
        <p v-if="keys && !keys.after" class="note">{{ t('insp.fly.noAfter') }}</p>
        <p v-if="error" class="note">{{ conn.offline ? t('insp.offline') : t('insp.loadErr', { e: error }) }}</p>
        <p v-else-if="ins.flyOpen && !mine" class="note"><LoadingSpin :word="t('status.loading')" /></p>
        <div v-if="fields.length" class="kv">
          <template v-for="f in fields" :key="f.k">
            <span>{{ f.k }}</span>
            <span v-tooltip.left="f.tip ? { value: f.tip, showDelay: 300 } : null">{{ f.v }}</span>
          </template>
        </div>
        <div v-if="trace.length" class="sec">{{ t('insp.fly.trace') }} <span class="n">{{ trace.length }}</span></div>
        <div v-for="r in trace" :key="r.seq" class="row static">
          <span class="dot" :class="r.fired ? 'v-fired' : 'c-unknown'" aria-hidden="true" />
          <span class="row-nm">#{{ r.seq }} · {{ r.state ?? t('insp.unknown') }}</span>
          <span class="row-v">{{ r.fired ?? t('insp.fly.none') }}</span>
        </div>
      </InspectorScroll>
    </div>
  </aside>
</template>

<style scoped>
.fly {
  position: absolute;
  z-index: 5;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  background: var(--side);
  visibility: hidden;
  /* away: slide first, then hide; out: show at once, then slide */
  transition:
    transform var(--motion) var(--ease),
    background-color var(--motion) var(--ease),
    visibility 0s linear var(--motion);
}
/* looking back at an earlier step tints the inspector a little blue, and what slides out of it with it */
.fly.past {
  background-color: color-mix(in srgb, var(--past) 5%, var(--side));
}
.fly.on {
  visibility: visible;
  transform: none !important;
  transition-delay: 0s;
}
/* beside the inspector: out from behind it, over the canvas (the inspector sits above it) */
.fly[data-fit='beside'][data-dock='right'] {
  top: 0;
  bottom: 0;
  right: var(--fly-basis);
  width: var(--fly-w);
  border-left: 1px solid var(--border);
  transform: translateX(100%);
}
.fly[data-fit='beside'][data-dock='left'] {
  top: 0;
  bottom: 0;
  left: var(--fly-basis);
  width: var(--fly-w);
  border-right: 1px solid var(--border);
  transform: translateX(-100%);
}
/* no room beside it: over the inspector, from its docked edge, below the frame viewer */
.fly[data-fit='cover'] {
  z-index: 8;
}
.fly[data-fit='cover'][data-dock='right'] {
  top: var(--fly-top);
  bottom: 0;
  right: 0;
  width: var(--fly-basis);
  border-left: 1px solid var(--border);
  transform: translateX(100%);
}
.fly[data-fit='cover'][data-dock='left'] {
  top: var(--fly-top);
  bottom: 0;
  left: 0;
  width: var(--fly-basis);
  border-right: 1px solid var(--border);
  transform: translateX(-100%);
}
.fly[data-dock='bottom'] {
  left: 0;
  right: 0;
  bottom: 0;
  top: var(--fly-top);
  border-top: 1px solid var(--border);
  transform: translateY(100%);
}
.fly-h {
  height: 36px;
  flex: none;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 4px 0 10px;
  border-bottom: 1px solid var(--border);
  font-size: 13px;
  min-width: 0;
}
.fly-ic {
  flex: none;
  width: 16px;
  height: 16px;
  fill: none;
  stroke: var(--danger);
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.fly-t {
  font-weight: 600;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.fly-s {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  color: var(--muted);
}
.fly-sp {
  flex: 1 1 0;
}
.fly-x {
  flex: none;
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border: 0;
  border-radius: 6px;
  background: none;
  color: var(--muted);
  cursor: pointer;
}
.fly-x:hover {
  background: color-mix(in srgb, var(--fg) 8%, transparent);
}
.fly-x:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
.fly-x svg {
  width: 16px;
  height: 16px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
  stroke-linecap: round;
}
/* the key frames: the inspector's rows with a small thumbnail first; the one in the viewer is marked as a picked condition is */
.ib .kf {
  gap: 8px;
  min-height: 40px;
}
.ib .kf.on {
  background: color-mix(in srgb, var(--accent) 12%, transparent);
}
.ib .kf:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--accent) 60%, transparent);
  outline-offset: -2px;
}
.ib .kf-img {
  flex: none;
  display: block;
  height: 32px;
  box-sizing: border-box;
  border: 1.5px solid transparent;
  border-radius: 4px;
  overflow: hidden;
  background: var(--track);
  outline: 1px solid var(--border);
  outline-offset: -1px;
}
.ib .kf.on .kf-img {
  border-color: var(--accent);
}
.ib .kf-img img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.ib .kf svg {
  flex: none;
  width: 15px;
  height: 15px;
  fill: none;
  stroke-width: 1.75;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.ib .kf-ok {
  stroke: var(--ok);
}
.ib .kf-bad {
  stroke: var(--danger);
}
.ib .kv {
  margin-top: 10px;
}
</style>
