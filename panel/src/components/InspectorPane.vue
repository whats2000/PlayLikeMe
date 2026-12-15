<script setup lang="ts">
import Button from 'primevue/button'
import Menu from 'primevue/menu'
import { vTooltip } from '../directives/tooltip'
import { useEventListener } from '@vueuse/core'
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { DOCK_BREAKPOINT, DOCKS, dropZone, isSide, sideFits, type Dock } from '../domain/dock'
import { register } from '../domain/escStack'
import { motionMs } from '../canvas/motion'
import { useInspectorReset } from '../composables/useInspect'
import type { HeadIcon } from '../stores/inspector'
import { useCanvas } from '../stores/canvas'
import { useInspector } from '../stores/inspector'
import { clampTo, inspectorBounds, useLayout } from '../stores/layout'
import { useReview } from '../stores/review'
import { useSelection } from '../stores/selection'
import InspectorBody from './InspectorBody.vue'
import JudgeMenu from './JudgeMenu.vue'
import { TRANSITION } from '../domain/handoff'
import { useAgent } from '../stores/agent'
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
function enter() {
  if (enterable.value) canvas.enterState(enterable.value)
}

// 「這張其實是…」: only while the header shows this step (nothing selected, or the step's own
// state); its judgement shows under the header on its own step only
const run = useRun()
const agent = useAgent()
const judgeable = computed(() => {
  if (review.active || !run.doc?.run || !run.steps.length) return false
  // a step where the run waits (held, paused, handed over) shows no screen to judge
  const s = run.steps[run.index]
  if (!s || stepKind(s) === 'wait') return false
  const p = sel.primary
  if (!p || sel.showStep) return true
  return sel.items.length === 1 && p.kind === 'state' && p.id === run.steps[run.index]?.state
})
const judged = computed(() => {
  const j = judgeable.value ? agent.here : null
  return j ? t('judge.line', { n: j.seq, s: j.as === TRANSITION ? t('judge.transition') : j.as }) : null
})

const heading = computed(() => props.title ?? ins.head.title ?? t('inspector.none'))
/** the line beside the heading: where the step is, a verdict, a dwell (the view shown sets it) */
const sub = computed(() => ins.head.sub ?? '')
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

function toggleMax() {
  layout.maximised = !layout.maximised
}
function onDblclick(e: MouseEvent) {
  // a quick double press on ⤢, ⋯ or × is two clicks on that button, not a header double-click
  if ((e.target as Element).closest('button')) return
  toggleMax()
}

// ---- ⋯ menu: the keyboard path to change sides ----
const menu = ref<InstanceType<typeof Menu> | null>(null)
const menuOpen = ref(false)
const dockKey = { left: 'inspector.dockLeft', right: 'inspector.dockRight', bottom: 'inspector.dockBottom' } as const
const menuItems = computed(() =>
  DOCKS.map((d) => {
    const fits = !isSide(d) || sideFits(layout.width)
    return {
      label: `${t(dockKey[d])}${fits ? '' : ` · ${t('inspector.tooNarrow')}`}`,
      side: d,
      current: d === layout.dock,
      disabled: !fits,
      command: () => {
        menuOpen.value = false
        layout.setDock(d)
      },
    }
  }),
)
function toggleMenu(e: Event) {
  menuOpen.value = !menuOpen.value
  menu.value?.toggle(e)
}
// The menu reports it has hidden while the Esc that hid it is still being
// dispatched (Vue flushes between listeners), so the popover layer would look
// inactive and that same Esc would go on to close the inspector. Clear the flag
// a task later, after the event is done.
function onMenuHide() {
  setTimeout(() => (menuOpen.value = false), 0)
}
const offMenuEsc = register(
  'popover',
  () => menuOpen.value,
  () => {
    menu.value?.hide()
    menuOpen.value = false
  },
)

// ---- a transient hint (a side drop that does not fit) ----
const hint = ref('')
let hintTimer: ReturnType<typeof setTimeout> | undefined
function showHint(text: string) {
  hint.value = text
  clearTimeout(hintTimer)
  hintTimer = setTimeout(() => (hint.value = ''), 3000)
}

