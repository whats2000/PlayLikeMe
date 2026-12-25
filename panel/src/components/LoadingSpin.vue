<script setup lang="ts">
// The panel's one loading spinner: a ring that turns, and after it a word if one is given. It shows
// only after `delay` ms, so a load that is quicker than that flashes nothing (a busy button, which
// swaps its icon for the ring, passes 0). A reader who asks for less motion gets the ring standing
// still.
import { onBeforeUnmount, onMounted, ref } from 'vue'

const props = withDefaults(defineProps<{ word?: string; delay?: number; size?: number }>(), { word: '', delay: 300, size: 12 })

const shown = ref(props.delay <= 0)
const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
let timer: ReturnType<typeof setTimeout> | undefined
onMounted(() => {
  if (!shown.value) timer = setTimeout(() => (shown.value = true), props.delay)
})
onBeforeUnmount(() => clearTimeout(timer))
</script>

<template>
  <span v-if="shown" class="ls" :class="{ still }" role="status">
    <i class="ls-ring" :style="{ width: `${size}px`, height: `${size}px` }" aria-hidden="true" />
    <span v-if="word" class="ls-w">{{ word }}</span>
  </span>
</template>

<style scoped>
.ls {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.ls-ring {
  flex: none;
  box-sizing: border-box;
  border: 2px solid color-mix(in srgb, currentColor 30%, transparent);
  border-top-color: currentColor;
  border-radius: 50%;
  animation: ls-spin 0.8s linear infinite;
}
.still .ls-ring {
  animation: none;
}
@keyframes ls-spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
