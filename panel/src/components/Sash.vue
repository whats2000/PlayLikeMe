<script setup lang="ts">
import { vTooltip } from '../directives/tooltip'
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

// One sash for every split: drag, double-click or Home restores the default,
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

let start: { at: number; value: number } | null = null
const along = (e: PointerEvent | MouseEvent) => (vertical.value ? e.clientX : e.clientY)

function onDown(e: PointerEvent) {
  if (e.button !== 0) return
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
    set(props.defaultValue)
    return
  }
  const keys = vertical.value ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown']
  const i = keys.indexOf(e.key)
  if (i < 0) return
  // the sash owns its arrow keys: they never step the timeline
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
    @pointerdown="onDown"
    @pointermove="onMove"
    @pointerup="onUp"
    @pointercancel="onUp"
    @lostpointercapture="onUp"
    @dblclick.prevent.stop="set(defaultValue)"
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
