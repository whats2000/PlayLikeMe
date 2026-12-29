<script setup lang="ts">
// An incident's report, as an album: one big picture (the incident's own when it opens) with its
// caption, under it a strip of the incident's whole story - the start (the last screen the run
// recognised), every unrecognised step grouped by what the run tried in a row, the end (the incident
// and the step after it) - then the plain fields. Picking a picture changes the big one only: the
// timeline and the inspector stay. It belongs to the step shown: 報告 opens it; ✕, Esc, 報告 again,
// any move of the timeline, another selection or a closed inspector shut it.
// Where it goes: pulled out next to the inspector - beside it, or above one docked at the bottom -
// over the canvas, its outer edge a sash for its own size, while the canvas keeps room; else over the
// inspector, at the inspector's size, from its docked edge. It is a pane of its own for
// feedback marks (data-region). The element stays mounted; it slides in and out (at once with
// reduced motion).
import { useEventListener, useElementSize } from '@vueuse/core'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { vTooltip } from '../directives/tooltip'
import { api, frameUrl } from '../api/client'
import type { Incident } from '../api/contract'
import { idleOf, lostOf, opsOf, type Op } from '../domain/ops'
import { useOpPlay } from '../composables/useOpPlay'
import { useStepRules } from '../composables/useInspect'
import { motionMs } from '../canvas/motion'
import { register } from '../domain/escStack'
import { frameRefFor } from '../domain/frameRanges'
import { addSurface, scroller, type MarkTarget, type Rect } from '../domain/markTarget'
import { albumGroups, firedIn, incidentAt, incidentIndex, keyFrames, storyFrames, type KeyFrame } from '../domain/keyFrames'
import { incidentWords } from '../domain/statusWords'
import { formatDuration } from '../domain/timelineBands'
import { useConnection } from '../stores/connection'
import { useInspector } from '../stores/inspector'
import { clampTo, DEFAULT_SIZES, reportBounds, reportFit, reportKey, useLayout } from '../stores/layout'
import { useReview } from '../stores/review'
import { useRun } from '../stores/run'
import { refKey, useSelection } from '../stores/selection'
import Button from 'primevue/button'
import DockButtons from './DockButtons.vue'
import DockDrag from './DockDrag.vue'
import InspectorScroll from './InspectorScroll.vue'
import LoadingSpin from './LoadingSpin.vue'
import OpMarks from './OpMarks.vue'
import OpOverlay from './OpOverlay.vue'
import Sash from './Sash.vue'
import './inspector.css'

const props = defineProps<{
  /** the inspector's width (side dock) or height (bottom dock) on screen, px */
  basis: number
  /** the canvas + inspector area's width, px */
  areaW: number
  /** that area's height, px */
  areaH: number
  /** that area: the header can be dropped on its sides */
  area?: HTMLElement | null
}>()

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

// ---- where it goes, and its own size next to the inspector: a width at a side, a height at the bottom
/** the inspector's size while it is open: closing takes the report along, in the place and at the size it has */
const inspSize = ref(props.basis)
watch(
  () => props.basis,
  (v) => {
    if (v > 0) inspSize.value = v
  },
  { flush: 'sync' },
)
const sizeKey = computed(() => reportKey(layout.dock))
const fit = computed(() => reportFit(layout.dock, props.areaW, props.areaH, inspSize.value, layout.sizes[sizeKey.value]))
const bounds = computed(() => reportBounds(layout.dock, props.areaW, props.areaH, inspSize.value))
const size = computed({
  get: () => clampTo(bounds.value, layout.sizes[sizeKey.value]),
  set: (v: number) => {
    layout.sizes[sizeKey.value] = v
  },
})
// (the canvas keeps what is selected clear of it)
watch(
  () => (ins.flyOpen && fit.value === 'beside' ? size.value : 0),
  (v) => (ins.flySpan = v),
  { immediate: true },
)
/** a drag or the sash's glide: no slide transition meanwhile */
const resizing = ref(false)
/** the header's drag to another side, as the inspector's: the two move together */
const drag = ref<InstanceType<typeof DockDrag> | null>(null)
// ⤢ (or a double-click on the header): over the whole work area. It already is when the inspector it
// covers is maximised; restoring then restores both.
const maxed = computed(() => ins.flyMax || layout.maximised)
/** growing or going back: its edges move, not only its slide */
const sizing = ref(false)
let sizingTimer: ReturnType<typeof setTimeout> | undefined
function toggleMax(): void {
  sizing.value = true
  clearTimeout(sizingTimer)
  sizingTimer = setTimeout(() => (sizing.value = false), motionMs() + 50)
  if (maxed.value) ins.flyMax = layout.maximised = false
  else ins.flyMax = true
}
function onDblclick(e: MouseEvent): void {
  if (!(e.target as Element).closest('button')) toggleMax()
}
watch(() => layout.dock, () => (ins.flyMax = false))

