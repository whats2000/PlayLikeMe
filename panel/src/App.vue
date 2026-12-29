<script setup lang="ts">
import { useEventListener, useResizeObserver } from '@vueuse/core'
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import GraphCanvas from './canvas/GraphCanvas.vue'
import CodeReader from './components/CodeReader.vue'
import EventLog from './components/EventLog.vue'
import HealthDot from './components/HealthDot.vue'
import HealthStrip from './components/HealthStrip.vue'
import IncidentFlyout from './components/IncidentFlyout.vue'
import InspectorPane from './components/InspectorPane.vue'
import { selName } from './domain/inspect'
import LoadingSpin from './components/LoadingSpin.vue'
import LogButton from './components/LogButton.vue'
import MarkLayer from './components/MarkLayer.vue'
import ReviewBar from './components/ReviewBar.vue'
import Sash from './components/Sash.vue'
import TitleBar from './components/TitleBar.vue'
import Timeline from './components/Timeline.vue'
import TrustBar from './components/TrustBar.vue'
import ToastStack from './components/ToastStack.vue'
import { useStepSelection } from './composables/useStepSelection'
import { isSide } from './domain/dock'
import { handleEscape, register } from './domain/escStack'
import { runLabel } from './domain/runStart'
import { takenHere } from './domain/takenHere'
import { useCode } from './stores/code'
import { useConnection } from './stores/connection'
import { useInspector } from './stores/inspector'
import { useLog } from './stores/log'
import { useReview } from './stores/review'
import { clampTo, DEFAULT_SIZES, inspectorBounds, reportFit, reportKey, useLayout, withLog, withoutLog } from './stores/layout'
import { useReload } from './stores/reload'
import { useRun } from './stores/run'
import { useSelection } from './stores/selection'
import { useVersions } from './stores/versions'

const { t } = useI18n()
const conn = useConnection()
const layout = useLayout()
const run = useRun()
/** the run (or scenario) being switched to, as the picker names it */
const switchingTo = computed(() => {
  const s = run.switching
  return s ? (s.run ? runLabel(s.scenario, s.run) : s.scenario) : ''
})
const reload = useReload()
const sel = useSelection()
const log = useLog()
const review = useReview()
const code = useCode()
// the version chip's numbers follow the socket from the start
useVersions()
// scrubbing moves the selection to the step's state: the inspector follows with no click
useStepSelection()
/** the inspector names the primary selection; the others ride along as their own +N */
const selTitle = computed(() => {
  const p = sel.primary
  // reviewing: the inspector names the draft (its view sets the heading)
  if (!p || review.active) return undefined
  // a scrub inside a state: the step is shown (its view sets the heading), the selection keeps its ring
  if (sel.showStep) return undefined
  // a node is named by its view (what the node is; its event is on the canvas around it)
  if (p.kind === 'node') return undefined
  return selName(p, t)
})
const selMore = computed(() => (review.active || sel.showStep ? 0 : Math.max(0, sel.items.length - 1)))
// -- the event log, above the timeline -----------------------------------------------------------

/** the log never takes more than leaves the canvas and the inspector 280 px together */
const LOG_MIN = 80
const LOG_ROOM = 280
const logEl = ref<{ $el: HTMLElement } | null>(null)
/** the log's height on screen (mid-animation too): with the work area's, the room the two share */
const logNow = ref(0)
const logMax = computed(() => Math.max(LOG_MIN, area.h + (log.open ? logNow.value : 0) - LOG_ROOM))
const logH = computed({
  get: () => Math.round(Math.max(LOG_MIN, Math.min(layout.sizes.log, logMax.value))),
  set: (v: number) => {
    layout.sizes.log = v
  },
})
/** closing hands focus back to the button that opened it */
async function closeLog(): Promise<void> {
  const inside = !!document.activeElement?.closest?.('[data-region="log"]')
  log.open = false
  await nextTick()
  if (inside) document.querySelector<HTMLElement>('[data-log-button]')?.focus({ preventScroll: true })
}

let offStep: (() => void) | undefined
let offRun: (() => void) | undefined
let offWritten: (() => void) | undefined
let offHeld: (() => void) | undefined
let offUi: (() => void) | undefined

const work = ref<HTMLElement | null>(null)
const insp = ref<HTMLElement | null>(null)
const canvas = ref<HTMLElement | null>(null)
const area = reactive({ w: 0, h: 0 })
/** no size transitions until the first layout is in place, while a sash is
 * dragged, or while the inspector changes sides */
