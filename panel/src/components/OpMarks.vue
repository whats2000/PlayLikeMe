<script setup lang="ts">
// What a step did, drawn on its frame inside an <svg> in the frame's own pixels. A mark keeps its
// size on screen whatever the zoom. Solid: sent; dashed: an Observe run only suggests it.
import { useI18n } from 'vue-i18n'
import type { OpPlay } from '../composables/useOpPlay'
import { vTooltip } from '../directives/tooltip'
import { opTip, type Op, type OpPoint } from '../domain/ops'

const props = defineProps<{
  ops: readonly Op[]
  play: OpPlay
  /** frame pixels in one screen pixel */
  k: number
  /** the frame's width, in its pixels */
  width: number
}>()
const { t } = useI18n()

/** screen-sized drawing at a place on the frame */
const on = (p: OpPoint, more = '') => `translate(${p[0]} ${p[1]}) ${more} scale(${props.k})`
const ARROW = 8
/** the drag's line, short of the arrow's point, and the arrow's turn */
function line(o: Op): { x: number; y: number; turn: string } {
  const [ax, ay] = o.at!
  const [bx, by] = o.to!
  const len = Math.hypot(bx - ax, by - ay) || 1
  const part = Math.max(0, len - ARROW * props.k) / len
  return { x: ax + (bx - ax) * part, y: ay + (by - ay) * part, turn: `rotate(${(Math.atan2(by - ay, bx - ax) * 180) / Math.PI})` }
}
const travel = (o: Op) => ({ '--dx': `${o.to![0] - o.at![0]}px`, '--dy': `${o.to![1] - o.at![1]}px` })
/** the wheel's count goes to its left where the frame ends */
const countX = (o: Op) => (o.at![0] + 52 * props.k > props.width ? -44 : 12)
</script>

<template>
  <g class="ops" :class="{ picked: play.picked, hid: !play.shown }">
    <template v-for="o in ops" :key="o.key">
      <g v-if="o.at" v-tooltip.top="{ value: opTip(o, t), showDelay: 150 }" class="op" :class="[o.kind, o.how, { lit: play.lit(o), play: play.moves(o) }]" :data-op="o.key">
        <template v-if="o.kind === 'drag' && o.to">
          <line class="case" :x1="o.at[0]" :y1="o.at[1]" :x2="line(o).x" :y2="line(o).y" />
          <line class="ink" :x1="o.at[0]" :y1="o.at[1]" :x2="line(o).x" :y2="line(o).y" />
          <g :transform="on(o.to, line(o).turn)"><path class="dot" d="M0 0L-11 -6.5L-11 6.5Z" /></g>
          <g :transform="on(o.at)"><circle class="dot" r="4.5" /></g>
          <g class="go" :style="travel(o)"><g :transform="on(o.at)"><circle class="rider" r="8" /></g></g>
        </template>
        <g v-else-if="o.kind === 'click'" :transform="on(o.at)">
          <circle class="hit" r="14" />
          <circle class="case" r="9" />
          <circle class="ink" r="9" />
          <circle class="dot" r="3.5" />
          <circle class="rip" r="9" />
        </g>
        <g v-else :transform="on(o.at)">
          <rect class="case" x="-8" y="-12" width="16" height="24" rx="8" />
          <rect class="ink body" x="-8" y="-12" width="16" height="24" rx="8" />
          <line class="roll" y1="-7" y2="-2" :style="{ '--dy': o.notches > 0 ? '7px' : '-4px' }" />
          <g :transform="`translate(${countX(o)} -9)`"><rect class="pill" width="32" height="18" rx="9" /><text x="16" y="13">{{ o.notches > 0 ? '↓' : '↑' }} {{ Math.abs(o.notches) }}</text></g>
        </g>
        <g v-if="o.n" class="num" :transform="on(o.at)"><g transform="translate(-13 13)"><circle class="pill" r="7.5" /><text y="3.6">{{ o.n }}</text></g></g>
      </g>
    </template>
  </g>
</template>

<style scoped>
.ops {
  transition: opacity var(--motion) var(--ease);
}
.ops.hid {
  opacity: 0;
}
/* the others come back slowly: the end of a replay is not a jump */
.op {
  pointer-events: all;
  transition: opacity calc(var(--motion) * 4) ease-in-out;
}
.picked .op {
  transition: opacity var(--motion) var(--ease);
}
.picked .op:not(.lit) {
  opacity: 0.25;
}
.ops.hid .op {
  pointer-events: none;
}
.hit {
  fill: transparent;
}
/* a pale casing under the ink: it reads on any picture */
.case {
  fill: none;
  stroke: #fff;
  stroke-opacity: 0.9;
  stroke-width: 5.5;
  stroke-linecap: round;
  vector-effect: non-scaling-stroke;
}
.ink {
  fill: none;
  stroke: var(--op);
  stroke-width: 2.5;
  stroke-linecap: round;
  vector-effect: non-scaling-stroke;
}
.ink.body {
  fill: #fff;
}
.dot,
.pill {
  fill: var(--op);
  stroke: #fff;
  stroke-width: 1.3;
}
.op text {
  fill: #fff;
  font: 700 11px/1 ui-monospace, SFMono-Regular, Consolas, monospace;
  text-anchor: middle;
}
.num text {
  font-size: 10px;
}
.roll {
  stroke: var(--op);
  stroke-width: 3;
  stroke-linecap: round;
}
/* a suggestion: dashed and hollow */
.would .ink {
  stroke-dasharray: 4 4;
  stroke-linecap: butt;
}
.would .dot,
.would .pill {
  fill: #fff;
  stroke: var(--op);
  stroke-width: 1.8;
}
.would text {
  fill: var(--op);
}
/* the motion, once: a ripple, a dot along the line, the wheel turning */
.rip,
.rider {
  fill: none;
  stroke: var(--op);
  stroke-width: 2.5;
  opacity: 0;
}
.rider {
  fill: color-mix(in srgb, var(--op) 35%, transparent);
  stroke: #fff;
}
.play .rip {
  animation: op-ripple 520ms ease-out;
}
.play .go {
  animation: op-travel 800ms cubic-bezier(0.45, 0, 0.3, 1);
}
.play .rider {
  animation: op-ride 800ms linear;
}
.play .roll {
  animation: op-roll 260ms ease-in-out 2;
}
@keyframes op-ripple {
  from { transform: scale(0.5); opacity: 1; }
  to { transform: scale(2.8); opacity: 0; }
}
@keyframes op-travel {
  from { transform: translate(0, 0); }
  to { transform: translate(var(--dx), var(--dy)); }
}
@keyframes op-ride {
  0%, 100% { opacity: 0; }
  12%, 80% { opacity: 1; }
}
@keyframes op-roll {
  from { transform: translateY(0); opacity: 1; }
  to { transform: translateY(var(--dy)); opacity: 0.2; }
}
</style>
