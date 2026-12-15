<script setup lang="ts">
// What ▶ opens: the debug Chrome's tabs (title and host; the one used last preselected), the mode
// as a three-way segment whose tooltips say whether input is sent, and 開始. Only a click on 開始,
// Enter on 開始 or Ctrl+Enter anywhere in it starts; the key that opened it, a held key repeating
// and Enter on a tab or a mode never do. An error is said here, with the focus on it. Where no tab
// is found the debug Chrome's port can be changed (RunStartPort); found, a line says which port
// and offers 改.
import Button from 'primevue/button'
import SegThumb from './SegThumb.vue'
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { RunMode } from '../api/contract'
import { vTooltip } from '../directives/tooltip'
import { hostOf, MODES, stepMode } from '../domain/runStart'
import { useConnection } from '../stores/connection'
import { OPEN_GUARD_MS, useRunStart } from '../stores/runStart'
import { useVersions } from '../stores/versions'
import RunStartPort from './RunStartPort.vue'

const { t } = useI18n()
const rs = useRunStart()
const conn = useConnection()
const versions = useVersions()

const root = ref<HTMLElement | null>(null)
const portField = ref<InstanceType<typeof RunStartPort> | null>(null)
const errEl = ref<HTMLElement | null>(null)
const starting = computed(() => rs.phase === 'starting')
/** the not-found card (also while a port is being looked at: the field stays) */
const noTabs = computed(() => !rs.targets.length && (rs.listing === 'none' || rs.finding))
const portLine = computed(() => {
  if (rs.port === null) return ''
  return t(rs.portRemembered ? 'start.port.line' : 'start.port.lineNew', { port: rs.port })
})
/** ⟳: with the port field open it looks on the port typed, else the port in use */
function refresh(): void {
  if (portField.value) void portField.value.find()
  else void rs.refreshTargets()
}
/** the field is done (a port found, Esc): the keyboard goes back to what the box offers */
async function fieldDone(): Promise<void> {
  await nextTick()
  focusIn()
}
const modeTip = (m: RunMode) => t(`start.modeTip.${m}`)
/** the mode that takes the segment's one tab stop: the chosen one, else the first */
const modeStop = computed(() => rs.mode ?? 'observe')
const tabStop = computed(() => rs.target ?? rs.targets[0]?.id ?? null)
const runsLive = computed(() => {
  const v = versions.live ?? '—'
  const n = versions.pending
  return n ? t('start.runsLiveDrafts', { v, n }, n) : t('start.runsLive', { v })
})

/** The keyboard goes in: to the chosen tab, else the chosen mode, else the first key there is. */
function focusIn(): void {
  const el = root.value
  if (!el) return
  const f =
    el.querySelector<HTMLElement>('[data-tab][aria-checked="true"]:not(:disabled)') ??
    el.querySelector<HTMLElement>('[data-mode][tabindex="0"]:not(:disabled)') ??
    el.querySelector<HTMLElement>('button:not(:disabled)')
  ;(f ?? el).focus({ preventScroll: true })
}
defineExpose({ focusIn })

// an error takes the focus; starting locks every key, so the box itself holds it meanwhile
watch(
  () => rs.error,
  async (e) => {
    if (!e) return
    await nextTick()
    errEl.value?.focus({ preventScroll: true })
  },
  { flush: 'post' },
)
watch(starting, async (on) => {
  if (!on) return
  await nextTick()
  if (root.value?.contains(document.activeElement) || document.activeElement === document.body) root.value?.focus({ preventScroll: true })
})

const tooSoon = () => Date.now() - rs.openedAt < OPEN_GUARD_MS
function go(): void {
  if (rs.canStart) void rs.start()
}
/** Enter: only on 開始, or with Ctrl anywhere; never a repeat, never the key that opened the box. */
function onKey(e: KeyboardEvent): void {
  if (e.key !== 'Enter') return
  const onGo = !!(e.target as HTMLElement | null)?.closest?.('[data-a="go"]')
  if (!onGo && !e.ctrlKey && !e.metaKey) return // Enter on a tab or a mode picks it, nothing more
  e.preventDefault()
  if (e.repeat || tooSoon()) return
  go()
}