// ---- shutting it: it belongs to this step's incident, so any other step, selection or a closed
// inspector (or a review taking the inspector over) shuts it; the timeline's own presses and keys
// do too, also where they move nothing (the first step, a click in place)
const root = ref<HTMLElement | null>(null)
async function close(back = false): Promise<void> {
  if (!ins.flyOpen) return
  ins.flyOpen = false
  if (!back) return
  await nextTick()
  document.querySelector<HTMLElement>('[data-region="inspector"] .inc-rep')?.focus({ preventScroll: true })
}
const selKey = computed(() => sel.items.map(refKey).join('|'))
/** the step itself, not its place in the part of the run held, which moves as another part is read; the
 * run's stop marker repeats the seq of the step before it */
const stepKey = computed(() => (step.value ? `${step.value.seq} ${step.value.status === 'stopped'}` : ''))
// (a list of sources, so only a value that changed counts: a run read again, the same, shuts nothing)
watch([stepKey, () => run.doc?.run?.id, () => inc.value?.id, selKey, () => layout.inspectorOpen, () => review.active], () => void close())
const inTimeline = (e: Event) => !!(e.target as Element | null)?.closest?.('[data-region="timeline"]')
useEventListener(document, 'pointerdown', (e) => {
  if (ins.flyOpen && inTimeline(e)) void close()
})
const STEP_KEYS = ['ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End']
useEventListener(document, 'keydown', (e) => {
  if (ins.flyOpen && STEP_KEYS.includes(e.key) && inTimeline(e)) void close()
})
const offEsc = register('flyout', () => ins.flyOpen, () => (ins.flyMax ? toggleMax() : void close(true)))
// opened from 報告 where the report covers it (over the inspector): the focus goes
// into the report rather than staying on a button out of sight
watch(
  () => ins.flyOpen,
  async (on) => {
    if (!on || fit.value === 'beside') return
    if (!document.activeElement?.closest('[data-region="inspector"]')) return
    await nextTick()
    root.value?.querySelector<HTMLElement>('.fly-x')?.focus({ preventScroll: true })
  },
  { flush: 'post' },
)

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
const mine = computed(() => (x.value && x.value.id === inc.value?.id ? x.value : null))

// the pictures are asked for only once it is opened, and kept while it slides away
const warm = ref(ins.flyOpen)
let warmTimer: ReturnType<typeof setTimeout> | undefined
watch(
  () => ins.flyOpen,
  (on) => {
    clearTimeout(warmTimer)
    if (on) {
      warm.value = true
      ins.flyMax = false
    } else
      warmTimer = setTimeout(() => {
        warm.value = false
        ins.flyMax = false
      }, motionMs() + 20)
  },
)

onBeforeUnmount(() => {
  offEsc()
  offSnapshot?.()
  clearTimeout(warmTimer)
  clearTimeout(sizingTimer)
})

