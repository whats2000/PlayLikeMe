<script setup lang="ts">
// The event log's button, at the left end of the timeline. Its count lights on warnings and
// errors (red with an error, yellow with warnings only); filtering turns it blue and underlined,
// closed or open. F8 / Shift+F8 go between the steps the filter keeps from anywhere.
import Button from 'primevue/button'
import { onKeyStroke } from '@vueuse/core'
import { computed, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { vTooltip } from '../directives/tooltip'
import { isOn } from '../domain/escStack'
import { takenHere } from '../domain/takenHere'
import { useLog } from '../stores/log'
import { LOG_ICONS } from './logIcons'

const { t } = useI18n()
const log = useLog()

const warn = computed(() => log.count.warn + log.count.error)
const tip = computed(() => (log.active ? t('log.tipFiltered') : warn.value ? t('log.tipWarn', { w: warn.value }) : t('log.tip')))

/** A menu, a dialog or a popover that has the focus keeps its keys to itself. Only the focus
 * counts: a box that floats beside the work (the agent's composer holding words stays open while
 * the author works on the canvas) does not take F8 from the rest of the panel, as in the approved
 * design, where F8 is left alone only when the focus is inside the popover. */
const BUSY = '[role="menu"], [role="menubar"], [role="dialog"], [role="alertdialog"], .p-popover'

function onKey(e: KeyboardEvent): void {
  if (takenHere(e) || e.ctrlKey || e.metaKey || e.altKey || !log.active) return
  if (document.activeElement?.closest?.(BUSY) || isOn('marking')) return
  e.preventDefault()
  log.jump(e.shiftKey ? -1 : 1)
}
// bound at mount, so the window's keys reach the handlers in the order they mounted
onMounted(() => onKeyStroke('F8', onKey))
</script>

<template>
  <Button
    v-tooltip.top="tip"
    class="tl-log"
    :class="{ filtered: log.active }"
    variant="text"
    severity="secondary"
    size="small"
    :aria-label="t('log.button')"
    :aria-pressed="log.open"
    data-log-button
    @click="log.toggle()"
  >
    <svg viewBox="0 0 16 16" aria-hidden="true"><path v-for="d in LOG_ICONS.list" :key="d" :d="d" /></svg>
    <span v-if="warn" class="badge" :class="log.count.error ? 'hot' : 'warm'" aria-hidden="true">{{ warn }}</span>
  </Button>
</template>

<style scoped>
.tl-log {
  position: relative;
  flex: none;
  width: 28px;
  height: 28px;
  padding: 0;
  overflow: visible;
}
.tl-log svg {
  width: 16px;
  height: 16px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.4;
  stroke-linecap: round;
  stroke-linejoin: round;
}
/* open: pressed, as the inspector toggle is when on */
.tl-log[aria-pressed='true'],
.tl-log[aria-pressed='true']:not(:disabled):hover {
  background: color-mix(in srgb, var(--fg) 10%, transparent);
}
.tl-log.filtered {
  color: var(--accent);
}
.tl-log.filtered::after {
  content: '';
  position: absolute;
  left: 6px;
  right: 6px;
  bottom: 2px;
  height: 2px;
  border-radius: 1px;
  background: var(--accent);
}
.badge {
  position: absolute;
  right: 0;
  top: 1px;
  min-width: 14px;
  height: 14px;
  box-sizing: border-box;
  border-radius: 7px;
  padding: 0 3px;
  font-size: 9.5px;
  line-height: 14px;
  text-align: center;
  color: #fff;
  pointer-events: none;
}
.badge.hot {
  background: var(--danger);
}
.badge.warm {
  background: var(--warn);
}
</style>
