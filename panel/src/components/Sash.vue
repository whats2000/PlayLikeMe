<script setup lang="ts">
import { vTooltip } from '../directives/tooltip'
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

// One sash for every split: drag, double-click or Home glides back to the default (180 ms),
// arrow keys move 10 px (Shift 50 px). The parent passes `max` so that no
// neighbour drops below its own minimum.
const props = withDefaults(
  defineProps<{
    /** 'vertical' is a vertical line dragged left and right */
    orientation: 'vertical' | 'horizontal'
    modelValue: number
    min: number
    max: number
    defaultValue: number
    /** the size grows when the pointer moves left / up (a pane right of or below the sash) */
    invert?: boolean
    label?: string
  }>(),
  { invert: false, label: undefined },
)
const emit = defineEmits<{ 'update:modelValue': [value: number]; drag: [on: boolean] }>()
const { t } = useI18n()

const el = ref<HTMLElement | null>(null)
const dragging = ref(false)
const vertical = computed(() => props.orientation === 'vertical')
const sign = computed(() => (props.invert ? -1 : 1))
const clamp = (v: number) => Math.round(Math.max(props.min, Math.min(Math.max(props.min, props.max), v)))
const set = (v: number) => emit('update:modelValue', clamp(v))

/** the glide back to the default: 180 ms, easing out; at once under reduced motion. The parent
 * hears drag(true) meanwhile, as for a drag (its own size transitions stay off). */
const RESET_MS = 180
let frame = 0
/** a glide under way stops where it is (a drag or a key takes over) */
function stopGlide() {
  if (!frame) return
  cancelAnimationFrame(frame)
  frame = 0
  emit('drag', false)
}
function reset() {
  stopGlide()
  const from = clamp(props.modelValue)
  const to = clamp(props.defaultValue)
  const calm = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
  if (calm || from === to || typeof requestAnimationFrame !== 'function') return set(to)
  emit('drag', true)
  const t0 = performance.now()
  const step = () => {
    const k = Math.min(1, (performance.now() - t0) / RESET_MS)
    set(from + (to - from) * (1 - Math.pow(1 - k, 3)))
    if (k < 1) frame = requestAnimationFrame(step)
    else {
      frame = 0
      emit('drag', false)
    }
  }
  frame = requestAnimationFrame(step)
}

let start: { at: number; value: number } | null = null
const along = (e: PointerEvent | MouseEvent) => (vertical.value ? e.clientX : e.clientY)

function onDown(e: PointerEvent) {
  if (e.button !== 0) return
  stopGlide()
  e.preventDefault()
  el.value?.focus({ preventScroll: true })
  el.value?.setPointerCapture?.(e.pointerId)
  start = { at: along(e), value: clamp(props.modelValue) }
  dragging.value = true
  emit('drag', true)
}
function onMove(e: PointerEvent) {
  if (start) set(start.value + sign.value * (along(e) - start.at))
}
// Ends on pointerup / pointercancel, and on a lost capture (the window lost
// focus, the element was hidden...) so the drag state never stays stuck.
function onUp(e: PointerEvent) {
  if (!start) return
  start = null
  dragging.value = false
  emit('drag', false)
  if (el.value?.hasPointerCapture?.(e.pointerId)) el.value.releasePointerCapture(e.pointerId)
}
function onKey(e: KeyboardEvent) {
  if (e.key === 'Home') {
    e.preventDefault()
    e.stopPropagation()
    reset()
    return
  }
  const keys = vertical.value ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown']
  const i = keys.indexOf(e.key)
  if (i < 0) return
  // the sash owns its arrow keys: they never step the timeline
  stopGlide()
  e.preventDefault()
  e.stopPropagation()
  set(props.modelValue + sign.value * (i ? 1 : -1) * (e.shiftKey ? 50 : 10))
}
</script>

<template>
  <div
    ref="el"
    v-tooltip.right="{ value: t('sash.tip'), showDelay: 400 }"
    class="sash"
    :class="[vertical ? 'sash-v' : 'sash-h', { on: dragging }]"
    role="separator"
    tabindex="0"
    :aria-orientation="orientation"
    :aria-valuenow="clamp(modelValue)"
    :aria-valuemin="min"
    :aria-valuemax="Math.max(min, Math.round(max))"
    :aria-label="label ?? t('sash.aria')"
    @dragstart.prevent
    @pointerdown="onDown"
    @pointermove="onMove"
    @pointerup="onUp"
    @pointercancel="onUp"
    @lostpointercapture="onUp"
    @dblclick.prevent.stop="reset()"
    @keydown="onKey"
  />
</template>

<style scoped>
/* 6 px to grab, no room taken; invisible at rest, a 2 px accent line after a
   short hover, on keyboard focus and while dragging. */
.sash {
  position: relative;
  flex: none;
  z-index: 5;
  outline: none;
  touch-action: none;
}
.sash-v {
  width: 6px;
  margin: 0 -3px;
  cursor: col-resize;
}
.sash-h {
  height: 6px;
  margin: -3px 0;
  cursor: row-resize;
}
.sash::after {
  content: '';
  position: absolute;
  background: var(--accent);
  opacity: 0;
  pointer-events: none;
  transition: opacity var(--motion) var(--ease);
}
.sash-v::after {
  top: 0;
  bottom: 0;
  left: 50%;
  width: 2px;
  margin-left: -1px;
}
.sash-h::after {
  left: 0;
  right: 0;
  top: 50%;
  height: 2px;
  margin-top: -1px;
}
.sash:hover::after {
  opacity: 1;
  transition-delay: 150ms;
}
.sash:focus-visible::after,
.sash.on::after {
  opacity: 1;
  transition-delay: 0s;
}
</style>
