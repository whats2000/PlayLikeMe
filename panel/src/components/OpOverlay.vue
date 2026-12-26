<script setup lang="ts">
// The corners of a step's frame. Upper left: the keys it pressed (they have no place on the frame),
// or, when no mark shows, why: it did nothing, its marks are hidden, or where it acted was not
// recorded. Upper right: play it again and the marks' switch (not there without marks), then the
// parent's own tools (slot). The words and the tools look alike and show together, while the
// pointer or the keyboard is on the frame: the parent sets --tools.
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { OpPlay } from '../composables/useOpPlay'
import { vTooltip } from '../directives/tooltip'
import { opTip, type Op } from '../domain/ops'
import { useInspector } from '../stores/inspector'

const props = defineProps<{
  ops: readonly Op[]
  play: OpPlay
  /** the step is known to have done nothing */
  idle?: boolean
  /** it acted, and where is not known */
  lost?: boolean
  /** the tools go to the lower right: something is drawn under their usual place */
  low?: boolean
}>()
const { t } = useI18n()
const ins = useInspector()
const keys = computed(() => props.ops.filter((o) => o.kind === 'key'))
const says = computed(() => (props.idle ? 'none' : props.ops.length ? (props.play.shown ? null : 'hidden') : props.lost ? 'lost' : null))
</script>

<template>
  <div v-if="keys.length" class="op-keys" :class="{ hid: !play.shown, picked: play.picked }">
    <span v-for="o in keys" :key="o.key" v-tooltip.bottom="{ value: opTip(o, t), showDelay: 150 }" class="cap" :class="[o.how, { lit: play.lit(o), play: play.moves(o) }]" :data-op="o.key">
      <i v-if="o.n">{{ o.n }}</i>{{ o.press }}
    </span>
  </div>
  <Transition name="op-says" mode="out-in">
    <span v-if="says" :key="says" class="op-says" :data-says="says">{{ t(`op.${says}`) }}</span>
  </Transition>
  <div class="op-tools" :class="{ low }">
    <div v-if="ops.length" class="op-pair">
      <button v-tooltip.bottom="t('op.replay')" type="button" data-a="op-replay" :aria-label="t('op.replay')" @click.stop="play.replay()">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8M3 3v5h5" /></svg>
      </button>
      <i aria-hidden="true" />
      <button v-tooltip.bottom="t(ins.opsOn ? 'op.hide' : 'op.show')" type="button" data-a="op-toggle" :aria-pressed="ins.opsOn" :aria-label="t('op.marks')" @click.stop="ins.opsOn = !ins.opsOn">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M22 14a8 8 0 0 1-8 8M18 11v-1a2 2 0 0 0-4 0M14 10V9a2 2 0 0 0-4 0v1M10 9.5V4a2 2 0 0 0-4 0v10M18 11a2 2 0 1 1 4 0v3a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15" />
          <path class="cut gap" d="M3 3l18 18" /><path class="cut" d="M3 3l18 18" />
        </svg>
      </button>
    </div>
    <slot />
  </div>
</template>

<style scoped>
.op-keys {
  position: absolute;
  left: 6px;
  top: 6px;
  z-index: 1;
  display: flex;
  gap: 4px;
  transition: opacity var(--motion) var(--ease);
}
.op-keys.hid {
  opacity: 0;
  pointer-events: none;
}
.cap {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 22px;
  padding: 0 7px;
  border: 2px solid var(--op);
  border-radius: 5px;
  background: #fff;
  color: var(--op);
  font: 700 11px/1 ui-monospace, SFMono-Regular, Consolas, monospace;
  box-shadow: 0 2px 0 var(--op);
  cursor: default;
  transition: opacity calc(var(--motion) * 4) ease-in-out;
}
.picked .cap {
  transition: opacity var(--motion) var(--ease);
}
.picked .cap:not(.lit) {
  opacity: 0.25;
}
.cap i {
  display: grid;
  place-items: center;
  width: 14px;
  height: 14px;
  margin-left: -3px;
  border-radius: 50%;
  background: var(--op);
  color: #fff;
  font-style: normal;
  font-size: 10px;
}
.cap.would {
  border-style: dashed;
  box-shadow: none;
}
.cap.would i {
  background: #fff;
  color: var(--op);
  box-shadow: inset 0 0 0 1.5px var(--op);
}
.cap.play {
  animation: op-press 520ms ease-in-out;
}
@keyframes op-press {
  0%, 100% { transform: none; }
  40% { transform: translateY(3px) scale(0.94); box-shadow: 0 0 0 4px color-mix(in srgb, var(--op) 30%, transparent); }
}
/* a box like the tools' beside it, and there when they are */
.op-says {
  position: absolute;
  left: 4px;
  top: 4px;
  z-index: 2;
  height: 28px;
  max-width: calc(100% - 146px);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding: 0 8px;
  border-radius: 6px;
  font-size: 11.5px;
  line-height: 28px;
  color: var(--muted);
  background: color-mix(in srgb, var(--side) 85%, transparent);
  opacity: var(--tools, 0);
  transition: opacity var(--motion) var(--ease);
  pointer-events: none;
}
.op-says-enter-from,
.op-says-leave-to {
  opacity: 0;
}
.op-tools {
  position: absolute;
  right: 4px;
  top: 4px;
  z-index: 2;
  display: flex;
  gap: 6px;
}
.op-tools.low {
  top: auto;
  bottom: 4px;
}
.op-pair {
  display: flex;
  align-items: center;
  border-radius: 6px;
  background: color-mix(in srgb, var(--side) 85%, transparent);
  opacity: var(--tools, 0);
  transition: opacity var(--motion) var(--ease);
}
.op-pair > i {
  width: 1px;
  height: 16px;
  background: var(--border-strong);
}
.op-pair button {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  color: var(--muted);
  background: transparent;
  cursor: pointer;
  transition: color var(--motion) var(--ease);
}
.op-pair button:hover {
  color: var(--fg);
  background: color-mix(in srgb, var(--fg) 8%, var(--side));
}
.op-pair button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
.op-pair button[aria-pressed='true'] {
  color: var(--accent);
}
.op-pair svg {
  width: 16px;
  height: 16px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.cut {
  stroke-dasharray: 26;
  stroke-dashoffset: 28;
  transition: stroke-dashoffset var(--motion) var(--ease);
}
/* keeps the slash clear of the finger's lines */
.cut.gap {
  stroke: var(--side);
  stroke-width: 6;
}
[aria-pressed='false'] .cut {
  stroke-dashoffset: 0;
}
</style>
