<script setup lang="ts">
import Button from 'primevue/button'
import { vTooltip } from '../directives/tooltip'
import { useResizeObserver } from '@vueuse/core'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { DOCK_BREAKPOINT, isSide, type Dock } from '../domain/dock'
import { motionMs } from '../canvas/motion'
import { useInspectorReset } from '../composables/useInspect'
import type { HeadIcon } from '../stores/inspector'
import { useCanvas } from '../stores/canvas'
import { useInspector } from '../stores/inspector'
import { useLayout } from '../stores/layout'
import { useReview } from '../stores/review'
import { refKey, useSelection } from '../stores/selection'
import DockButtons from './DockButtons.vue'
import DockDrag from './DockDrag.vue'
import InspectorBody from './InspectorBody.vue'
import JudgeMenu from './JudgeMenu.vue'
import { MENU_ICONS } from './menuIcons'
import StatePicker from './StatePicker.vue'
import { useRun } from '../stores/run'
import { stepKind } from '../domain/timelineBands'

const props = withDefaults(
  defineProps<{
    /** what is selected; the header names it */
    title?: string
    /** how many others are selected besides it: "+N" beside the name */
    more?: number
    /** the canvas + inspector area the header can be dropped on */
    area?: HTMLElement | null
  }>(),
  { title: undefined, more: 0, area: null },
)

const { t } = useI18n()
const layout = useLayout()

// the body (and every frame in it) exists only while the inspector is open: a closed one loads
// nothing as the step moves. It goes once the close has played, so the panel slides out whole.
const bodyOn = ref(layout.inspectorOpen)
let bodyTimer: ReturnType<typeof setTimeout> | undefined
watch(
  () => layout.inspectorOpen,
  (on) => {
    clearTimeout(bodyTimer)
    if (on) bodyOn.value = true
    else bodyTimer = setTimeout(() => (bodyOn.value = false), motionMs() + 20)
  },
)
const canvas = useCanvas()
const sel = useSelection()
const review = useReview()
const ins = useInspector()
// a new step or a new selection opens the deciding rule again: watched here, not in the body,
// so it holds while the body is unmounted (closed)
useInspectorReset()

/** 進入: the selected state's wiring (level 2), from the state graph. A maximised inspector
 * gives the canvas back first (the canvas does that before it zooms in). */
// not while a draft is reviewed: the header is the change's, and the review moves the canvas itself
const enterable = computed(() => {
  if (review.active) return null
  const p = sel.primary
  return p?.kind === 'state' && canvas.level.kind === 'states' ? p.id : null
})
/** the whole run, on the state graph: the level in is a state to be picked */
const pickable = computed(() => !review.active && !sel.items.length && canvas.level.kind === 'states')
/** ←|, a level out: from inside a state to the state graph, there from what is selected to the run
 * itself, with the inspector as it is */
const inside = computed(() => canvas.level.kind === 'state')
const outable = computed(() => !review.active && (inside.value || sel.items.length > 0))
const backTip = computed(() => (inside.value ? t('canvas.backTip') : t('inspector.back')))
function back() {
  if (inside.value) return canvas.leave()
  sel.clear()
  // the button goes: the keys go on from the canvas (it takes no focus while the inspector covers it)
  document.querySelector<HTMLElement>('.gc-cv')?.focus({ preventScroll: true })
}
// another thing shown: its name fades in with the body (InspectorBody)
watch(
  () => (sel.showStep || !sel.primary ? '' : refKey(sel.primary)),
  () => {
    const e = headEl.value
    if (!e || motionMs() === 0) return
    e.classList.remove('swap')
    void e.offsetWidth
    e.classList.add('swap')
  },
)
function enter() {
  if (enterable.value) canvas.enterState(enterable.value)
}

// 「這張其實是…」: only while the header shows this step (nothing selected, or the step's own state)
const run = useRun()
const judgeable = computed(() => {
  if (review.active || !run.doc?.run || !run.steps.length) return false
  // a step where the run waits (held, paused, handed over) shows no screen to judge
  const s = run.steps[run.index]
  if (!s || stepKind(s) === 'wait') return false
  const p = sel.primary
  // (the run itself, as it goes on: its picture is what it sees now, no step's)
  if (!p || sel.showStep) return !run.live
  return sel.items.length === 1 && p.kind === 'state' && p.id === run.steps[run.index]?.state
})

// a header this narrow says the state word short (the time after it stays whole)
const NARROW_HEADER = 400
/** narrower still: what is used least goes into ⋯, so ←|, |→ and × always have their place */
const FOLD_HEADER = 346
const headEl = ref<HTMLElement | null>(null)
const narrow = ref(false)
const folded = ref(false)
const judge = ref<InstanceType<typeof JudgeMenu> | null>(null)
const foldedItems = computed(() =>
  judgeable.value ? [{ label: t('judge.pick'), icon: 'M11 2.5l2.5 2.5L6 12.5l-3.2.7.7-3.2z', run: (at: HTMLElement) => judge.value?.openAt(at) }] : [],
)
useResizeObserver(headEl, ([e]) => {
  const w = e?.contentRect.width ?? 0
  narrow.value = w > 0 && w <= NARROW_HEADER
  folded.value = w > 0 && w < FOLD_HEADER
  void fit()
})
/** the whole line does not fit: it is said short */
const tight = ref(false)
const spaceEl = ref<HTMLElement | null>(null)
/** Measured on the whole line, all before the next paint: the spacer has no room left when the
 * line has been cut. */
