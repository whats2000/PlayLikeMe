<script setup lang="ts">
// A number setting: a slider and the box beside it. What is dragged, stepped or typed is only shown
// (`draft`) until the author settles it, because a smaller number can delete things at once: letting
// go of the slider, Enter, or leaving the box. The keys on the slider settle once they rest (KEY_MS).
// Esc puts back the value kept; with nothing to put back it is the panel's (it closes).
import Slider from 'primevue/slider'
import { computed, onBeforeUnmount, ref } from 'vue'
import UnitNumber from './UnitNumber.vue'

const props = withDefaults(defineProps<{ value: number; min: number; max: number; step?: number; unit: string; label: string; sliding?: boolean }>(), { step: 1 })
const emit = defineEmits<{ settle: [number]; draft: [number | null] }>()
const KEY_MS = 600

const draft = ref<number | null>(null)
const shown = computed(() => draft.value ?? props.value)
let keyed: ReturnType<typeof setTimeout> | undefined

function show(v: number | null): void {
  draft.value = v
  emit('draft', v)
}
function settle(): void {
  clearTimeout(keyed)
  keyed = undefined
  const v = draft.value
  if (v === null) return
  show(null)
  if (v !== props.value) emit('settle', v)
}
function onSliderKey(): void {
  if (draft.value === null) return
  clearTimeout(keyed)
  keyed = setTimeout(settle, KEY_MS)
}
function onEsc(e: KeyboardEvent): void {
  const el = e.target instanceof HTMLInputElement ? e.target : null
  const typed = !!el && el.value !== String(props.value)
  if (draft.value === null && !typed) {
    // the field lets go, so the same Esc closes the panel (a focused field keeps it, see escStack)
    el?.blur()
    return
  }
  // taken here: the panel stays open
  e.preventDefault()
  clearTimeout(keyed)
  keyed = undefined
  show(null)
  if (el) el.value = String(props.value)
}
/** whatever asks (a start) has it settled now, the keys not rested yet included */
defineExpose({ settle })
// closed while the slider's keys were about to settle: the value was chosen
onBeforeUnmount(() => {
  if (keyed !== undefined) settle()
})
</script>

<template>
  <div class="sa" :class="{ sliding }" @keydown.esc="onEsc">
    <div class="sa-sl" @click="settle" @keydown="onSliderKey" @focusout="settle">
      <Slider :model-value="Math.min(max, Math.max(min, shown))" :min="min" :max="max" :step="step" :aria-label="label" @update:model-value="show($event as number)" @slideend="settle" />
    </div>
    <UnitNumber :model-value="shown" :min="min" :max="max" :step="step" :unit="unit" :label="label" @update:model-value="show" @settle="settle" />
  </div>
</template>

<style scoped>
.sa {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 30px;
  padding: 0 2px 0 6px;
}
.sa-sl {
  flex: 1;
}
/* a switch of unit glides the handle and the filled part to the other value */
.sliding :deep(.p-slider-handle) {
  transition: inset-inline-start var(--motion) var(--ease);
}
.sliding :deep(.p-slider-range) {
  transition: width var(--motion) var(--ease);
}
@media (prefers-reduced-motion: reduce) {
  .sliding :deep(.p-slider-handle),
  .sliding :deep(.p-slider-range) {
    transition: none;
  }
}
</style>