// ---- the album
const said = computed(() => firedIn(mine.value?.trace ?? []))
// the daemon's story tells it whole, whatever part of the run is held; the run's steps until it comes
const keys = computed(
  () => (inc.value && mine.value?.story ? storyFrames(mine.value.story, run.steps, inc.value.seq) : null) ?? keyFrames(run.steps, at.value, said.value),
)
const words = computed(() => (inc.value ? incidentWords({ kind: inc.value.kind, reason: inc.value.reason }, t, locale.value) : ''))
type Tone = 'ok' | 'bad' | 'lost'
interface Pic {
  k: KeyFrame
  ref: string | null
  tone: Tone
  cap: string
}
interface Group {
  id: string
  head: string
  pics: Pic[]
}
const groups = computed<Group[]>(() => {
  const k = keys.value
  if (!k) return []
  const ranges = run.doc?.run?.frame_ranges ?? []
  const refOf = (f: KeyFrame) => (f.ref !== undefined ? f.ref : frameRefFor(run.steps, ranges, f.idx))
  const noAction = t('insp.fly.noAction')
  return albumGroups(k).map((g) => {
    if (g.part === 'start') {
      const f = g.frames[0]
      return { id: g.id, head: t('insp.fly.start'), pics: [{ k: f, ref: refOf(f), tone: 'ok', cap: `#${f.seq} · ${f.state} · ${t('insp.fly.lastKnown')}` }] }
    }
    if (g.part === 'lost') {
      const act = g.act ?? noAction
      const n = g.frames.length
      const pics = g.frames.map<Pic>((f, i) => ({
        k: f,
        ref: refOf(f),
        tone: 'lost',
        cap: `#${f.seq} · ${t('insp.fly.lost')} · ${act}${g.act === null ? '' : ` ${i + 1}/${n}`}`,
      }))
      return { id: g.id, head: `${act} ×${n}`, pics }
    }
    const pics = g.frames.map<Pic>((f) =>
      f.role === 'incident'
        ? { k: f, ref: refOf(f), tone: 'bad', cap: `#${f.seq} · ${t('insp.fly.gaveUp')} · ${words.value}` }
        : { k: f, ref: refOf(f), tone: f.state ? 'ok' : 'lost', cap: `#${f.seq} · ${f.state ?? t('insp.fly.still')}` },
    )
    return { id: g.id, head: t('insp.fly.end'), pics }
  })
})
const pics = computed(() => groups.value.flatMap((g) => g.pics))
/** the step whose picture is big (its seq): the incident's own each time it opens */
const picked = ref<number | null>(null)
watch(
  [() => ins.flyOpen, () => keys.value?.incident.seq],
  ([open, seq]) => {
    if (open) picked.value = seq ?? null
  },
  { immediate: true },
)
const cur = computed(() => pics.value.find((p) => p.k.seq === picked.value) ?? pics.value.find((p) => p.k.role === 'incident') ?? null)
const stripEl = ref<HTMLElement | null>(null)
/** what the big picture's step did, drawn on it */
/** (a step of the story the run's steps do not hold has none: what it did is the story's click) */
const curStep = computed(() => (cur.value?.ref && cur.value.k.idx >= 0 ? run.steps[cur.value.k.idx] : null))
const { at: rulesOf, rules: read } = useStepRules(computed(() => (ins.flyOpen && curStep.value ? cur.value!.k.idx : -1)))
const curRules = computed(() => curStep.value?.rules ?? (cur.value && rulesOf.value === cur.value.k.idx ? read.value : null))
const ops = computed<Op[]>(() => {
  if (curStep.value) return opsOf(run.doc, curStep.value, curRules.value)
  const k = cur.value?.k
  return k?.click && k.fired
    ? [{ key: `${k.fired}:0`, event: k.fired, index: 0, n: 0, kind: 'click', at: k.click, to: null, notches: 0, press: '', how: 'done' }]
    : []
})
const idle = computed(() => idleOf(run.doc, curStep.value, curRules.value))
const lost = computed(() => lostOf(run.doc, curStep.value, curRules.value))
const opPlay = useOpPlay(() => (ins.flyOpen ? ops.value : []), () => cur.value?.ref ?? null)
const bigEl = ref<HTMLElement | null>(null)
const big = useElementSize(bigEl)
const frameSize = computed(() => run.viewport ?? [16, 9])
/** frame pixels in one screen pixel of the big picture */
const opK = computed(() => 1 / (Math.min(big.width.value / frameSize.value[0], big.height.value / frameSize.value[1]) || 1))
function show(p: Pic, focus = false): void {
  picked.value = p.k.seq
  void nextTick(() => {
    const b = thumbEl(p.k.seq)
    b?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
    if (focus) b?.focus({ preventScroll: true })
  })
}
// ← → move through the strip, Home / End to its ends (one stop in the Tab order: the picked one)
function onStripKey(e: KeyboardEvent): void {
  const all = pics.value
  const i = all.findIndex((p) => p.k.seq === cur.value?.k.seq)
  const j = e.key === 'ArrowLeft' ? i - 1 : e.key === 'ArrowRight' ? i + 1 : e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : null
  if (j === null) return
  e.preventDefault()
  e.stopPropagation()
  const p = all[Math.max(0, Math.min(all.length - 1, j))]
  if (p) show(p, true)
}

