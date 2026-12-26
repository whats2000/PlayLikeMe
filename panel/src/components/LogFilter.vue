<script setup lang="ts">
// The event log's header: the filter box, the match count and the way between matches while
// filtering, the level switches and the close button.
import Button from 'primevue/button'
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { vTooltip } from '../directives/tooltip'
import type { LogLevel } from '../domain/logLines'
import { LEVELS, useLog } from '../stores/log'
import { LOG_ICONS, type LogIcon } from './logIcons'
import RangeMenu from './RangeMenu.vue'

defineProps<{ /** the rows in view of all rows, and the lines */ count: string; /** what the count means */ countTip?: string }>()
const emit = defineEmits<{ close: []; down: [] }>()
const { t } = useI18n()
const log = useLog()
const input = ref<HTMLInputElement | null>(null)

const ICON: Record<LogLevel, LogIcon> = { error: 'error', warn: 'alert', info: 'info' }
const matched = computed(() => log.shownCount)

function levelTip(l: LogLevel): string {
  const name = t(`log.level.${l}`)
  return t(log.off.includes(l) ? 'log.levelShow' : 'log.levelHide', { l: name, n: log.count[l] })
}

/** Esc here clears the filter, the words first, then the levels; with nothing left to clear it
 * closes the log. It never reaches the inspector or the selection. */
function onKey(e: KeyboardEvent): void {
  if (e.key === 'Escape') {
    e.preventDefault()
    e.stopPropagation()
    if (!log.clearStep()) emit('close')
  } else if (e.key === 'ArrowDown') {
    e.preventDefault()
    emit('down')
  }
}

function clearText(): void {
  log.text = ''
  input.value?.focus({ preventScroll: true })
}

defineExpose({ focus: () => input.value?.focus({ preventScroll: true }) })
</script>

<template>
  <div class="evf">
    <label v-tooltip.top="t('log.filterTip')" class="evf-box">
      <svg class="evf-ic" viewBox="0 0 16 16" aria-hidden="true"><path v-for="d in LOG_ICONS.search" :key="d" :d="d" /></svg>
      <input
        ref="input"
        v-model="log.text"
        type="text"
        spellcheck="false"
        autocomplete="off"
        :placeholder="t('log.filter')"
        :aria-label="t('log.filterTip')"
        @keydown="onKey"
      />
      <Button
        v-if="log.text"
        v-tooltip.top="t('log.clear') + ' · Esc'"
        class="evf-btn"
        variant="text"
        severity="secondary"
        size="small"
        :aria-label="t('log.clear')"
        @click="clearText"
      >
        <svg class="evf-ic" viewBox="0 0 16 16" aria-hidden="true"><path v-for="d in LOG_ICONS.x" :key="d" :d="d" /></svg>
      </Button>
    </label>
    <span v-tooltip.top="countTip" class="evf-count" data-testid="log-count" :tabindex="countTip ? 0 : undefined">{{ count }}</span>
    <span v-if="log.active" class="evf-nav">
      <Button
        v-tooltip.top="t('log.prevTip') + ' · Shift+F8'"
        class="evf-btn"
        variant="text"
        severity="secondary"
        size="small"
        :disabled="!matched"
        :aria-label="t('log.prev')"
        @click="log.jump(-1)"
      >
        <svg class="evf-ic" viewBox="0 0 16 16" aria-hidden="true"><path v-for="d in LOG_ICONS.up" :key="d" :d="d" /></svg>
      </Button>
      <Button
        v-tooltip.top="t('log.nextTip') + ' · F8'"
        class="evf-btn"
        variant="text"
        severity="secondary"
        size="small"
        :disabled="!matched"
        :aria-label="t('log.next')"
        @click="log.jump(1)"
      >
        <svg class="evf-ic" viewBox="0 0 16 16" aria-hidden="true"><path v-for="d in LOG_ICONS.down" :key="d" :d="d" /></svg>
      </Button>
    </span>
    <span class="evf-fill" />
    <RangeMenu />
    <span class="evf-rule" />
    <Button
      v-for="l in LEVELS"
      :key="l"
      v-tooltip.top="levelTip(l)"
      class="evf-btn evf-level"
      :class="[`evf-level--${l}`, { 'evf-level--off': log.off.includes(l) }]"
      variant="text"
      severity="secondary"
      size="small"
      :aria-pressed="!log.off.includes(l)"
      :aria-label="`${t(`log.level.${l}`)} ${log.count[l]}`"
      @click="log.toggleLevel(l)"
    >
      <svg class="evf-ic" viewBox="0 0 16 16" aria-hidden="true"><path v-for="d in LOG_ICONS[ICON[l]]" :key="d" :d="d" /></svg>
    </Button>
    <span class="evf-rule" />
    <Button
      v-tooltip.top="t('log.close') + ' · Esc'"
      class="evf-btn"
      variant="text"
      severity="secondary"
      size="small"
      :aria-label="t('log.close')"
      @click="emit('close')"
    >
      <svg class="evf-ic" viewBox="0 0 16 16" aria-hidden="true"><path v-for="d in LOG_ICONS.x" :key="d" :d="d" /></svg>
    </Button>
  </div>
</template>

<style scoped>
/* one 36 px bar: the box (30 px high, up to 220 px wide), the count, the way between matches,
   then at the far end the level switches and close; every button is the panel's 28 px icon button */
.evf {
  flex: none;
  height: 36px;
  min-width: 0;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 6px;
  padding-inline: 6px;
  border-bottom: 1px solid var(--border);
}
.evf-ic {
  flex: none;
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.4;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.evf-box {
  flex: 0 1 220px;
  min-width: 0;
  height: 30px;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 4px;
  padding-left: 8px;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  color: var(--muted);
  background: var(--bg);
}
.evf-box:focus-within {
  border-color: var(--accent);
}
.evf-box input {
  flex: 1;
  min-width: 0;
  height: 100%;
  padding: 0;
  border: none;
  outline: none;
  background: transparent;
  font: inherit;
  font-size: 12px;
  color: var(--fg);
}
.evf-box input::placeholder {
  color: color-mix(in srgb, var(--muted) 70%, transparent);
}
.evf-btn {
  flex: none;
  width: 28px;
  height: 28px;
  padding: 0;
}
.evf-count {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
  color: var(--muted);
}
.evf-nav {
  flex: none;
  display: flex;
}
.evf-fill {
  flex: 1;
}
.evf-rule {
  flex: none;
  align-self: center;
  width: 1px;
  height: 16px;
  margin-inline: 2px;
  background: var(--border);
}
/* a level shown is pressed, as the inspector toggle is when on; one switched off fades */
.evf-level[aria-pressed='true'],
.evf-level[aria-pressed='true']:not(:disabled):hover {
  background: color-mix(in srgb, var(--fg) 10%, transparent);
}
.evf-level--off {
  opacity: 0.38;
}
.evf-level--error:not(.evf-level--off) {
  color: var(--danger);
}
.evf-level--warn:not(.evf-level--off) {
  color: var(--warn);
}
</style>