async function fit(): Promise<void> {
  tight.value = false
  await nextTick()
  const h = headEl.value
  if (h?.clientWidth && spaceEl.value) tight.value = spaceEl.value.getBoundingClientRect().width < 0.5
}

const heading = computed(() => props.title ?? ins.head.title ?? t('inspector.none'))
/** the line beside the heading: where the step is, a verdict, a dwell (the view shown sets it) */
const sub = computed(() => ins.head.sub ?? '')
/** the line's tip; a line said short is whole there */
const subTip = computed(() => {
  const { short, tip } = ins.head
  return tight.value && short && tip ? `${sub.value} · ${tip}` : (tip ?? sub.value)
})
watch(() => [heading.value, sub.value, props.more, enterable.value, judgeable.value, t('inspector.enter')], fit, { flush: 'post' })
/** the kind's icon before the name: a state, an event, a node, an incident, the step */
const icon = computed(() => ins.head.icon ?? null)
// the demo's icons (24 px grid, 2 px strokes), drawn at 16 px
const ICONS: Record<HeadIcon, string> = {
  state: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3 9h18"/>',
  event: '<path d="M13 2 3 14h9l-1 8 10-12h-9z"/>',
  node: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M4 9h16"/>',
  alert: '<path d="m21.7 18-8-14a2 2 0 0 0-3.4 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3"/><path d="M12 9v4M12 17h.01"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  step: '<path d="M12 2v20M5 9l7-7 7 7"/>',
  review: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
}
const word = (d: Dock) => t(`inspector.${d}`)
/** the header's tip says where the inspector is docked and why */
const dockTip = computed(() => {
  const p = layout.preferredDock
  const chosen = p ? word(p) : word(layout.width >= DOCK_BREAKPOINT ? 'right' : 'bottom') + t('inspector.byDefault')
  return t('inspector.dragTip', { c: chosen, f: p && isSide(p) && layout.dock === 'bottom' ? t('inspector.fallback') : '' })
})

/** the header's drag to another side */
const drag = ref<InstanceType<typeof DockDrag> | null>(null)
function toggleMax() {
  layout.maximised = !layout.maximised
}
function onDblclick(e: MouseEvent) {
  // a quick double press on ⤢, ⋯ or × is two clicks on that button, not a header double-click
  if ((e.target as Element).closest('button')) return
  toggleMax()
}

onBeforeUnmount(() => clearTimeout(bodyTimer))

// asked to light up (a log row jumped here): the header flashes once
const lit = ref(false)
watch(
  () => layout.flashes,
  () => {
    if (!lit.value) lit.value = true
    else {
      // already lit: off for one render, so the flash starts again
      lit.value = false
      void nextTick(() => (lit.value = true))
    }
  },
)

</script>

<template>
  <div class="ii" :class="{ lifted: drag?.on }">
    <header
      ref="headEl"
      class="ih"
      :class="{ flash: lit }"
      @animationend="lit = false"
      @dragstart.prevent
      @pointerdown="drag?.down($event)"
      @pointermove="drag?.move($event)"
      @pointerup="drag?.end(false)"
      @pointercancel="drag?.end(true)"
      @lostpointercapture="drag?.end(true)"
      @dblclick="onDblclick"
    >
      <span v-if="icon" class="ih-ic" aria-hidden="true">
        <svg viewBox="0 0 24 24" v-html="ICONS[icon]" />
      </span>
      <span v-tooltip.bottom="{ value: dockTip, showDelay: 400 }" class="ih-t" :aria-description="dockTip">{{ heading }}</span>
      <span v-if="props.more > 0" v-tooltip.bottom="t('insp.moreSel', { n: props.more })" class="ih-plus" :aria-label="t('insp.moreSel', { n: props.more })">+{{ props.more }}</span>
      <!-- a step's line keeps its time at the end: the state word before it gives way first (the short one in a narrow header, then cut); the whole line is the tip -->
      <span v-if="sub && ins.head.time" v-tooltip.bottom="{ value: ins.head.tip ?? sub, showDelay: 400 }" class="ih-sub ih-split" :class="{ warn: ins.head.warn }">
        <span class="ih-w">{{ narrow ? (ins.head.short ?? sub) : sub }}</span> <span class="ih-tm">· {{ ins.head.time }}</span>
      </span>
      <span v-else-if="sub" v-tooltip.bottom="{ value: subTip, showDelay: 400 }" class="ih-sub" :class="{ warn: ins.head.warn }">{{ tight ? (ins.head.short ?? sub) : sub }}</span>
      <!-- (its menu stays while it is open, whatever the run does next) -->
      <JudgeMenu v-if="judgeable || judge?.open" ref="judge" :folded="folded" />
      <span ref="spaceEl" class="ih-sp" />
      <!-- out of what is selected, and into it: a pair -->
      <span class="ih-nav">
        <Transition name="ih-back" @after-enter="fit" @after-leave="fit">
          <button v-if="outable" v-tooltip.bottom="backTip" type="button" class="ih-back" :aria-label="backTip" @click="back">
            <svg viewBox="0 0 16 16" aria-hidden="true"><path v-for="d in MENU_ICONS.back" :key="d" :d="d" /></svg>
          </button>
        </Transition>
        <button v-if="enterable" v-tooltip.bottom="t('inspector.enterTip')" type="button" class="ih-enter" :aria-label="t('inspector.enter')" :aria-description="t('inspector.enterTip')" @click="enter">
          <svg viewBox="0 0 16 16" aria-hidden="true"><path v-for="d in MENU_ICONS.enter" :key="d" :d="d" /></svg>
        </button>
        <StatePicker v-else-if="pickable" />
      </span>
      <DockButtons k="ih" :max="layout.maximised" :folded="folded" :extra="foldedItems" @max="toggleMax">
        <!-- while reviewing, closing leaves the review on: the next change opens the panel again -->
        <Button
          v-tooltip.bottom="review.active ? t('rv.closeTip') : t('inspector.close')"
          class="ih-close"
          variant="text"
          severity="secondary"
          size="small"
          :aria-label="t('inspector.close')"
          @click="layout.close()"
        >
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
        </Button>
      </DockButtons>
    </header>
    <InspectorBody v-if="bodyOn" />
    <DockDrag ref="drag" :area="props.area" :heading="heading" />
  </div>