// ---- a mark on a picture of the strip is its step's whole frame (the frame itself, not the small
// picture), outlined on that picture while the report is out; also a box drawn round one picture
type FrameMark = Extract<MarkTarget, { kind: 'frame' }>
const plain = (r: DOMRect): Rect => ({ x: r.x, y: r.y, width: r.width, height: r.height })
const thumbEl = (seq: number) => stripEl.value?.querySelector<HTMLElement>(`[data-seq="${seq}"]`) ?? null
function wholeOf(p: Pic | undefined): FrameMark | null {
  if (!ins.flyOpen || !p?.ref) return null
  const [w, h] = run.viewport ?? [0, 0]
  return { kind: 'frame', frame: p.ref, box: [0, 0, w, h], whole: true, step: p.k.seq }
}
/** the picture `tg` is, and the part of the strip's scroll it is seen through */
function thumbAt(tg: MarkTarget): { r: Rect; clip: Rect | null } | null {
  if (!ins.flyOpen || tg.kind !== 'frame' || !tg.whole) return null
  const p = pics.value.find((x) => x.ref === tg.frame && x.k.seq === tg.step)
  const b = p ? thumbEl(p.k.seq) : null
  if (!b) return null
  const sc = scroller(b)
  return { r: plain(b.getBoundingClientRect()), clip: sc ? plain(sc.getBoundingClientRect()) : null }
}
const shared = (a: Rect, b: Rect) =>
  Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))
const offMark = addSurface('frame', {
  hit: (px, py) => {
    const b = document.elementFromPoint?.(px, py)?.closest<HTMLElement>('.rep-t')
    if (!b || !stripEl.value?.contains(b)) return null
    return wholeOf(pics.value.find((p) => p.k.seq === Number(b.dataset.seq)))
  },
  rect: (tg) => {
    const at = thumbAt(tg)
    if (!at?.clip) return at?.r ?? null
    const y0 = Math.max(at.r.y, at.clip.y)
    const y1 = Math.min(at.r.y + at.r.height, at.clip.y + at.clip.height)
    return y1 > y0 ? { ...at.r, y: y0, height: y1 - y0 } : null
  },
  full: thumbAt,
  // round one picture: most of it is in the box, next to nothing of another, and not much else
  boxed: (box) => {
    const on = pics.value.flatMap((p) => {
      const b = thumbEl(p.k.seq)
      if (!b) return []
      const r = plain(b.getBoundingClientRect())
      const size = r.width * r.height
      const part = size > 0 ? shared(r, box) / size : 0
      return part > 0.2 ? [{ p, part, size }] : []
    })
    const one = on.length === 1 ? on[0] : null
    return one && one.part >= 0.8 && box.width * box.height <= 2 * one.size ? wholeOf(one.p) : null
  },
})
onBeforeUnmount(offMark)
/** a portrait picture is given more height: at a landscape one's it is too narrow to read */
const tall = computed(() => (run.viewport?.[1] ?? 9) > (run.viewport?.[0] ?? 16))
const aspect = computed(() => `${run.viewport?.[0] ?? 16} / ${run.viewport?.[1] ?? 9}`)

