<script setup lang="ts">
// Dragging a docked pane's header to another side: the box that previews where it lands, the title that
// follows the pointer, and the hint when a side does not fit. The header hands its pointer events here.
import { useEventListener } from '@vueuse/core'
import { computed, onBeforeUnmount, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { dropZone, isSide, type Dock } from '../domain/dock'
import { clampTo, inspectorBounds, useLayout } from '../stores/layout'

const props = defineProps<{
  /** the canvas + inspector area the header can be dropped on */
  area: HTMLElement | null
  /** the pane's title */
  heading: string
}>()
const { t } = useI18n()
const layout = useLayout()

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
  clearTimeout(hintTimer)
})

const dropLabel = computed(() => {
  if (drag.narrow) return t('inspector.dropNarrow')
  return drag.zone === 'left' ? t('inspector.dropLeft') : drag.zone === 'right' ? t('inspector.dropRight') : t('inspector.dropBottom')
})
defineExpose({ down: onDown, move: onMove, end, on: computed(() => drag.on) })
</script>

<template>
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
      {{ props.heading }}
    </div>
    <div v-if="hint" class="dock-hint" role="status">{{ hint }}</div>
  </Teleport>
</template>

<style>
/* teleported to <body>: not scoped */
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
