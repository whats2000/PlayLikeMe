<script setup lang="ts">
// An incident mark's picture: only the head and the tail of the span it stands for, with an
// ellipsis and the number of steps between (not clickable). The head has a green bottom edge, the
// tail a red one, as the incident report's strip has. Shown in the chip's hover card and in 預覽.
// The head is the last recognised step's own frame when the run kept it as the screen turned
// unknown (the incident's story names it), else the frame its step shows on the timeline.
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { frameUrl } from '../api/client'
import type { Span } from '../domain/markTarget'
import { useAgent } from '../stores/agent'
import { useRun } from '../stores/run'

const props = defineProps<{ span: Span; tail: string; size: 'card' | 'pv' }>()
const { t } = useI18n()
const run = useRun()
const agent = useAgent()
const aspect = computed(() => `${run.doc?.scenario.viewport?.[0] ?? 16} / ${run.doc?.scenario.viewport?.[1] ?? 9}`)
const head = computed(() => {
  const st = agent.story
  const own = st && st.id === props.span.incident ? st.steps[0]?.frame : null
  return own ?? props.span.head
})
</script>

<template>
  <div class="sp" :class="size" :style="{ '--sp-aspect': aspect }" data-span>
    <figure class="sp-col sp-end" data-end="head">
      <span class="sp-pic ok"><img v-if="head" :src="frameUrl(head, 160)" alt="" /><i class="sp-n">#{{ props.span.from }}</i></span>
      <figcaption>{{ t('mk.spanHead') }}</figcaption>
    </figure>
    <div class="sp-col sp-mid" data-mid aria-hidden="true">
      <span class="sp-dots">…</span>
      <span class="sp-cap" data-gap>{{ t('mk.spanGap', { n: props.span.gap }, props.span.gap) }}</span>
    </div>
    <figure class="sp-col sp-end" data-end="tail">
      <span class="sp-pic bad"><img :src="frameUrl(props.tail, 160)" alt="" /><i class="sp-n">#{{ props.span.to }}</i></span>
      <figcaption>{{ t('mk.spanTail') }}</figcaption>
    </figure>
  </div>
</template>

<style scoped>
.sp {
  --sp-h: 44px;
  display: flex;
  align-items: flex-start;
  justify-content: center;
  gap: 8px;
  min-width: 0;
}
.sp.pv {
  --sp-h: 56px;
}
.sp-col {
  margin: 0;
  display: flex;
  flex: none;
  flex-direction: column;
  align-items: center;
  gap: 2px;
}
.sp-pic {
  position: relative;
  display: block;
  height: var(--sp-h);
  aspect-ratio: var(--sp-aspect);
  /* a portrait game's frame is narrower than its step number (#123456): the frame then sits whole
     in the middle, and the number stays readable */
  min-width: 52px;
  overflow: hidden;
  border-radius: 4px;
  background: var(--track);
  outline: 1px solid var(--border);
  outline-offset: -1px;
}
.sp-pic img {
  display: block;
  width: 100%;
  height: 100%;
  max-width: none;
  border: 0;
  border-radius: 0;
  object-fit: contain;
}
/* the state bar: green where the run last knew the screen, red where it gave up */
.sp-pic::after {
  content: '';
  position: absolute;
  inset: auto 0 0;
  height: 3px;
  background: var(--bar);
}
.sp-pic.ok {
  --bar: var(--ok);
}
.sp-pic.bad {
  --bar: var(--danger);
}
.sp-n {
  position: absolute;
  left: 2px;
  bottom: 5px;
  padding: 0 3px;
  border-radius: 3px;
  font-size: 9.5px;
  font-style: normal;
  line-height: 13px;
  font-variant-numeric: tabular-nums;
  color: #fff;
  background: rgb(0 0 0 / 0.55);
}
.sp-col figcaption,
.sp-cap {
  font-size: 11px;
  line-height: 1.3;
  color: var(--muted);
  white-space: nowrap;
}
/* the middle: an ellipsis level with the pictures, the steps it stands for under it */
.sp-mid {
  min-width: 44px;
  cursor: default;
}
.sp-dots {
  display: grid;
  place-items: center;
  height: var(--sp-h);
  font-size: 18px;
  line-height: 1;
  letter-spacing: 1px;
  color: var(--muted);
}
</style>