async function pickTab(id: string, focus = false): Promise<void> {
  rs.pickTarget(id)
  if (!focus) return
  await nextTick()
  root.value?.querySelector<HTMLElement>(`[data-tab="${CSS.escape(id)}"]`)?.focus({ preventScroll: true })
}
function tabKey(e: KeyboardEvent, id: string): void {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
  e.preventDefault()
  const all = rs.targets
  const i = all.findIndex((x) => x.id === id)
  const next = all[(i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]
  if (next) void pickTab(next.id, true)
}
async function pickMode(m: RunMode, focus = false): Promise<void> {
  rs.pickMode(m)
  if (!focus) return
  await nextTick()
  root.value?.querySelector<HTMLElement>(`[data-mode="${m}"]`)?.focus({ preventScroll: true })
}
function modeKey(e: KeyboardEvent, m: RunMode): void {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
  e.preventDefault()
  void pickMode(stepMode(m, e.key === 'ArrowRight' ? 1 : -1), true)
}
</script>

<template>
  <div ref="root" class="rsp" role="dialog" tabindex="-1" :aria-label="t('start.dialog')" :aria-busy="starting || undefined" @keydown="onKey">
    <div class="rsp-h">
      <b>{{ t('start.title') }}</b>
      <span class="rsp-gap" />
      <Button
        v-tooltip.bottom="t('start.refresh')"
        class="rsp-ib"
        variant="text"
        severity="secondary"
        size="small"
        data-a="refresh"
        :aria-label="t('start.refresh')"
        :disabled="starting"
        :loading="rs.finding"
        :aria-busy="rs.listing === 'loading' || rs.finding || undefined"
        @click="refresh"
      >
        <template #icon>
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M13 8a5 5 0 1 1-1.5-3.6" /><path d="M13 2.5v3h-3" /></svg>
        </template>
      </Button>
    </div>

    <div class="rsp-sec">{{ t('start.tabs') }}</div>
    <div v-if="rs.targets.length" class="rsp-tabs" role="radiogroup" :aria-label="t('start.tabs')">
      <button
        v-for="x in rs.targets"
        :key="x.id"
        type="button"
        role="radio"
        class="rsp-tab"
        :data-tab="x.id"
        :aria-checked="x.id === rs.target"
        :tabindex="x.id === tabStop ? 0 : -1"
        :disabled="starting"
        @click="pickTab(x.id)"
        @keydown="tabKey($event, x.id)"
      >
        <i class="rsp-rad" aria-hidden="true" />
        <span class="rsp-tt">{{ x.title || x.url }}</span>
        <span class="rsp-host">{{ hostOf(x.url) }}</span>
      </button>
    </div>
    <div v-else-if="!noTabs" class="rsp-listing rsp-mu" data-listing>{{ t('start.listing') }}</div>
    <div v-else class="rsp-empty" data-empty>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m21.7 18-8-14a2 2 0 0 0-3.4 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3" /><path d="M12 9v4M12 17h.01" /></svg>
      <div>
        <b>{{ t('start.noTabs') }}</b>
        <div class="rsp-mu">{{ t('start.noTabsHow', { cmd: 'playlikeme chrome' }) }}</div>
        <div v-if="rs.listingWhy" class="rsp-mu rsp-why">{{ rs.listingWhy }}</div>
        <RunStartPort ref="portField" @found="fieldDone" />
      </div>
    </div>
    <template v-if="rs.targets.length">
      <RunStartPort v-if="rs.portEditing" ref="portField" @found="fieldDone" @left="fieldDone" />
      <div v-else-if="portLine" class="rsp-pline rsp-mu" data-port-line>
        {{ portLine }} ·
        <button v-tooltip.bottom="t('start.port.changeTip')" type="button" class="rsp-link" data-a="port-edit" :disabled="starting" @click="rs.editPort()">
          {{ t('start.port.change') }}
        </button>
      </div>
    </template>

    <div class="rsp-sec">{{ t('start.mode') }}</div>
    <div class="rsp-seg" role="radiogroup" :aria-label="t('start.mode')">
      <SegThumb :index="rs.mode ? MODES.indexOf(rs.mode) : null" :tone="rs.mode === 'live' ? 'danger' : undefined" />
      <button
        v-for="m in MODES"
        :key="m"
        v-tooltip.bottom="modeTip(m)"
        type="button"
        role="radio"
        class="rsp-sg"
        data-seg-item
        :data-mode="m"
        :aria-checked="rs.mode === m"
        :aria-description="modeTip(m)"
        :tabindex="m === modeStop ? 0 : -1"
        :disabled="starting"
        @click="pickMode(m)"
        @keydown="modeKey($event, m)"
      >
        {{ t(`start.modes.${m}`) }}
      </button>
    </div>
    <div v-if="rs.mode === 'live'" class="rsp-note bad">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m21.7 18-8-14a2 2 0 0 0-3.4 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3" /><path d="M12 9v4M12 17h.01" /></svg>
      <span>{{ t('start.liveNote') }}</span>
    </div>
    <div class="rsp-note">
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 16v-4M12 8h.01" /></svg>
      <span>{{ runsLive }}</span>
    </div>
    <div v-if="conn.mismatch" class="rsp-note warn">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m21.7 18-8-14a2 2 0 0 0-3.4 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3" /><path d="M12 9v4M12 17h.01" /></svg>
      <span>{{ t('start.mismatch', { d: conn.daemon, k: conn.disk }) }}</span>
    </div>
    <div v-if="conn.offline && !rs.error" class="rsp-err" role="status" data-offline>
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="m15 9-6 6M9 9l6 6" /></svg>
      <span>{{ t('start.err.offlineOpen') }}</span>
    </div>
    <div v-if="rs.error" ref="errEl" class="rsp-err" role="alert" tabindex="-1">
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="m15 9-6 6M9 9l6 6" /></svg>
      <span>{{ t(rs.error.key, rs.error.args) }}</span>
    </div>

    <div class="rsp-acts">
      <span class="rsp-gap" />
      <Button
        v-tooltip.bottom="t('start.goTip')"
        class="rsp-go"
        size="small"
        data-a="go"
        :disabled="!rs.canStart"
        @click="go"
      >
        <template v-if="starting">
          <i class="rsp-spin" aria-hidden="true" />
          <span>{{ t('start.going') }}</span>
        </template>
        <template v-else>
          <svg viewBox="0 0 16 16" aria-hidden="true"><path class="fill" d="M5 3.2v9.6l8-4.8z" /></svg>
          <span>{{ t('start.go') }}</span>
        </template>
      </Button>
    </div>
  </div>
</template>

<style scoped>
.rsp {
  width: min(340px, calc(100vw - 16px));
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 6px 8px 8px;
  font-size: 12px;
  outline: none;
}
.rsp svg {
  width: 13px;
  height: 13px;
  flex: none;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.rsp svg .fill {
  fill: currentColor;
}
.rsp-h {
  display: flex;
  align-items: center;
  height: 28px;
  padding-left: 4px;
}
.rsp-h b {
  font-weight: 600;
}
.rsp-gap {
  flex: 1;
}
.rsp-ib {
  width: 28px;
  height: 28px;
  padding: 0;
  color: var(--fg);
}
.rsp-ib svg {
  width: 16px;
  height: 16px;
  stroke-width: 1.6;
}
.rsp-sec {
  margin: 8px 0 2px;
  padding-left: 4px;
  font-size: 11px;
  font-weight: 600;
  color: var(--muted);
}
.rsp-tabs {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.rsp-tab {
  display: grid;
  grid-template-columns: 16px minmax(0, 1fr);
  column-gap: 6px;
  align-items: center;
  min-height: 28px;
  padding: 4px 6px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--fg);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.rsp-tab:hover:not(:disabled) {
  background: color-mix(in srgb, var(--fg) 5%, transparent);
}
.rsp-tab[aria-checked='true'],
.rsp-tab:active:not(:disabled) {
  background: color-mix(in srgb, var(--fg) 10%, transparent);
}
.rsp-tab:focus-visible,
.rsp-sg:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
.rsp-tab:disabled,
.rsp-sg:disabled {
  cursor: default;
  opacity: 0.6;
}
.rsp-rad {
  grid-row: 1 / 3;
  width: 12px;
  height: 12px;
  box-sizing: border-box;
  border-radius: 50%;
  border: 1.5px solid var(--border-strong);
}
.rsp-tab[aria-checked='true'] .rsp-rad {
  border: 4px solid var(--accent);
}
.rsp-tt {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.rsp-host {
  grid-column: 2;
  font-size: 11px;
  color: var(--muted);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.rsp-listing {
  min-height: 28px;
  display: flex;
  align-items: center;
  padding: 0 6px;
}
.rsp-empty {
  display: flex;
  gap: 8px;
  padding: 6px 8px;
  border: 1px dashed var(--border-strong);
  border-radius: 6px;
}
.rsp-empty > svg {
  width: 15px;
  height: 15px;
  margin-top: 2px;
  color: var(--warn);
}
.rsp-empty b {
  font-weight: 600;
}
.rsp-mu {
  color: var(--muted);
}
.rsp-why {
  margin-top: 2px;
  font-size: 11px;
  overflow-wrap: anywhere;
}
.rsp-pline {
  padding: 3px 6px 0;
  font-size: 11.5px;
}
.rsp-link {
  padding: 0;
  border: 0;
  background: none;
  color: var(--accent);
  font: inherit;
  cursor: pointer;
}
.rsp-link:hover:not(:disabled) {
  text-decoration: underline;
}
.rsp-link:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.rsp-link:disabled {
  cursor: default;
  opacity: 0.6;
}
.rsp-seg {
  position: relative;
  display: flex;
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
}
.rsp-sg {
  flex: 1;
  height: 28px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--muted);
  font: inherit;
  cursor: pointer;
}
.rsp-sg:hover:not(:disabled) {
  background: color-mix(in srgb, var(--fg) 5%, transparent);
  color: var(--fg);
}
.rsp-sg {
  position: relative;
  transition: color 180ms ease;
}
.rsp-sg[aria-checked='true'],
.rsp-sg[aria-checked='true']:hover:not(:disabled) {
  background: transparent;
  color: var(--fg);
  font-weight: 600;
}
.rsp-sg[data-mode='live'][aria-checked='true'] {
  color: var(--danger);
}
@media (prefers-reduced-motion: reduce) {
  .rsp-sg {
    transition: none;
  }
}
.rsp-note {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 3px 2px 0;
  font-size: 11.5px;
  color: var(--muted);
}
.rsp-note.bad {
  color: var(--danger);
}
.rsp-note.warn {
  color: var(--warn);
}
.rsp-err {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin-top: 6px;
  padding: 6px 8px;
  border: 1px solid color-mix(in srgb, var(--danger) 50%, transparent);
  border-radius: 6px;
  background: color-mix(in srgb, var(--danger) 8%, transparent);
  animation: rsp-up var(--motion) var(--ease);
}
.rsp-err svg {
  width: 14px;
  height: 14px;
  margin-top: 1px;
  color: var(--danger);
}
.rsp-err:focus-visible,
.rsp-err:focus {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
@keyframes rsp-up {
  from {
    transform: translateY(4px);
    opacity: 0;
  }
}
.rsp-acts {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 8px;
}
.rsp :deep(.p-button.rsp-go) {
  height: 26px;
  gap: 6px;
  padding: 0 10px;
  border: 1px solid var(--accent);
  border-radius: 6px;
  background: var(--accent);
  color: var(--bg);
  font-size: 12px;
  font-weight: 600;
  flex: none;
  white-space: nowrap;
}
.rsp :deep(.p-button.rsp-go:not(:disabled):hover) {
  border-color: var(--accent);
  background: var(--accent);
  color: var(--bg);
  filter: brightness(1.1);
}
.rsp :deep(.p-button.rsp-go:disabled) {
  opacity: 0.4;
}
.rsp :deep(.p-button.rsp-go[aria-busy='true']),
.rsp[aria-busy='true'] :deep(.p-button.rsp-go) {
  opacity: 1;
}
.rsp-go svg {
  width: 14px;
  height: 14px;
}
.rsp-spin {
  width: 12px;
  height: 12px;
  flex: none;
  box-sizing: border-box;
  border: 2px solid currentColor;
  border-right-color: transparent;
  border-radius: 50%;
  animation: rsp-rot 0.7s linear infinite;
}
@keyframes rsp-rot {
  to {
    transform: rotate(360deg);
  }
}
@media (prefers-reduced-motion: reduce) {
  .rsp-err,
  .rsp-spin {
    animation: none;
  }
}
</style>
