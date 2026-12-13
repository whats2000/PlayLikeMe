<script setup lang="ts">
import Button from 'primevue/button'
import vTooltip from 'primevue/tooltip'
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import HealthStrip from './components/HealthStrip.vue'
import InspectorPane from './components/InspectorPane.vue'
import Sash from './components/Sash.vue'
import Timeline from './components/Timeline.vue'
import { isSide } from './domain/dock'
import { handleEscape, register } from './domain/escStack'
import { useConnection } from './stores/connection'
import { clampTo, DEFAULT_SIZES, inspectorBounds, useLayout } from './stores/layout'
import { useRun } from './stores/run'

const { t } = useI18n()
const conn = useConnection()
const layout = useLayout()
const run = useRun()
let offStep: (() => void) | undefined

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
const size = computed({
  get: () => clampTo(bounds.value, layout.sizes[sizeKey.value]),
  set: (v: number) => {
    layout.sizes[sizeKey.value] = v
  },
})
// Maximised, the inspector's basis is the whole area, so open, close, maximise
// and restore are all one flex-basis transition toward or away from the canvas.
const basis = computed(() => (!layout.inspectorOpen ? 0 : maxed.value ? (side.value ? area.w : area.h) : size.value))
const inspStyle = computed(() => ({ flexBasis: `${basis.value}px`, '--isz': `${size.value}px` }))

const measure = () => {
  const r = work.value?.getBoundingClientRect()
  if (r) Object.assign(area, { w: r.width, h: r.height })
}
const onResize = () => {
  layout.width = window.innerWidth
}
let ro: ResizeObserver | undefined

function motionMs(): number {
  const v = getComputedStyle(document.documentElement).getPropertyValue('--motion').trim()
  return parseFloat(v) * (v.endsWith('ms') ? 1 : 1000) || 0
}

// Changing sides: the inspector travels from its old place to the new one.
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
      const after = el.getBoundingClientRect()
      el.animate(
        [{ transform: `translate(${before.left - after.left}px, ${before.top - after.top}px)` }, { transform: 'none' }],
        { duration: ms, easing: 'ease-out' },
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
    canvas.value?.focus({ preventScroll: true })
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
  if (e.key === 'Escape' && !e.defaultPrevented && handleEscape()) e.preventDefault()
}

onMounted(() => {
  conn.start()
  offStep = conn.on('step', run.stepItem)
  void run.start()
  onResize()
  measure()
  window.addEventListener('resize', onResize)
  window.addEventListener('keydown', onKey)
  if (typeof ResizeObserver !== 'undefined' && work.value) {
    ro = new ResizeObserver(measure)
    ro.observe(work.value)
  }
  requestAnimationFrame(() => requestAnimationFrame(() => (ready.value = true)))
})
onBeforeUnmount(() => {
  conn.stop()
  offStep?.()
  clearTimeout(unmaxTimer)
  offEsc()
  ro?.disconnect()
  window.removeEventListener('resize', onResize)
  window.removeEventListener('keydown', onKey)
})

const inspTip = computed(() => (layout.inspectorOpen ? t('inspector.hide') : t('inspector.show')))
</script>

<template>
  <div class="shell" :class="{ past: run.past }">
    <div class="region tb" data-region="titlebar" :aria-label="t('region.titlebar')">
      <Button
        v-tooltip.bottom="inspTip"
        class="tb-insp"
        variant="text"
        severity="secondary"
        size="small"
        :aria-label="inspTip"
        :aria-pressed="layout.inspectorOpen"
        @click="layout.toggle()"
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" />
          <path v-if="layout.dock === 'bottom'" d="M1.5 9.5h13" />
          <path v-else-if="layout.dock === 'left'" d="M6 2.5v11" />
          <path v-else d="M10 2.5v11" />
        </svg>
      </Button>
    </div>
    <div
      ref="work"
      class="region work"
      :data-dock="layout.dock"
      :class="{ ready, resizing, moving, unmaxing, closed: !layout.inspectorOpen, max: maxed }"
    >
      <div ref="canvas" class="cv" data-region="canvas" tabindex="-1" :aria-label="t('region.canvas')" />
      <Sash
        v-show="layout.inspectorOpen && !layout.maximised"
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
        <InspectorPane :area="work" />
      </section>
    </div>
    <Timeline class="region" data-region="timeline" :aria-label="t('region.timeline')" />
    <HealthStrip data-region="health" :aria-label="t('region.health')" />
  </div>
</template>

<style scoped>
.shell {
  display: flex;
  flex-direction: column;
  height: 100%;
}

.tb {
  min-height: 2.5rem;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  padding: 0 6px;
  border-bottom: 1px solid var(--border);
  background: var(--side);
}
.tb-insp[aria-pressed='true'] {
  background: color-mix(in srgb, var(--fg) 10%, transparent);
}
.tb-insp {
  width: 28px;
  height: 28px;
  padding: 0;
}
.tb svg {
  width: 16px;
  height: 16px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.4;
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

.insp {
  position: relative;
  flex: 0 1 auto;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}
.work.ready .insp {
  transition: flex-basis var(--motion) ease-out;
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
.cv,
.insp > .ii {
  transition: background-color var(--motion) ease-out;
}
.shell.past .cv {
  background-color: color-mix(in srgb, var(--past) 6%, var(--bg));
}
.shell.past .insp > .ii {
  background-color: color-mix(in srgb, var(--past) 5%, var(--side));
}

/* Offline: the whole panel greys out; the health strip stays in colour. */
.region {
  transition:
    filter var(--motion) ease-out,
    opacity var(--motion) ease-out;
}
</style>

<style>
html.is-offline .shell > .region {
  filter: grayscale(1);
  opacity: 0.6;
}
</style>