// ---- the fields
const since = computed(() => {
  const s = step.value
  const first = run.doc?.run?.start_ms
  return s && first != null ? t('insp.fly.since', { t: formatDuration(s.t_ms - first) }) : ''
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
</script>

<template>
  <aside
    id="incident-flyout"
    ref="root"
    data-region="incident"
    class="fly"
    :class="{ on: ins.flyOpen, past: run.past, resizing, sizing, max: maxed, lifted: drag?.on }"
    :data-dock="layout.dock"
    :data-fit="fit"
    :style="{ '--fly-at': `${basis}px`, '--insp-size': `${inspSize}px`, '--fly-size': `${size}px` }"
    :aria-label="t('insp.viewIncident')"
    :inert="!ins.flyOpen || undefined"
  >
    <!-- only while it is out: shut, it is no separator on the page -->
    <Sash
      v-if="fit === 'beside' && ins.flyOpen && !maxed"
      v-model="size"
      class="fly-sash"
      :orientation="layout.dock === 'bottom' ? 'horizontal' : 'vertical'"
      :min="bounds.min"
      :max="bounds.max"
      :default-value="DEFAULT_SIZES[sizeKey]"
      :invert="layout.dock !== 'left'"
      :label="t('sash.report')"
      @drag="resizing = $event"
    />
    <header
      class="fly-h"
      @dragstart.prevent
      @pointerdown="drag?.down($event)"
      @pointermove="drag?.move($event)"
      @pointerup="drag?.end(false)"
      @pointercancel="drag?.end(true)"
      @lostpointercapture="drag?.end(true)"
      @dblclick="onDblclick"
    >
      <svg class="fly-ic" viewBox="0 0 24 24" aria-hidden="true">
        <path d="m21.7 18-8-14a2 2 0 0 0-3.4 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3" /><path d="M12 9v4M12 17h.01" />
      </svg>
      <span class="fly-t">{{ t('insp.fly.title', { n: inc?.seq ?? '' }) }}</span>
      <span class="fly-s">· {{ words }}</span>
      <span class="fly-sp" />
      <DockButtons k="fly" :max="maxed" @max="toggleMax">
        <Button v-tooltip.bottom="t('insp.fly.close')" class="fly-x" variant="text" severity="secondary" size="small" :aria-label="t('insp.fly.close')" @click="close(true)">
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
        </Button>
      </DockButtons>
    </header>
    <DockDrag ref="drag" :area="props.area ?? null" :heading="t('insp.fly.title', { n: inc?.seq ?? '' })" />
    <div class="ib rep" :style="{ '--frame-aspect': aspect }">
      <div class="rep-view">
        <div ref="bigEl" class="rep-big" :style="{ aspectRatio: aspect }" :aria-label="cur?.cap">
          <img v-if="warm && cur?.ref" :src="frameUrl(cur.ref, maxed ? undefined : 720)" alt="" />
          <span v-else-if="cur && !cur.ref" class="rep-none">{{ t('insp.fly.noFrame') }}</span>
          <template v-if="warm && cur?.ref">
            <svg class="rep-ops" :viewBox="`0 0 ${frameSize[0]} ${frameSize[1]}`"><OpMarks :ops="ops" :play="opPlay" :k="opK" :width="frameSize[0]" /></svg>
            <OpOverlay :ops="ops" :play="opPlay" :idle="idle" :lost="lost" />
          </template>
        </div>
        <div class="rep-cap" :class="cur?.tone">{{ cur?.cap }}</div>
      </div>
      <div class="rep-side">
        <!-- one scroll for the strip and the fields: neither squeezes the other -->
        <InspectorScroll>
          <div ref="stripEl" class="rep-strip" :class="{ tall }" role="listbox" :aria-label="t('insp.fly.strip')" aria-orientation="horizontal" @keydown="onStripKey">
            <div v-for="g in groups" :key="g.id" class="rep-g" role="group" :aria-label="g.head">
              <div class="rep-gh" aria-hidden="true">{{ g.head }}</div>
              <div class="rep-row">
                <button
                  v-for="p in g.pics"
                  :key="p.k.seq"
                  v-tooltip.top="{ value: p.cap, showDelay: 300 }"
                  type="button"
                  role="option"
                  class="rep-t"
                  :class="[p.tone, { on: cur?.k.seq === p.k.seq }]"
                  :style="{ aspectRatio: aspect }"
                  :data-seq="p.k.seq"
                  :aria-label="p.cap"
                  :aria-selected="cur?.k.seq === p.k.seq"
                  :tabindex="cur?.k.seq === p.k.seq ? 0 : -1"
                  @click="show(p)"
                >
                  <img v-if="warm && p.ref" :src="frameUrl(p.ref, 256)" alt="" loading="lazy" />
                  <span class="rep-n" aria-hidden="true">{{ p.k.seq }}</span>
                </button>
              </div>
            </div>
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
        </InspectorScroll>
      </div>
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
  /* the album's layout follows the report's own size, not the window's */
  container: rep / size;
  /* away: slide first (with the inspector, when it closes too), then hide; out: show at once, then slide,
     and stay against the inspector as its sash is dragged */
  transition:
    transform var(--motion) var(--ease),
    left var(--motion) var(--ease),
    right var(--motion) var(--ease),
    bottom var(--motion) var(--ease),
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
  transition:
    transform var(--motion) var(--ease),
    background-color var(--motion) var(--ease);
}
.fly.resizing {
  transition: none;
}
/* beside the inspector: out from behind it, over the canvas (the inspector sits above it) */
.fly[data-fit='beside'][data-dock='right'] {
  top: 0;
  bottom: 0;
  right: var(--fly-at);
  width: var(--fly-size);
  border-left: 1px solid var(--border);
  transform: translateX(100%);
}
.fly[data-fit='beside'][data-dock='left'] {
  top: 0;
  bottom: 0;
  left: var(--fly-at);
  width: var(--fly-size);
  border-right: 1px solid var(--border);
  transform: translateX(-100%);
}
.fly[data-fit='beside'][data-dock='bottom'] {
  left: 0;
  right: 0;
  bottom: var(--fly-at);
  height: var(--fly-size);
  border-top: 1px solid var(--border);
  transform: translateY(100%);
}
/* its outer edge sizes it; the sash rides that edge, half outside it as the inspector's does */
.fly > .fly-sash {
  position: absolute;
  margin: 0;
  z-index: 2;
}
.fly[data-dock='right'] > .fly-sash {
  top: 0;
  bottom: 0;
  left: -3px;
}
.fly[data-dock='left'] > .fly-sash {
  top: 0;
  bottom: 0;
  right: -3px;
}
.fly[data-dock='bottom'] > .fly-sash {
  left: 0;
  right: 0;
  top: -3px;
}
/* no room next to it: over the whole inspector, from its docked edge */
.fly[data-fit='cover'] {
  z-index: 8;
}
.fly[data-fit='cover'][data-dock='right'] {
  top: 0;
  bottom: 0;
  right: 0;
  width: var(--insp-size);
  border-left: 1px solid var(--border);
  transform: translateX(100%);
}
.fly[data-fit='cover'][data-dock='left'] {
  top: 0;
  bottom: 0;
  left: 0;
  width: var(--insp-size);
  border-right: 1px solid var(--border);
  transform: translateX(-100%);
}
.fly[data-fit='cover'][data-dock='bottom'] {
  left: 0;
  right: 0;
  bottom: 0;
  height: var(--insp-size);
  border-top: 1px solid var(--border);
  transform: translateY(100%);
}
/* maximised: over the whole work area, the inspector with it, from the edge it is docked to */
.fly.max {
  z-index: 8;
}
.fly.max[data-dock='right'] {
  right: 0;
  width: 100%;
}
.fly.max[data-dock='left'] {
  left: 0;
  width: 100%;
}
.fly.max[data-dock='bottom'] {
  bottom: 0;
  height: 100%;
}
.fly.on.sizing {
  transition:
    left var(--motion) var(--ease),
    right var(--motion) var(--ease),
    bottom var(--motion) var(--ease),
    width var(--motion) var(--ease),
    height var(--motion) var(--ease),
    background-color var(--motion) var(--ease);
}
.fly.lifted {
  opacity: 0.92;
}
.fly.lifted .fly-h {
  cursor: grabbing;
}
.fly-h {
  cursor: grab;
  touch-action: none;
  user-select: none;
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
/* the album: the big picture and its caption, then the strip and the fields in one scroll */
.rep {
  padding: 0;
}
.rep-view {
  flex: none;
  padding: 8px 10px 0;
}
.rep-big {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  max-height: 38cqh;
  max-width: 100%;
  margin: 0 auto;
  border-radius: 6px;
  overflow: hidden;
  background: var(--track);
  outline: 1px solid var(--border);
  outline-offset: -1px;
}
.rep-big img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
}
.rep-big:hover,
.rep-big:has(:focus-visible) {
  --tools: 1;
}
.rep-ops {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}
.rep-none {
  font-size: 12px;
  color: var(--muted);
}
.rep-cap {
  margin-top: 6px;
  font-size: 12px;
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.rep-cap.bad {
  color: var(--danger);
}
.rep-side {
  flex: 1;
  min-height: 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
  padding: 0 10px;
}
/* the whole story at once: the strip wraps, start to end, instead of scrolling sideways */
.rep-strip {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 12px;
  padding: 8px 0 6px;
}
.rep-g {
  min-width: 0;
}
.rep-gh {
  margin-bottom: 4px;
  font-size: 11px;
  font-weight: 600;
  color: var(--muted);
  white-space: nowrap;
}
.rep-row {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.rep-t {
  position: relative;
  flex: none;
  height: 68px;
  min-width: 24px;
  padding: 0;
  border: 0;
  border-radius: 4px;
  overflow: hidden;
  background: var(--track);
  cursor: pointer;
  /* the state edge: green recognised, red the incident, none while unrecognised */
  box-shadow: inset 0 -3px 0 var(--bar, transparent);
  outline: 1px solid var(--border);
  outline-offset: -1px;
  transition: outline-color var(--motion) var(--ease);
}
.tall .rep-t {
  height: 112px;
}
.rep-t.ok {
  --bar: var(--ok);
}
.rep-t.bad {
  --bar: var(--danger);
}
.rep-t img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.rep-t:hover {
  outline-color: var(--border-strong, var(--muted));
}
.rep-t.on {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
.rep-t:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--accent) 60%, transparent);
  outline-offset: 1px;
}
.rep-n {
  position: absolute;
  left: 2px;
  bottom: 4px;
  padding: 0 3px;
  border-radius: 3px;
  font-size: 9.5px;
  line-height: 13px;
  font-variant-numeric: tabular-nums;
  color: #fff;
  background: rgb(0 0 0 / 0.55);
}
.rep .kv {
  margin-top: 4px;
}
/* a short report keeps the whole story in view with smaller pictures */
@container rep (max-height: 700px) {
  .rep-t {
    height: 52px;
  }
  .tall .rep-t {
    height: 84px;
  }
}
/* Docked at the bottom (or maximised), it is laid out as the inspector is there
   (inspector.css), from the same width: the picture on the left at the full height, as wide as it is
   at that height (160 px at least), and beside it, 280 px at least, the caption over the scrolled
   strip and fields. 560 is the inspector's 540 with its side padding, 44 the header and the top padding. */
@container rep (min-width: 560px) {
  .fly:is([data-dock='bottom'], .max) .rep {
    display: grid;
    grid-template-columns: clamp(160px, calc((100cqh - 44px) * var(--frame-aspect)), calc(100cqw - 308px)) minmax(280px, 1fr);
    grid-template-rows: auto minmax(0, 1fr);
    gap: 0 8px;
    padding: 8px 10px 0;
  }
  .fly:is([data-dock='bottom'], .max) .rep-view {
    display: contents;
  }
  .fly:is([data-dock='bottom'], .max) .rep-big {
    grid-area: 1 / 1 / span 2;
    /* the column shapes it, not the picture's own ratio (set inline) */
    aspect-ratio: auto !important;
    width: 100%;
    height: 100%;
    min-height: 0;
    max-height: none;
  }
  .fly:is([data-dock='bottom'], .max) .rep-cap {
    grid-area: 1 / 2;
    margin-top: 0;
  }
  .fly:is([data-dock='bottom'], .max) .rep-side {
    grid-area: 2 / 2;
    padding: 0;
  }
}
</style>
