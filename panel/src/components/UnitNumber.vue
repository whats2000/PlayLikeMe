<script setup lang="ts">
// The number beside a slider, typed straight in, with its unit after it. PrimeVue's InputNumber
// does the typing; a value in range is told as it is typed (its `input` event), and on leaving or
// Enter it is clamped into range, put on the step and `settle`d. A field left empty goes back to the
// value it had, and a value from elsewhere that is out of range or off the step stays until another is typed.
import InputNumber from 'primevue/inputnumber'
import { nextTick, ref } from 'vue'

const props = defineProps<{ modelValue: number; min: number; max: number; step?: number; unit: string; label: string }>()
const emit = defineEmits<{ 'update:modelValue': [number]; settle: [] }>()
/** bumped to draw the field again from the model (an emptied field) */
const redraw = ref(0)
/** something was typed since the value was last settled: only then is it clamped and rounded */
let touched = false

function typed(v: unknown): void {
  touched = true
  if (typeof v === 'number' && v >= props.min && v <= props.max && v !== props.modelValue) emit('update:modelValue', v)
}
function put(v: number | null | undefined): void {
  if (v === props.modelValue && !touched) return
  if (v == null) {
    redraw.value++
    return
  }
  const s = props.step ?? 1
  const n = Math.min(props.max, Math.max(props.min, Math.round(v / s) * s))
  if (n !== props.modelValue) emit('update:modelValue', n)
  else if (n !== v) redraw.value++
}
// InputNumber says `blur` before it clamps what was typed
const left = () => void nextTick(settle)
/** Enter. InputNumber keeps out of a key held with Ctrl (the start box's Ctrl+Enter), so there what is
 * typed is taken as it takes it on leaving. */
function enter(e: KeyboardEvent): void {
  const el = e.target
  if ((e.ctrlKey || e.metaKey) && el instanceof HTMLInputElement) {
    el.blur()
    el.focus({ preventScroll: true })
  }
  settle()
}
function settle(): void {
  touched = false
  emit('settle')
}
</script>

<template>
  <label class="un" @keydown.enter="enter">
    <InputNumber
      :key="redraw"
      :model-value="modelValue"
      :min="Math.min(min, modelValue)"
      :max="Math.max(max, modelValue)"
      :use-grouping="false"
      :aria-label="label"
      :input-props="{ inputmode: 'numeric' }"
      class="un-in"
      @input="typed($event.value)"
      @update:model-value="put"
      @blur="left"
    />
    <span class="un-u">{{ unit }}</span>
  </label>
</template>

<style scoped>
.un {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 4px;
  height: 26px;
  padding: 0 6px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg);
  transition: border-color var(--motion) var(--ease);
}
.un:focus-within {
  border-color: var(--accent);
}
.un-in :deep(input) {
  width: 44px;
  height: auto;
  padding: 0;
  border: 0;
  border-radius: 0;
  outline: 0;
  box-shadow: none;
  background: none;
  color: var(--fg);
  font: inherit;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  text-align: right;
}
.un-u {
  min-width: 24px;
  color: var(--muted);
  font-size: 12px;
}
</style>
