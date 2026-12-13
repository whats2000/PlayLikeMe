<script setup lang="ts">
import Button from 'primevue/button'
import vTooltip from 'primevue/tooltip'
import { computed, onBeforeUnmount, reactive } from 'vue'
import { useI18n } from 'vue-i18n'
import { dropZone, isSide, type Dock } from '../domain/dock'
import { clampTo, inspectorBounds, useLayout } from '../stores/layout'

const props = withDefaults(
  defineProps<{
    /** what is selected; the header names it */
    title?: string
    /** the canvas + inspector area the header can be dropped on */
    area?: HTMLElement | null
  }>(),
  { title: undefined, area: null },
)

const { t } = useI18n()
const layout = useLayout()

const heading = computed(() => props.title ?? t('inspector.none'))
const word = (d: Dock) => t(`inspector.${d}`)
const dockTip = computed(() =>
  t('inspector.dragTip', {
    c: word(layout.preferredDock),
    f: isSide(layout.preferredDock) && layout.dock === 'bottom' ? t('inspector.fallback') : '',
  }),
)

function toggleMax() {
  layout.maximised = !layout.maximised
}

// ---- drag the header to dock left, right or bottom ----
// A box previews where the inspector will land and the title follows the
// pointer. Dropping outside the area or pressing Esc cancels; a side that is
// too narrow says so and dropping there changes nothing.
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
    window.addEventListener('keydown', onKey, true)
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
  const { zone, narrow, on } = drag
  if (press?.el.hasPointerCapture?.(press.id)) press.el.releasePointerCapture(press.id)
  press = null
  drag.on = false
  drag.zone = null
  window.removeEventListener('keydown', onKey, true)
  if (!on || cancel || !zone || narrow) return
  if (zone !== layout.dock) layout.setDock(zone)
}
function onKey(e: KeyboardEvent) {
  if (e.key !== 'Escape') return
  // this drag is the first Esc layer: nothing else sees this key
  e.preventDefault()
  e.stopPropagation()
  end(true)
}
onBeforeUnmount(() => end(true))

const dropLabel = computed(() => {
  if (drag.narrow) return t('inspector.dropNarrow')
  return drag.zone === 'left' ? t('inspector.dropLeft') : drag.zone === 'right' ? t('inspector.dropRight') : t('inspector.dropBottom')
})
</script>

<template>
  <div class="ii" :class="{ lifted: drag.on }">
    <header
      class="ih"
      @pointerdown="onDown"
      @pointermove="onMove"
      @pointerup="end(false)"
      @pointercancel="end(true)"
      @dblclick="toggleMax"
    >
      <span v-tooltip.bottom="{ value: dockTip, showDelay: 400 }" class="ih-t">{{ heading }}</span>
      <span class="ih-btns">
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
        <Button
          v-tooltip.bottom="t('inspector.close')"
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
    </header>
    <div class="ib">
      <p class="ib-empty">{{ t('inspector.placeholder') }}</p>
    </div>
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
.ih {
  height: 36px;
  flex: none;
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
.ih-t {
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
  flex: 1 1 auto;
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
.ib {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 10px;
}
.ib-empty {
  margin: 0;
  color: var(--muted);
  font-size: 13px;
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
    left var(--motion) ease-out,
    top var(--motion) ease-out,
    width var(--motion) ease-out,
    height var(--motion) ease-out,
    opacity var(--motion) ease-out;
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
.dock-ghost.off {
  opacity: 0.5;
}
</style>
