<script setup lang="ts">
// A fired event's actions, one by one: pointing at one lights its mark on the frame and plays it.
import { onBeforeUnmount } from 'vue'
import { useI18n } from 'vue-i18n'
import { vTooltip } from '../directives/tooltip'
import { opWords, type Op } from '../domain/ops'
import { useInspector } from '../stores/inspector'

defineProps<{
  ops: readonly Op[]
  /** every action of the event with its parameters: the label's tooltip */
  tip: string
}>()
const { t } = useI18n()
const ins = useInspector()
const leave = (o: Op) => {
  if (ins.opHot === o.key) ins.opHot = null
}
onBeforeUnmount(() => (ins.opHot = null))
</script>

<template>
  <div class="act op-chips">
    <span v-tooltip.left="{ value: tip, showDelay: 300 }" class="q">{{ t(ops[0].how === 'would' ? 'op.would' : 'insp.acts') }}</span>
    <button
      v-for="o in ops"
      :key="o.key"
      type="button"
      class="op-chip"
      :class="{ on: ins.opHot === o.key }"
      :data-chip="o.key"
      @mouseenter="ins.opHot = o.key"
      @mouseleave="leave(o)"
      @focus="ins.opHot = o.key"
      @blur="leave(o)"
    ><b v-if="o.n">{{ o.n }}</b>{{ opWords(o, t) }}</button>
    <span v-if="ops[0].how === 'guess'" v-tooltip.top="t('op.guessTip')" class="op-guess" tabindex="0">{{ t('op.guess') }}</span>
  </div>
</template>

<style scoped>
.act.op-chips {
  flex-wrap: wrap;
  gap: 2px 4px;
  white-space: normal;
}
.op-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 24px;
  padding: 0 6px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--fg);
  font: 11.5px/1 ui-monospace, SFMono-Regular, Consolas, monospace;
  cursor: default;
  transition: background-color var(--motion) var(--ease);
}
.op-chip.on {
  background: color-mix(in srgb, var(--accent) 16%, transparent);
}
.op-chip:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
.op-chip b {
  color: var(--accent);
}
.op-guess {
  padding: 0 6px;
  border-radius: 8px;
  background: color-mix(in srgb, var(--fg) 9%, transparent);
  color: var(--muted);
  font-size: 11px;
  line-height: 16px;
}
</style>
