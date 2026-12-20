<script setup lang="ts">
// The inspector's scrolling part (under the frame): a soft edge says there is more above or below.
import { useResizeObserver } from '@vueuse/core'
import { onBeforeUnmount, onMounted, onUpdated, ref, shallowRef } from 'vue'

const el = ref<HTMLDivElement | null>(null)
const up = ref(false)
const down = ref(false)

function cue(): void {
  const e = el.value
  if (!e) return
  up.value = e.scrollTop > 1
  down.value = e.scrollTop + e.clientHeight < e.scrollHeight - 1
}
/** Measuring makes the browser lay the page out there and then: once a frame, however many rows
 * changed or finished moving in it. */
let due = 0
function cueSoon(): void {
  due ||= requestAnimationFrame(() => {
    due = 0
    cue()
  })
}
onBeforeUnmount(() => cancelAnimationFrame(due))
/** the box and what it holds: either changing size can change what is hidden */
const watched = shallowRef<HTMLElement[]>([])
useResizeObserver(watched, cue)
onMounted(() => {
  cue()
  if (el.value) watched.value = [el.value, ...Array.from(el.value.children).filter((c): c is HTMLElement => c instanceof HTMLElement)]
})
onUpdated(cueSoon)
defineExpose({ el, cue })
</script>

<template>
  <div ref="el" class="ib-sc" :class="{ 'more-up': up, 'more-dn': down }" @scroll.passive="cue" @transitionend="cueSoon">
    <slot />
  </div>
</template>

<style scoped>
.ib-sc {
  flex: 1 1 auto;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  margin: 0 -4px;
  padding: 0 4px 6px;
  scroll-snap-type: y proximity;
}
.ib-sc.more-up {
  mask-image: linear-gradient(to bottom, transparent 0, #000 14px);
}
.ib-sc.more-dn {
  mask-image: linear-gradient(to top, transparent 0, #000 16px);
}
.ib-sc.more-up.more-dn {
  mask-image: linear-gradient(to bottom, transparent 0, #000 14px, #000 calc(100% - 16px), transparent 100%);
}
</style>