const ready = ref(false)
const resizing = ref(false)
const moving = ref(false)
/** restoring from maximised: the canvas grows back from nothing, so its minimum waits */
const unmaxing = ref(false)
const maxed = computed(() => layout.maximised && layout.inspectorOpen)

const side = computed(() => isSide(layout.dock))
const sizeKey = computed(() => (side.value ? 'inspectorSide' : 'inspectorBottom'))
const bounds = computed(() => inspectorBounds(layout.dock, area.w, area.h))
/** the event log's height taken from a bottom inspector's room (beside it, the log takes from
 * both sides' height alike already) */
const logTaken = computed(() => (log.open && !side.value ? logNow.value : 0))
const size = computed({
  get: () => clampTo(bounds.value, withLog(layout.sizes[sizeKey.value], area.h, logTaken.value)),
  set: (v: number) => {
    layout.sizes[sizeKey.value] = withoutLog(v, area.h, logTaken.value)
  },
})
// Maximised, the inspector's basis is the whole area, so open, close, maximise
// and restore are all one flex-basis transition toward or away from the canvas.
const basis = computed(() => (!layout.inspectorOpen ? 0 : maxed.value ? (side.value ? area.w : area.h) : size.value))
const inspStyle = computed(() => ({ flexBasis: `${basis.value}px`, '--isz': `${size.value}px` }))
// The incident report: wherever it covers the inspector, the inspector's sash stays above it to grab
// (the report has the inspector's size there).
const ins = useInspector()
const reportOver = computed(() => ins.flyOpen && layout.inspectorOpen && reportFit(layout.dock, area.w, area.h, basis.value, layout.sizes[reportKey(layout.dock)]) === 'cover')

const measure = () => {
  const r = work.value?.getBoundingClientRect()
  if (r) Object.assign(area, { w: r.width, h: r.height })
  logNow.value = logEl.value?.$el?.getBoundingClientRect?.().height ?? 0
}
const onResize = () => {
  layout.width = window.innerWidth
}
function motionMs(): number {
  const v = getComputedStyle(document.documentElement).getPropertyValue('--motion').trim()
  return parseFloat(v) * (v.endsWith('ms') ? 1 : 1000) || 0
}

// Changing sides: the inspector morphs from its old rect to the new one.
let before: DOMRect | null = null
watch(
  () => layout.dock,
  async () => {
    if (!ready.value || !layout.inspectorOpen || !insp.value) return
    before = insp.value.getBoundingClientRect()
    moving.value = true
    await nextTick()
    const el = insp.value
    const ms = motionMs()
    if (el && before && ms > 0) {
      // rect to rect: the size changes on the way (the canvas beside it grows or shrinks with it),
      // and the place slides from where it started
      const after = el.getBoundingClientRect()
      const cross = side.value ? 'height' : 'width'
      const from = { main: side.value ? before.width : before.height, cross: side.value ? before.height : before.width }
      const to = { main: side.value ? after.width : after.height, cross: side.value ? after.height : after.width }
      // where the inspector would sit at its old size in the new layout: the slide starts from there
      const kept = { basis: el.style.flexBasis, cross: el.style[cross] }
      el.style.flexBasis = `${from.main}px`
      el.style[cross] = `${from.cross}px`
      const start = el.getBoundingClientRect()
      el.style.flexBasis = kept.basis
      el.style[cross] = kept.cross
      el.animate(
        [
          { transform: `translate(${before.left - start.left}px, ${before.top - start.top}px)`, flexBasis: `${from.main}px`, [cross]: `${from.cross}px` },
          { transform: 'none', flexBasis: `${to.main}px`, [cross]: `${to.cross}px` },
        ],
        // backwards: a frame the browser draws before it dates the start keeps the old rect, not a flash of the new
        { duration: ms, fill: 'backwards', easing: getComputedStyle(document.documentElement).getPropertyValue('--ease').trim() || 'ease-out' },
      )
    }
    before = null
    requestAnimationFrame(() => {
      moving.value = false
    })
  },
  { flush: 'pre' },
)

let unmaxTimer: ReturnType<typeof setTimeout> | undefined
watch(maxed, (on) => {
  clearTimeout(unmaxTimer)
  unmaxing.value = !on
  if (!on) unmaxTimer = setTimeout(() => (unmaxing.value = false), motionMs() + 50)
})

// Closing with focus inside: focus goes back to the canvas.
watch(
  () => layout.inspectorOpen,
  async (open) => {
    if (open || !insp.value?.contains(document.activeElement)) return
    await nextTick()
    const c = canvas.value?.querySelector<HTMLElement>('canvas[tabindex]') ?? canvas.value
    c?.focus({ preventScroll: true })
  },
  { flush: 'pre' },
)

