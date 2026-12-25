<script setup lang="ts">
// The raised thumb of a segmented control. It sits in the track behind the buttons and slides to
// the chosen one, instead of each button repainting. It measures the chosen button (the items
// marked `data-seg-item`), so segments of any width work. The first placement does not animate:
// a control that just opened shows its choice in place.
import { useResizeObserver } from '@vueuse/core'
import { nextTick, onMounted, ref, watch } from 'vue'

const props = defineProps<{ index: number | null; tone?: 'danger' }>()

const el = ref<HTMLElement | null>(null)
const box = ref<{ x: number; y: number; w: number; h: number } | null>(null)
const ready = ref(false)

function place(): void {
  const track = el.value?.parentElement
  const item = props.index == null ? null : track?.querySelectorAll<HTMLElement>('[data-seg-item]')[props.index]
  box.value = item ? { x: item.offsetLeft, y: item.offsetTop, w: item.offsetWidth, h: item.offsetHeight } : null
}

onMounted(async () => {
  place()
  await nextTick()
  requestAnimationFrame(() => (ready.value = true))
})
watch(() => props.index, place, { flush: 'post' })
useResizeObserver(() => el.value?.parentElement ?? null, place)
</script>

<template>
  <span
    ref="el"
    class="seg-thumb"
    :class="{ ready, danger: tone === 'danger', none: !box }"
    :style="box ? { transform: `translate(${box.x}px, ${box.y}px)`, width: `${box.w}px`, height: `${box.h}px` } : undefined"
    :data-index="index ?? ''"
    aria-hidden="true"
    data-thumb
  />
</template>

<style scoped>
.seg-thumb {
  position: absolute;
  top: 0;
  left: 0;
  border-radius: var(--seg-thumb-radius, 5px);
  background: var(--seg-thumb-bg, var(--card));
  box-shadow: var(--seg-thumb-shadow, 0 0 0 1px var(--border-strong), 0 1px 2px rgb(0 0 0 / 0.1));
  pointer-events: none;
}
.seg-thumb.none {
  display: none;
}
.seg-thumb.danger {
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--danger) 60%, transparent);
}
.seg-thumb.ready {
  transition:
    transform 180ms cubic-bezier(0.2, 0, 0, 1),
    width 180ms cubic-bezier(0.2, 0, 0, 1),
    box-shadow 180ms ease;
}
@media (prefers-reduced-motion: reduce) {
  .seg-thumb.ready {
    transition: none;
  }
}
</style>