// ---- drag the header to dock left, right or bottom ----
// A box previews where the inspector will land and the title follows the
// pointer. Dropping outside the area, Esc, or losing the pointer cancels. A
// side that does not fit previews the bottom; dropping there only hints and
// keeps the remembered side.
const drag = reactive({
  on: false,
  x: 0,
  y: 0,
  zone: null as Dock | null,
  narrow: false,
  rect: { left: 0, top: 0, width: 0, height: 0 },
})
let press: { x: number; y: number; id: number; el: HTMLElement } | null = null

function previewRect(zone: Dock, r: DOMRect) {
  const b = inspectorBounds(zone, r.width, r.height)
  const s = clampTo(b, isSide(zone) ? layout.sizes.inspectorSide : layout.sizes.inspectorBottom)
  if (zone === 'right') return { left: r.right - s, top: r.top, width: s, height: r.height }
  if (zone === 'left') return { left: r.left, top: r.top, width: s, height: r.height }
  return { left: r.left, top: r.bottom - s, width: r.width, height: s }
}

/** the drag's own Esc, bound only while it drags */
let offKey: (() => void) | null = null
function onDown(e: PointerEvent) {
  if (e.button !== 0 || (e.target as Element).closest('button')) return
  const el = e.currentTarget as HTMLElement
  press = { x: e.clientX, y: e.clientY, id: e.pointerId, el }
  el.setPointerCapture?.(e.pointerId)
}
function onMove(e: PointerEvent) {
  if (!press) return
  if (!drag.on) {
    if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < 5) return
    drag.on = true
    // Esc cancels the drag, before anything else hears it
    offKey = useEventListener(window, 'keydown', onKey, true)
  }
  drag.x = e.clientX
  drag.y = e.clientY
  const r = props.area?.getBoundingClientRect()
  const z = r ? dropZone(r, e.clientX, e.clientY, layout.width) : { zone: null, narrow: false }
  drag.zone = z.zone
  drag.narrow = z.narrow
  if (z.zone && r) drag.rect = previewRect(z.zone, r)
}
function end(cancel: boolean) {
  if (!press && !drag.on) return
  const { zone, narrow, on } = drag
  const p = press
  press = null
  drag.on = false
  drag.zone = null
  offKey?.()
  offKey = null
  if (p?.el.hasPointerCapture?.(p.id)) p.el.releasePointerCapture(p.id)
  if (!on || cancel || !zone) return
  if (narrow) {
    const s = layout.preferredDock === 'left' ? 'sideLeft' : layout.preferredDock === 'right' ? 'sideRight' : 'sideDefault'
    showHint(t('inspector.narrowHint', { s: t(`inspector.${s}`) }))
    return
  }
  // compare with nothing: dropping on the side it already shows (perhaps only
  // as a narrow-window fallback) is still a choice to remember
  layout.setDock(zone)
}
function onKey(e: KeyboardEvent) {
  if (e.key !== 'Escape') return
  // this drag is the first Esc layer: nothing else sees this key
  e.preventDefault()
  e.stopPropagation()
  end(true)
}
onBeforeUnmount(() => {
  end(true)
  offMenuEsc()
  clearTimeout(hintTimer)
  clearTimeout(bodyTimer)
})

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

const dropLabel = computed(() => {
  if (drag.narrow) return t('inspector.dropNarrow')
  return drag.zone === 'left' ? t('inspector.dropLeft') : drag.zone === 'right' ? t('inspector.dropRight') : t('inspector.dropBottom')
})
</script>

