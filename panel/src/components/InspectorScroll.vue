<script setup lang="ts">
// The inspector's scrolling part (under the frame): a soft edge says there is more above or below.
import { nextTick, onBeforeUnmount, onMounted, onUpdated, ref } from 'vue'

const el = ref<HTMLDivElement | null>(null)
const up = ref(false)
const down = ref(false)

function cue(): void {
  const e = el.value
  if (!e) return
  up.value = e.scrollTop > 1
  down.value = e.scrollTop + e.clientHeight < e.scrollHeight - 1
}
let ro: ResizeObserver | undefined
onMounted(() => {
  cue()
  if (typeof ResizeObserver !== 'undefined' && el.value) {
    ro = new ResizeObserver(cue)
    ro.observe(el.value)
    for (const c of Array.from(el.value.children)) ro.observe(c)
  }
})
onUpdated(() => void nextTick(cue))
onBeforeUnmount(() => ro?.disconnect())
defineExpose({ el, cue })
</script>

<template>
  <div ref="el" class="ib-sc" :class="{ 'more-up': up, 'more-dn': down }" @scroll.passive="cue" @transitionend="cue">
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
