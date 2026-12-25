<script setup lang="ts">
// How much of a run the log and the timeline show. The same menu as the panel's settings.
import Button from 'primevue/button'
import Menu from 'primevue/menu'
import { computed, nextTick, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { vTooltip } from '../directives/tooltip'
import { lengthName, RANGES } from '../domain/stretch'
import { useRun } from '../stores/run'

const { t } = useI18n()
const run = useRun()
const name = (ms: number) => lengthName(t, ms)

const btn = ref<{ $el: HTMLElement } | null>(null)
const menu = ref<InstanceType<typeof Menu> | null>(null)
const open = ref(false)
function pick(m: number): void {
  run.setRange(m)
  void nextTick(() => btn.value?.$el.focus({ preventScroll: true }))
}
const model = computed(() => [{ label: t('range.title'), items: RANGES.map((m) => ({ label: name(m * 60_000), checked: run.rangeMs === m * 60_000, command: () => pick(m) })) }])
const pt = {
  item: ({ context }: { context: { item?: { checked?: boolean } } }) => ({ role: 'menuitemradio', 'aria-checked': String(!!context.item?.checked) }),
}
</script>

<template>
  <Button
    ref="btn"
    v-tooltip.top="open ? undefined : t('range.tip')"
    class="rg"
    variant="text"
    severity="secondary"
    size="small"
    aria-haspopup="menu"
    :aria-expanded="open"
    :aria-label="`${t('range.title')} ${name(run.rangeMs)}`"
    data-testid="range"
    @click="menu?.toggle($event, btn!.$el)"
  >
    <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M1.8 3.5v9M14.2 3.5v9M4.3 8h7.4M6.3 6l-2 2 2 2M9.7 6l2 2-2 2" /></svg>
    <span>{{ name(run.rangeMs) }}</span>
  </Button>
  <Menu ref="menu" class="sm-menu" :model="model" :pt="pt" popup @show="open = true" @hide="open = false">
    <template #submenulabel="{ item }">
      <span class="sm-head">{{ item.label }}</span>
    </template>
    <template #item="{ item, props: p }">
      <a v-bind="p.action" class="sm-item">
        <span class="sm-label">{{ item.label }}</span>
        <span v-if="item.checked" class="sm-check" aria-hidden="true">✓</span>
      </a>
    </template>
  </Menu>
</template>

<style scoped>
.rg {
  flex: none;
  height: 28px;
  padding: 0 7px;
  gap: 5px;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.rg svg {
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.4;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.rg[aria-expanded='true'],
.rg[aria-expanded='true']:not(:disabled):hover {
  color: var(--fg);
  background: color-mix(in srgb, var(--fg) 10%, transparent);
}
</style>
