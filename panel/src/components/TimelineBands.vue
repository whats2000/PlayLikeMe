<script setup lang="ts">
// The drawn layer of the timeline: bands, state-change lines and incident ticks. Its props
// change only when the run does, so hovering and scrubbing (which re-render the parent's
// playhead, hover line and tip) never re-render the bands.
import type { Band } from '../domain/timelineBands'

defineProps<{
  bands: Band[]
  /** track fractions, `N + 1` of them (see `positions`) */
  pos: Float64Array
  /** where the state changes, as track fractions, and how far the line is inset */
  changes: { x: number; inset: number }[]
  /** step indexes of incidents */
  ticks: number[]
  /** state id -> hue */
  hues: Map<string, number>
}>()

const KEPT = { y: 6, h: 12 }
const THIN = { y: 10, h: 4 }
const pct = (f: number) => `${f * 100}%`
</script>

<template>
  <div class="tl-layer" aria-hidden="true">
    <svg class="tl-svg">
      <template v-for="b in bands" :key="b.from">
        <g v-if="b.frame === 'none'" class="tl-band" data-frame="none" :data-dim="b.dim || undefined">
          <line :x1="pct(pos[b.from])" :x2="pct(pos[b.to + 1])" :y1="THIN.y + 0.5" :y2="THIN.y + 0.5" />
          <line
            :x1="pct(pos[b.from])"
            :x2="pct(pos[b.to + 1])"
            :y1="THIN.y + THIN.h - 0.5"
            :y2="THIN.y + THIN.h - 0.5"
          />
        </g>
        <rect
          v-else
          class="tl-band"
          :data-frame="b.frame"
          :data-dim="b.dim || undefined"
          :x="pct(pos[b.from])"
          :width="pct(pos[b.to + 1] - pos[b.from])"
          :y="b.frame === 'kept' ? KEPT.y : THIN.y"
          :height="b.frame === 'kept' ? KEPT.h : THIN.h"
          :style="{
            fill:
              b.state == null
                ? 'var(--warn)'
                : hues.has(b.state)
                  ? `hsl(${hues.get(b.state)} var(--state-s) var(--state-l))`
                  : 'var(--border-strong)',
          }"
        />
      </template>
      <rect
        v-for="(c, k) in changes"
        :key="k"
        class="tl-change"
        :x="pct(c.x)"
        :y="c.inset"
        width="1"
        :height="24 - 2 * c.inset"
      />
    </svg>
    <i
      v-for="j in ticks"
      :key="j"
      class="tl-tick"
      :style="{ left: pct((pos[j] + pos[j + 1]) / 2) }"
    />
  </div>
</template>

<style scoped>
.tl-layer {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
.tl-svg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  overflow: hidden;
  border-radius: 4px;
}
.tl-band {
  transition: opacity var(--motion) var(--ease);
}
/* never had a frame: no fill, no state colour, a dashed grey line above and below */
.tl-band[data-frame='none'] line {
  stroke: var(--muted);
  stroke-width: 1;
  stroke-dasharray: 3 3;
}
/* the log filter dims what it rejects (thin stretches less, or they would vanish) */
.tl-band[data-dim][data-frame='kept'] {
  opacity: 0.16;
}
.tl-band[data-dim]:not([data-frame='kept']) {
  opacity: 0.32;
}
.tl-change {
  fill: var(--fg);
}
.tl-tick {
  position: absolute;
  top: 0;
  width: 3px;
  height: 9px;
  margin-left: -1.5px;
  border-radius: 1px;
  background: var(--danger);
}
</style>