</template>

<style scoped>
.ii {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  background: var(--side);
}
.ii.lifted {
  opacity: 0.92;
}
.ih.flash {
  animation: ih-flash 0.5s ease-out;
}
@keyframes ih-flash {
  from {
    background-color: color-mix(in srgb, var(--accent) 22%, transparent);
  }
}
@media (prefers-reduced-motion: reduce) {
  .ih.flash {
    animation: none;
  }
}
.ih {
  height: 36px;
  flex: none;
  font-size: 13px;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 4px 0 10px;
  border-bottom: 1px solid var(--border);
  min-width: 0;
  cursor: grab;
  touch-action: none;
  user-select: none;
}
.lifted .ih {
  cursor: grabbing;
}
.ih-ic {
  display: flex;
  flex: none;
  color: var(--muted);
}
.ih-ic svg,
.ih-nav :deep(svg) {
  width: 16px;
  height: 16px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.ih-nav :deep(svg) {
  flex: none;
  stroke-width: 1.5;
}
/* the line beside the name gives way first (8 to 1); the name keeps its digits in columns */
.ih-t {
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
  flex: 0 1 auto;
}
/* the others selected: a small pill beside the name, never cut */
.ih-plus {
  flex: none;
  padding: 0 5px;
  border-radius: 8px;
  background: color-mix(in srgb, var(--fg) 9%, transparent);
  color: var(--muted);
  font-size: 11px;
  line-height: 16px;
  cursor: default;
}
.ih-sub {
  flex: 0 1000 auto; /* it gives way first: the name is cut only once the sub is gone */
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: 12px;
  color: var(--muted);
}
.ih-sub.warn {
  color: var(--warn);
}
/* the time keeps its place at the end; the word before it is cut, after the short one has replaced it */
.ih-split {
  display: flex;
}
.ih-w {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}
.ih-tm {
  flex: none;
  margin-left: 0.3em;
}

.ih-sp {
  flex: 1 1 0;
  min-width: 0;
}
/* out and in: as the plain buttons after them, 2 px apart like those */
.ih-nav {
  display: flex;
  flex: none;
  gap: 2px;
  margin-right: -4px;
}
.ih-back,
.ih-nav :deep(.ih-enter) {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: none;
  color: var(--muted);
  cursor: pointer;
}
.ih-back {
  overflow: hidden;
}
.ih-back:hover,
.ih-nav :deep(.ih-enter:hover) {
  background: color-mix(in srgb, var(--fg) 7%, transparent);
  color: var(--fg);
}
.ih-back:active,
.ih-nav :deep(.ih-enter:active) {
  background: color-mix(in srgb, var(--fg) 12%, transparent);
}
.ih-back:focus-visible,
.ih-nav :deep(.ih-enter:focus-visible) {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
/* it opens and closes its room, so the ones beside it slide over instead of jumping */
.ih-back-enter-active,
.ih-back-leave-active {
  transition:
    width var(--motion) var(--ease),
    margin var(--motion) var(--ease),
    opacity var(--motion) var(--ease);
}
.ih-back-enter-from,
.ih-back-leave-to {
  width: 0;
  margin-right: -2px;
  opacity: 0;
}
.ih.swap .ih-ic,
.ih.swap .ih-t,
.ih.swap .ih-sub {
  animation: ih-in 140ms var(--ease);
}
@keyframes ih-in {
  from {
    opacity: 0.35;
  }
}
</style>