<template>
  <div class="ii" :class="{ lifted: drag.on }">
    <header
      class="ih"
      :class="{ flash: lit }"
      @animationend="lit = false"
      @pointerdown="onDown"
      @pointermove="onMove"
      @pointerup="end(false)"
      @pointercancel="end(true)"
      @lostpointercapture="end(true)"
      @dblclick="onDblclick"
    >
      <span v-if="icon" class="ih-ic" aria-hidden="true">
        <svg viewBox="0 0 24 24" v-html="ICONS[icon]" />
      </span>
      <span v-tooltip.bottom="{ value: dockTip, showDelay: 400 }" class="ih-t" :aria-description="dockTip">{{ heading }}</span>
      <span v-if="props.more > 0" v-tooltip.bottom="t('insp.moreSel', { n: props.more })" class="ih-plus" :aria-label="t('insp.moreSel', { n: props.more })">+{{ props.more }}</span>
      <span v-if="sub" v-tooltip.bottom="{ value: ins.head.tip ?? sub, showDelay: 400 }" class="ih-sub" :class="{ warn: ins.head.warn }">{{ sub }}</span>
      <JudgeMenu v-if="judgeable" />
      <span class="ih-sp" />
      <button v-if="enterable" v-tooltip.bottom="t('inspector.enterTip')" type="button" class="ih-enter" :aria-description="t('inspector.enterTip')" @click="enter">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 10 5 5-5 5" /><path d="M4 4v7a4 4 0 0 0 4 4h12" /></svg>
        <span>{{ t('inspector.enter') }}</span>
      </button>
      <span class="ih-btns">
        <Button
          v-tooltip.bottom="menuOpen ? null : t('inspector.more')"
          class="ih-more"
          variant="text"
          severity="secondary"
          size="small"
          :aria-label="t('inspector.more')"
          aria-haspopup="true"
          :aria-expanded="menuOpen"
          @click="toggleMenu"
        >
          <svg viewBox="0 0 16 16" aria-hidden="true" class="dots">
            <circle cx="3.5" cy="8" r="1.1" /><circle cx="8" cy="8" r="1.1" /><circle cx="12.5" cy="8" r="1.1" />
          </svg>
        </Button>
        <Button
          v-tooltip.bottom="layout.maximised ? t('inspector.restore') : t('inspector.max')"
          class="ih-max"
          variant="text"
          severity="secondary"
          size="small"
          :aria-label="layout.maximised ? t('inspector.restore') : t('inspector.max')"
          :aria-pressed="layout.maximised"
          @click="toggleMax"
        >
          <svg v-if="!layout.maximised" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M9.5 2.5h4v4M13.5 2.5 9 7M6.5 13.5h-4v-4M2.5 13.5 7 9" />
          </svg>
          <svg v-else viewBox="0 0 16 16" aria-hidden="true">
            <path d="M13.5 6.5h-4v-4M9.5 6.5 14 2M2.5 9.5h4v4M6.5 9.5 2 14" />
          </svg>
        </Button>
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
      </span>
      <Menu ref="menu" class="dock-menu" :model="menuItems" popup @hide="onMenuHide">
        <template #item="{ item, props: p }">
          <a v-bind="p.action" class="dm-item">
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" />
              <path v-if="item.side === 'bottom'" d="M1.5 9.5h13" />
              <path v-else-if="item.side === 'left'" d="M6 2.5v11" />
              <path v-else d="M10 2.5v11" />
            </svg>
            <span class="dm-label">{{ item.label }}</span>
            <span v-if="item.current" class="dm-check" aria-hidden="true">✓</span>
          </a>
        </template>
      </Menu>
    </header>
    <div v-if="judged" class="ih-judge">
      <span>{{ judged }}</span>
      <Button
        v-tooltip.bottom="t('judge.remove')"
        variant="text"
        severity="secondary"
        size="small"
        :aria-label="t('judge.remove')"
        @click="agent.here && agent.drop(agent.here.seq)"
      >
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
      </Button>
    </div>
    <InspectorBody v-if="bodyOn" />
    <Teleport to="body">
      <div
        v-if="drag.on"
        class="dock-drop"
        :class="{ on: !!drag.zone }"
        aria-hidden="true"
        :style="{ left: `${drag.rect.left}px`, top: `${drag.rect.top}px`, width: `${drag.rect.width}px`, height: `${drag.rect.height}px` }"
      >
        <span>{{ dropLabel }}</span>
      </div>
      <div v-if="drag.on" class="dock-ghost" :class="{ off: !drag.zone }" aria-hidden="true" :style="{ left: `${drag.x + 12}px`, top: `${drag.y + 10}px` }">
        {{ heading }}
      </div>
      <div v-if="hint" class="dock-hint" role="status">{{ hint }}</div>
    </Teleport>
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
.ih-enter svg {
  width: 16px;
  height: 16px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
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
  flex: 0 8 auto;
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

/* the step's judgement, under the header (the board's line: accent words on a faint accent band) */
.ih-judge {
  flex: none;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 2px 4px 2px 10px;
  font-size: 12px;
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 7%, transparent);
  border-bottom: 1px solid var(--border);
}
.ih-judge span {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ih-judge :deep(.p-button) {
  width: 22px;
  height: 22px;
  padding: 0;
  flex: none;
  color: var(--muted);
}
.ih-judge svg {
  width: 13px;
  height: 13px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
  stroke-linecap: round;
}
.ih-sp {
  flex: 1 1 0;
  min-width: 0;
}
/* the demo's outlined button: icon and word, 26 px, the strong border on the card colour */
.ih-enter {
  display: inline-flex;
  align-items: center;
  flex: none;
  gap: 6px;
  height: 26px;
  padding: 0 10px;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  background: var(--card);
  color: var(--fg);
  font: inherit;
  font-size: 12px;
  white-space: nowrap;
  cursor: pointer;
  box-sizing: border-box;
}
.ih-enter svg {
  width: 14px;
  height: 14px;
}
.ih-enter:hover {
  background: color-mix(in srgb, var(--fg) 7%, var(--card));
}
.ih-enter:active {
  background: color-mix(in srgb, var(--fg) 12%, var(--card));
}
.ih-enter:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
.ih-btns {
  display: flex;
  align-items: center;
  gap: 2px;
  flex: none;
}
.ih-btns :deep(.p-button) {
  width: 28px;
  height: 28px;
  padding: 0;
  color: var(--muted);
  cursor: pointer;
}
.ih-btns svg {
  width: 16px;
  height: 16px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.ih-btns svg.dots {
  fill: currentColor;
  stroke: none;
}
</style>

<style>
/* teleported to <body>: not scoped */
.dock-drop {
  position: fixed;
  z-index: 21;
  pointer-events: none;
  opacity: 0;
  box-sizing: border-box;
  border: 2px solid var(--accent);
  border-radius: 6px;
  background: color-mix(in srgb, var(--accent) 18%, transparent);
  display: flex;
  align-items: center;
  justify-content: center;
  transition:
    left var(--motion) var(--ease),
    top var(--motion) var(--ease),
    width var(--motion) var(--ease),
    height var(--motion) var(--ease),
    opacity var(--motion) var(--ease);
}
.dock-drop.on {
  opacity: 1;
}
.dock-drop span {
  font-size: 12px;
  color: var(--accent);
  background: var(--bg);
  padding: 2px 8px;
  border-radius: 5px;
  white-space: nowrap;
}
.dock-ghost {
  position: fixed;
  z-index: 22;
  pointer-events: none;
  padding: 3px 10px;
  border-radius: 5px;
  background: var(--bg);
  border: 1px solid var(--border-strong);
  box-shadow: 0 4px 14px rgb(0 0 0 / 0.18);
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}
.dock-menu.p-menu {
  min-width: 170px;
  font-size: 13px;
}
.dock-menu .dm-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 8px;
  cursor: pointer;
  color: inherit;
  text-decoration: none;
}
.dock-menu .dm-item svg {
  width: 16px;
  height: 16px;
  flex: none;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.4;
}
.dock-menu .dm-label {
  flex: 1;
  white-space: nowrap;
}
.dock-menu .dm-check {
  color: var(--accent);
}
.dock-hint {
  position: fixed;
  z-index: 23;
  left: 50%;
  bottom: 48px;
  transform: translateX(-50%);
  max-width: calc(100vw - 24px);
  box-sizing: border-box;
  padding: 6px 12px;
  border-radius: 6px;
  background: var(--bg);
  border: 1px solid var(--border-strong);
  box-shadow: 0 4px 14px rgb(0 0 0 / 0.18);
  font-size: 12px;
  pointer-events: none;
}
.dock-ghost.off {
  opacity: 0.5;
}
</style>
