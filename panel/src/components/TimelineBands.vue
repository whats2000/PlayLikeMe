<script setup lang="ts">
// The drawn layer of the timeline: bands, state-change lines and incident ticks. Its props
// change only when the run (or the log filter) does, so hovering and scrubbing (which re-render the parent's
// playhead, hover line and tip) never re-render the bands.
import type { Band } from '../domain/timelineBands'
import { markAt } from '../domain/timelineBands'
import type { UiStep } from '../api/contract'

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
  /** step indexes of warnings */
  warns: number[]
  steps: readonly UiStep[]
  /** the word on a stretch the run stood still for, where there is room */
  still: string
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
            // a wait grey, transit the grey nearest the page, an unknown screen amber, a state its own hue
            fill:
              b.kind === 'wait'
                ? 'var(--border-strong)'
                : b.kind === 'transit'
                  ? 'var(--border)'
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
    <template v-for="b in bands" :key="`s${b.from}`">
      <span v-if="b.kind === 'wait' && pos[b.to + 1] - pos[b.from] > 0.1" class="tl-still" :style="{ left: pct(pos[b.from]), width: pct(pos[b.to + 1] - pos[b.from]) }">{{ still }}</span>
    </template>
    <i
      v-for="j in warns"
      :key="`w${j}`"
      class="tl-warn"
      :data-dim="(match && !match(j)) || undefined"
      :style="{ left: pct(markAt(pos, j, steps)) }"
    />
    <!-- a line where each incident happened (Timeline takes a press on or beside it to that step) -->
    <i
      v-for="j in ticks"
      :key="j"
      class="tl-tick"
      :data-ok="recovered.includes(j) || undefined"
      :data-dim="(match && !match(j)) || undefined"
      :style="{ left: pct(markAt(pos, j, steps)) }"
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
  /* its 24 px about the middle of the track, also where that is lower */
  top: calc(50% - 12px);
  left: 0;
  width: 100%;
  height: 24px;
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
/* a seam in the page's own colour: it parts two stretches without reading as a mark or as the
   cursor (which is the text colour) */
.tl-change {
  fill: var(--bg);
  transition: opacity var(--motion) var(--ease);
}
.tl-svg.filtering .tl-change {
  opacity: 0.35;
}
.tl-still {
  position: absolute;
  top: 0;
  bottom: 0;
  display: grid;
  place-items: center;
  font-size: 11px;
  line-height: 1;
  color: var(--muted);
  overflow: hidden;
  transition: opacity var(--motion) var(--ease);
}
.tl-tick {
  position: absolute;
  /* over the cursor, so both show when it stands here */
  z-index: 1;
  top: 0;
  bottom: 0;
  width: 2px;
  margin-left: -1px;
  background: var(--danger);
  /* in full under the pointer (Timeline's `.tl-hot`) */
  opacity: 0.65;
  transition: opacity var(--motion) var(--ease);
}
/* the run went on from it later */
.tl-tick[data-ok] {
  background: var(--ok);
}
/* a warning: a triangle, as on the overview */
.tl-warn {
  position: absolute;
  z-index: 1;
  top: 0;
  width: 6px;
  height: 5px;
  margin-left: -3px;
  background: var(--warn);
  opacity: 0.65;
  clip-path: polygon(0 0, 100% 0, 50% 100%);
  transition: opacity var(--motion) var(--ease);
}
.tl-warn[data-dim],
.tl-tick[data-dim] {
  opacity: 0.16;
}
</style>
