<script setup lang="ts">
// The drawn layer of the timeline: bands, state-change lines and incident ticks. Its props
// change only when the run (or the log filter) does, so hovering and scrubbing (which re-render the parent's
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
  /** the ticks whose incidents have all recovered: green, not red */
  recovered: number[]
  /** state id -> hue */
  hues: Map<string, number>
  /** the log filter: which steps it keeps (null: no filter). Kept stretches rise, dropped ticks dim. */
  match?: ((i: number) => boolean) | null
}>()

const KEPT = { y: 6, h: 12 }
const THIN = { y: 10, h: 4 }
const pct = (f: number) => `${f * 100}%`
</script>

<template>
  <div class="tl-layer" aria-hidden="true">
    <svg class="tl-svg" :class="{ filtering: !!match }">
      <template v-for="b in bands" :key="b.from">
        <g
          v-if="b.frame === 'none'"
          class="tl-band"
          data-frame="none"
          :data-dim="b.dim || undefined"
          :data-hit="(match && !b.dim) || undefined"
        >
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
          :data-kind="b.kind"
          :data-dim="b.dim || undefined"
          :data-hit="(match && !b.dim) || undefined"
          :x="pct(pos[b.from])"
          :width="pct(pos[b.to + 1] - pos[b.from])"
          :y="b.frame === 'kept' ? KEPT.y : THIN.y"
          :height="b.frame === 'kept' ? KEPT.h : THIN.h"
          :style="{
            // a wait grey, transit faint, an unknown screen amber, a state its own hue
            fill:
              b.kind === 'wait'
                ? 'var(--border-strong)'
                : b.kind === 'transit'
                  ? 'var(--faint)'
                  : b.state == null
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
    <!-- a line where each incident happened (Timeline takes a press on or beside it to that step) -->
    <i
      v-for="j in ticks"
      :key="j"
      class="tl-tick"
      :data-ok="recovered.includes(j) || undefined"
      :data-dim="(match && !match(j)) || undefined"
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
  transition:
    opacity var(--motion) var(--ease),
    y var(--motion) var(--ease),
    height var(--motion) var(--ease);
}
.tl-band line {
  transition: transform var(--motion) var(--ease);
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
/* and raises what it keeps: thick 12 -> 18 px, thin and hollow 4 -> 8 px, about the same middle */
rect.tl-band[data-hit][data-frame='kept'] {
  y: 3px;
  height: 18px;
}
rect.tl-band[data-hit]:not([data-frame='kept']) {
  y: 8px;
  height: 8px;
}
.tl-band[data-hit] line:first-child {
  transform: translateY(-2px);
}
.tl-band[data-hit] line:last-child {
  transform: translateY(2px);
}
.tl-change {
  fill: var(--fg);
  transition: opacity var(--motion) var(--ease);
}
.tl-svg.filtering .tl-change {
  opacity: 0.35;
}
.tl-tick {
  position: absolute;
  /* over the cursor, so both show when it stands here */
  z-index: 1;
  top: 0;
  bottom: 0;
  width: 10px;
  margin-left: -5px;
  background: var(--danger);
  /* a 2 px line with a small arrow pointing in at each end, in the room above and below the band */
  clip-path: polygon(0 0, 100% 0, 6px 6px, 6px calc(100% - 6px), 100% 100%, 0 100%, 4px calc(100% - 6px), 4px 6px);
  transition: opacity var(--motion) var(--ease);
}
/* the run went on from it later */
.tl-tick[data-ok] {
  background: var(--ok);
}
.tl-tick[data-dim] {
  opacity: 0.16;
}
</style>