const offEsc = register(
  'inspector',
  () => layout.inspectorOpen,
  () => {
    if (layout.maximised) layout.maximised = false
    else layout.close()
  },
)
function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape' && !takenHere(e) && handleEscape()) e.preventDefault()
}

onMounted(() => {
  conn.start()
  offStep = conn.on('step', run.queueStep)
  offRun = conn.on('run', run.runItem)
  offHeld = conn.on('held', run.heldItem)
  offWritten = conn.on('written', run.writtenItem)
  offUi = conn.on('ui_changed', reload.uiChanged)
  void Promise.resolve(run.start()).then(() => reload.restore())
  onResize()
  measure()
  // bound at mount, as before: the window's keys go to the handlers in the order they mounted
  useEventListener(window, 'resize', onResize)
  useEventListener(window, 'keydown', onKey)
  requestAnimationFrame(() => requestAnimationFrame(() => (ready.value = true)))
})
onBeforeUnmount(() => {
  conn.stop()
  offStep?.()
  offRun?.()
  offHeld?.()
  offWritten?.()
  offUi?.()
  clearTimeout(unmaxTimer)
  offEsc()
})
useResizeObserver(work, measure)

</script>

<template>
  <div class="shell" :class="{ past: run.past, switching: !!run.switching }">
    <TitleBar />
    <!-- what is on screen is still the run before: dimmed and not to be pressed, until this one is read -->
    <div v-if="run.switching" class="sw-pill"><LoadingSpin :word="t('runs.loading', { r: switchingTo })" :delay="0" :size="16" /></div>
    <MarkLayer />
    <TrustBar class="region" />
    <ReviewBar class="region" />
    <div
      ref="work"
      class="region work"
      :data-dock="layout.dock"
      :class="{ ready, resizing, moving, unmaxing, closed: !layout.inspectorOpen, max: maxed, 'report-over': reportOver }"
    >
      <div ref="canvas" class="cv" data-region="canvas" tabindex="-1" :aria-label="t('region.canvas')">
        <!-- under a scenario's code nothing of the graph takes a key or a press -->
        <GraphCanvas :inert="!!code.shown || undefined" />
        <CodeReader />
      </div>
      <Sash
        v-show="layout.inspectorOpen && !layout.maximised && !(ins.flyOpen && ins.flyMax)"
        v-model="size"
        :orientation="side ? 'vertical' : 'horizontal'"
        :min="bounds.min"
        :max="bounds.max"
        :default-value="DEFAULT_SIZES[sizeKey]"
        :invert="layout.dock !== 'left'"
        :label="t('sash.inspector')"
        @drag="resizing = $event"
      />
      <section
        ref="insp"
        class="insp"
        data-region="inspector"
        :aria-label="t('region.inspector')"
        :style="inspStyle"
        :inert="!layout.inspectorOpen || undefined"
      >
        <InspectorPane :area="work" :title="selTitle" :more="selMore" />
      </section>
      <!-- an incident's report, out from behind the inspector (over it where the canvas has no room) -->
      <IncidentFlyout :basis="basis" :area-w="area.w" :area-h="area.h" :area="work" />
    </div>
    <Sash
      v-if="log.open"
      v-model="logH"
      orientation="horizontal"
      :min="LOG_MIN"
      :max="logMax"
      :default-value="DEFAULT_SIZES.log"
      invert
      :label="t('sash.log')"
    />
    <Transition name="log-grow">
      <EventLog
        v-if="log.open"
        ref="logEl"
        class="region"
        data-region="log"
        :style="{ '--logh': `${logH}px` }"
        @close="closeLog"
      />
    </Transition>
    <!-- the toasts sit just above the timeline, over whatever is there -->
    <div class="toast-anchor"><ToastStack /></div>
    <Timeline class="region" data-region="timeline" :aria-label="t('region.timeline')" :match="log.match">
      <template #start><LogButton /></template>
      <template #end><HealthDot /></template>
    </Timeline>
    <HealthStrip data-region="health" :aria-label="t('region.health')" />
  </div>
</template>

<style scoped>
.shell {
  display: flex;
  flex-direction: column;
  height: 100%;
}

.toast-anchor {
  position: relative;
  z-index: 80;
  height: 0;
}

