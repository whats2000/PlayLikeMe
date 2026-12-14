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

const emit = defineEmits<{ close: []; down: [] }>()
const { t } = useI18n()
const log = useLog()
const input = ref<HTMLInputElement | null>(null)

const ICON: Record<LogLevel, LogIcon> = { error: 'error', warn: 'alert', info: 'info' }
const matched = computed(() => log.shown.length)
const total = computed(() => log.lines.length)

function levelTip(l: LogLevel): string {
  const name = t(`log.level.${l}`)
  return t(log.off.includes(l) ? 'log.levelShow' : 'log.levelHide', { l: name, n: log.count[l] })
}

/** Esc: the words first, then the levels; with nothing left to clear it closes the log. */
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
  <div class="log-h">
    <label v-tooltip.top="t('log.filterTip')" class="lf">
      <svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path v-for="d in LOG_ICONS.search" :key="d" :d="d" /></svg>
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
        class="lf-x"
        variant="text"
        severity="secondary"
        size="small"
        :aria-label="t('log.clear')"
        @click="clearText"
      >
        <svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path v-for="d in LOG_ICONS.x" :key="d" :d="d" /></svg>
      </Button>
    </label>
    <span v-if="log.active" v-tooltip.top="t('log.countTip', { n: matched, t: total })" class="lf-n" data-testid="log-count">{{ matched }} / {{ total }}</span>
    <span v-if="log.active" class="lf-nav">
      <Button
        v-tooltip.top="t('log.prev') + ' · Shift+F8'"
        class="lb"
        variant="text"
        severity="secondary"
        size="small"
        :disabled="!matched"
        :aria-label="t('log.prev')"
        @click="log.jump(-1)"
      >
        <svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path v-for="d in LOG_ICONS.up" :key="d" :d="d" /></svg>
      </Button>
      <Button
        v-tooltip.top="t('log.next') + ' · F8'"
        class="lb"
        variant="text"
        severity="secondary"
        size="small"
        :disabled="!matched"
        :aria-label="t('log.next')"
        @click="log.jump(1)"
      >
        <svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path v-for="d in LOG_ICONS.down" :key="d" :d="d" /></svg>
      </Button>
    </span>
    <span class="sp" />
    <Button
      v-for="l in LEVELS"
      :key="l"
      v-tooltip.top="levelTip(l)"
      class="lb lk"
      :class="[`lk-${l}`, { off: log.off.includes(l) }]"
      variant="text"
      severity="secondary"
      size="small"
      :aria-pressed="!log.off.includes(l)"
      :aria-label="`${t(`log.level.${l}`)} ${log.count[l]}`"
      @click="log.toggleLevel(l)"
    >
      <svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path v-for="d in LOG_ICONS[ICON[l]]" :key="d" :d="d" /></svg>
    </Button>
    <span class="gap" />
    <Button
      v-tooltip.top="t('log.close') + ' · Esc'"
      class="lb"
      variant="text"
      severity="secondary"
      size="small"
      :aria-label="t('log.close')"
      @click="emit('close')"
    >
      <svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path v-for="d in LOG_ICONS.x" :key="d" :d="d" /></svg>
    </Button>
  </div>
</template>

<style scoped>
.log-h {
  height: 36px;
  flex: none;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 6px;
  min-width: 0;
  border-bottom: 1px solid var(--border);
}
.ic {
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.4;
  stroke-linecap: round;
  stroke-linejoin: round;
  flex: none;
}
.lf {
  display: flex;
  align-items: center;
  gap: 4px;
  height: 30px;
  box-sizing: border-box;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  padding: 0 1px 0 8px;
  min-width: 0;
  flex: 0 1 220px;
  background: var(--bg);
  color: var(--muted);
}
.lf:focus-within {
  border-color: var(--accent);
}
.lf input {
  border: 0;
  outline: 0;
  background: none;
  min-width: 0;
  flex: 1;
  height: 100%;
  font: inherit;
  font-size: 12px;
  color: var(--fg);
}
.lf input::placeholder {
  color: color-mix(in srgb, var(--muted) 70%, transparent);
}
.lf-x,
.lb {
  flex: none;
  width: 28px;
  height: 28px;
  padding: 0;
}
.lf-n {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11.5px;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}
.lf-nav {
  display: flex;
  flex: none;
}
.sp {
  flex: 1;
}
.gap {
  flex: none;
  width: 1px;
  height: 16px;
  margin: 0 2px;
  background: var(--border);
}
/* a level shown is pressed (as the inspector toggle is when on); one switched off is faint */
.lk[aria-pressed='true'],
.lk[aria-pressed='true']:not(:disabled):hover {
  background: color-mix(in srgb, var(--fg) 10%, transparent);
}
.lk.off {
  opacity: 0.38;
}
.lk.lk-error:not(.off) {
  color: var(--danger);
}
.lk.lk-warn:not(.off) {
  color: var(--warn);
}
</style>