/* ---- canvas + sash + inspector ---- */
.work {
  flex: 1;
  min-height: 0;
  display: flex;
  position: relative;
  overflow: hidden;
}
.work[data-dock='right'] {
  flex-direction: row;
}
/* left: same DOM order (canvas, sash, inspector) so Tab still goes canvas -> sash -> inspector */
.work[data-dock='left'] {
  flex-direction: row-reverse;
}
.work[data-dock='bottom'] {
  flex-direction: column;
}

.cv {
  position: relative;
  flex: 1 1 0;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  outline: none;
}
.work[data-dock='right'] .cv,
.work[data-dock='left'] .cv {
  min-width: 200px;
}
.work[data-dock='bottom'] .cv {
  min-height: 110px;
}

/* the inspector is above the incident flyout that slides out from behind it, and its sash (half of it
   over the inspector's edge) above both, so it stays whole to grab */
.work > .sash {
  z-index: 7;
}
.work.report-over > .sash {
  z-index: 9;
}
.insp {
  position: relative;
  z-index: 6;
  flex: 0 1 auto;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}
/* The minimum moves with the basis: opening slides out of the docked edge from nothing instead
   of snapping to the minimum on the first frame, and closing slides all the way back. */
.work.ready .insp {
  transition:
    flex-basis var(--motion) var(--ease),
    min-width var(--motion) var(--ease),
    min-height var(--motion) var(--ease);
}
.work.resizing .insp,
.work.moving .insp {
  transition: none;
}
.work[data-dock='right']:not(.closed) .insp,
.work[data-dock='left']:not(.closed) .insp {
  min-width: 260px;
}
.work[data-dock='bottom']:not(.closed) .insp {
  min-height: 240px;
}

/* The content keeps the inspector's own size and rides its inner edge, so
   opening slides it out of the docked edge and closing slides it back (never
   a fade); the canvas takes or gives the space beside it. */
.insp > .ii {
  position: absolute;
}
.work[data-dock='right'] .insp > .ii {
  top: 0;
  bottom: 0;
  left: 0;
  width: max(100%, var(--isz));
  border-left: 1px solid var(--border);
}
.work[data-dock='left'] .insp > .ii {
  top: 0;
  bottom: 0;
  right: 0;
  width: max(100%, var(--isz));
  border-right: 1px solid var(--border);
}
.work[data-dock='bottom'] .insp > .ii {
  left: 0;
  right: 0;
  top: 0;
  height: max(100%, var(--isz));
  border-top: 1px solid var(--border);
}

/* maximised: the inspector grows over the canvas side (its basis is the whole
   area); header and buttons stay. The canvas gives up its minimum while
   maximised and while growing back, so it shrinks to nothing and returns smoothly. */
.work.max .cv,
.work.unmaxing .cv {
  min-width: 0;
  min-height: 0;
}

/* Looking back at an earlier step: the panel is tinted a little blue (the timeline tints itself). */
.cv {
  transition: background-color var(--motion) var(--ease);
}
.insp > .ii {
  transition: background-color var(--motion) var(--ease);
}
.shell.past .cv {
  background-color: color-mix(in srgb, var(--past) 6%, var(--bg));
}
.shell.past .insp > .ii {
  background-color: color-mix(in srgb, var(--past) 5%, var(--side));
}

/* The event log grows up out of the timeline and shrinks back into it. */
.log-grow-enter-active {
  animation: log-up var(--motion) var(--ease);
}
.log-grow-leave-active {
  animation: log-up var(--motion) var(--ease) reverse forwards;
}
@keyframes log-up {
  from {
    height: 0;
  }
  to {
    height: var(--logh);
  }
}

/* Offline: the whole panel greys out; the health dot and row stay in colour. */
.region {
  transition:
    filter var(--motion) var(--ease),
    opacity var(--motion) var(--ease);
}
</style>

<style>
.shell > .tl > :not(.hs) {
  transition:
    filter var(--motion) var(--ease),
    opacity var(--motion) var(--ease);
}
.shell.switching > .region:not(.tl),
.shell.switching > .tl > :not(.hs) {
  opacity: 0.45;
  pointer-events: none;
}
.sw-pill {
  position: fixed;
  z-index: 70;
  left: 50%;
  top: 40%;
  transform: translate(-50%, -50%);
  padding: 8px 14px;
  border: 1px solid var(--border-strong);
  border-radius: 8px;
  background: var(--card);
  color: var(--fg);
  font-size: 13px;
  pointer-events: none;
}
html.is-offline .shell > .region:not(.tl),
html.is-offline .shell > .tl > :not(.hs) {
  filter: grayscale(1);
  opacity: 0.6;
}
</style>
