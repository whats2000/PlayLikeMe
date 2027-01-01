<script setup lang="ts">
// What ▶ opens: the debug Chrome's tabs (title and host; the one used last preselected), the mode
// as a three-way segment whose tooltips say whether input is sent, and one main button at the
// bottom right. Where no tab is found it says so in one line, shows what a launch would open
// (page, window size) and the port, and the button reads 啟動 Chrome; pressed, it opens the Chrome
// the scenario declares and turns into 開始 once its tab is listed. Only a click on 開始, Enter on
// 開始 or Ctrl+Enter anywhere in it starts; the key that opened it, a held key repeating, Enter on
// a tab or a mode and any press in the 0.6 s after 啟動 Chrome turned into 開始 never do.
//
// One layout for the whole box: one left edge and one right edge, 28 px controls, 12 px text, 12 px
// between sections; a section is a label and rows of label, value and a 28 px action. An error is
// said in one place, above the main button (the port's included), with the focus on the port field
// for a port that is invalid or busy and on the main button for any other. Esc or a click outside
// closes the box; a launch goes on without it (the store holds it).
import Button from 'primevue/button'
import SegThumb from './SegThumb.vue'
import { useIntervalFn } from '@vueuse/core'
import { computed, nextTick, onUnmounted, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { RunMode } from '../api/contract'
import { vTooltip } from '../directives/tooltip'
import { hostOf, MODES, stepMode } from '../domain/runStart'
import { useConnection } from '../stores/connection'
import { useRun } from '../stores/run'
import { useRunSettings } from '../stores/runSettings'
import { OPEN_GUARD_MS, READY_GUARD_MS, useRunStart } from '../stores/runStart'
import { useVersions } from '../stores/versions'
import RunStartMore from './RunStartMore.vue'
import RunStartPlan from './RunStartPlan.vue'
import RunStartPort from './RunStartPort.vue'

/** how often the list reads itself while the launched tab shows no page yet */
const WATCH_MS = 1000

const { t } = useI18n()
const rs = useRunStart()
const settings = useRunSettings()
const conn = useConnection()
const versions = useVersions()
const run = useRun()
const errId = `${useId()}-err`

const root = ref<HTMLElement | null>(null)
const area = ref<HTMLElement | null>(null)
const portField = ref<InstanceType<typeof RunStartPort> | null>(null)
const pageRow = ref<InstanceType<typeof RunStartPlan> | null>(null)
const more = ref<InstanceType<typeof RunStartMore> | null>(null)
const windowRow = ref<InstanceType<typeof RunStartPlan> | null>(null)
const errEl = ref<HTMLElement | null>(null)
const goEl = ref<{ $el: HTMLElement } | null>(null)
const starting = computed(() => rs.phase === 'starting')
const busy = computed(() => starting.value || rs.launching)
/** nothing found (also while a port is being looked at or Chrome opened: the rows stay) */
const noTabs = computed(() => !rs.targets.length && (rs.listing === 'none' || rs.finding || rs.launching))
/** the one button: 啟動 Chrome where nothing is found, 啟動中… while it opens, else 開始 */
const kind = computed<'launch' | 'busy' | 'go'>(() => (rs.launching ? 'busy' : noTabs.value ? 'launch' : 'go'))
const portValue = computed(() => {
  if (rs.port === null) return ''
  return t(rs.portRemembered ? 'start.port.value' : 'start.port.valueNew', { port: rs.port })
})
const notFound = computed(() => t('start.port.none', { port: rs.looked ?? rs.port ?? '' }))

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
/** a mode that cannot be picked says why: there are no states yet */
const modeTip = (m: RunMode) => t(rs.barred(m) ? 'start.barredEmpty' : `start.modeTip.${m}`)
/** where an installed scenario came from; null: made here */
const source = computed(() => conn.status.find((e) => e.id === run.doc?.scenario.id)?.source ?? null)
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

// -- the one error place -----------------------------------------------------------------------
type Said = { key: string; args: Record<string, string | number>; offline?: boolean }
const said = computed<Said | null>(() => {
  if (rs.planMsg) return rs.planMsg
  if (rs.portMsg) return rs.portMsg
  if (settings.error) return settings.error
  if (rs.error) return rs.error
  if (conn.offline) return { key: 'start.err.offlineOpen', args: {}, offline: true }
  return null
})
/** the words stay while the line folds away, so it does not empty as it goes */
const words = ref('')
watch(said, (s) => void (s && (words.value = t(s.key, s.args))), { immediate: true, deep: true })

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
/** a port that is invalid or busy sends the keyboard to the field, any other launch failure to the
 * button (a look that found nothing leaves it where it is: on the field that looked) */
const PORT_FIELD = ['start.port.range', 'start.port.busy']
watch(
  () => rs.portMsg,
  async (m) => {
    if (!m) return
    await nextTick()
    if (PORT_FIELD.includes(m.key)) portField.value?.focus()
    else if (m.key.startsWith('start.launchErr.')) goEl.value?.$el.focus({ preventScroll: true })
  },
  { flush: 'post' },
)
watch(starting, async (on) => {
  if (!on) return
  await nextTick()
  if (root.value?.contains(document.activeElement) || document.activeElement === document.body) root.value?.focus({ preventScroll: true })
})
// a launch ended in a tab: it is chosen, and the keyboard is on it
watch(
  () => rs.landed,
  async () => {
    await nextTick()
    const f = root.value?.contains(document.activeElement) || document.activeElement === document.body
    if (f) root.value?.querySelector<HTMLElement>('[data-tab][aria-checked="true"]')?.focus({ preventScroll: true })
  },
)

// -- the button turns into 開始: a press that was meant for the last one does not start -------------
let armedUntil = 0
watch(kind, (now, was) => {
  if (now === 'go' && was !== 'go') armedUntil = Date.now() + READY_GUARD_MS
})
const tooSoon = () => Date.now() - rs.openedAt < OPEN_GUARD_MS
/** what is typed in the rows and not saved yet is what the author wants opened: it is kept first */
async function launch(): Promise<void> {
  const port = portField.value?.text() ?? ''
  for (const row of [pageRow.value, windowRow.value]) if (row?.pending() && !(await row.commit())) return
  void rs.launch(port)
}
/** A run setting being typed or saved is what this run is to use: it is kept first. */
let waiting = false
async function go(): Promise<void> {
  if (waiting) return
  settings.clearError()
  if (more.value?.flush()) {
    waiting = true
    const kept = await settings.settled()
    waiting = false
    if (!kept || !rs.isOpen || !rs.canStart) return
  }
  void rs.start()
}
function act(): void {
  if (kind.value === 'launch') void launch()
  else if (kind.value === 'go' && rs.canStart && Date.now() >= armedUntil) void go()
}
const canAct = computed(() => (kind.value === 'launch' ? rs.canLaunch : kind.value === 'go' ? rs.canStart : false))
/** Enter: only on the main button, or with Ctrl anywhere; never a repeat, never the key that opened the box. */
function onKey(e: KeyboardEvent): void {
  if (e.key !== 'Enter') return
  const onGo = !!(e.target as HTMLElement | null)?.closest?.('[data-a="go"]')
  if (!onGo && !e.ctrlKey && !e.metaKey) return // Enter on a tab or a mode picks it, nothing more
  e.preventDefault()
  if (e.repeat || tooSoon()) return
  act()
}

// -- the launched tab shows no page yet: the list reads itself until it does --------------------------
const poll = useIntervalFn(() => void (rs.isOpen && rs.waitingForPage && rs.refreshTargets(true)), WATCH_MS, { immediate: false })
watch(() => rs.waitingForPage, (on) => (on ? poll.resume() : poll.pause()), { immediate: true })
onUnmounted(poll.pause)

// -- a change of what the box shows grows or folds it, it does not jump ------------------------------
const areaKey = computed(() => (rs.targets.length ? (rs.portEditing ? 'tabs-edit' : 'tabs') : noTabs.value ? 'none' : 'loading'))
let from = 0
watch(areaKey, () => void (from = area.value?.offsetHeight ?? 0), { flush: 'pre' })
watch(
  areaKey,
  () => {
    const el = area.value
    const to = el?.offsetHeight ?? 0
    if (!el || !from || from === to || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    el.animate([{ height: `${from}px`, overflow: 'hidden' }, { height: `${to}px`, overflow: 'hidden' }], { duration: 180, easing: 'ease-out', fill: 'backwards' })
  },
  { flush: 'post' },
)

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
  if (rs.barred(m)) return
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
  <div ref="root" class="rsp" role="dialog" tabindex="-1" :aria-label="t('start.dialog')" :aria-busy="busy || undefined" @keydown="onKey">
    <div class="rsp-h">
      <b>{{ t('start.title') }}</b>
      <span class="rsp-gap" />
      <!-- nothing to list again where no tab is found: the one beside Port does it -->
      <Button
        v-tooltip.bottom="t('start.refresh')"
        class="rsp-ib"
        :class="{ 'rsp-off': !rs.targets.length }"
        variant="text"
        severity="secondary"
        size="small"
        data-a="refresh"
        :aria-label="t('start.refresh')"
        :disabled="starting"
        :aria-busy="rs.listing === 'loading' || rs.finding || undefined"
        @click="refresh"
      >
        <template #icon>
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M13 8a5 5 0 1 1-1.5-3.6" /><path d="M13 2.5v3h-3" /></svg>
        </template>
      </Button>
    </div>

    <div class="rsp-sec">{{ t('start.tabs') }}</div>
    <div ref="area" class="rsp-area">
      <div :key="areaKey" class="rsp-in">
        <template v-if="rs.targets.length">
          <div class="rsp-tabs" role="radiogroup" :aria-label="t('start.tabs')">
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
          <div v-if="rs.waitingForPage" class="rsp-row" data-waiting>
            <span class="v all rsp-mu">{{ t('start.blankHint') }}</span>
          </div>
          <RunStartPort v-if="rs.portEditing" ref="portField" :describedby="said ? errId : undefined" @found="fieldDone" @left="fieldDone" />
          <div v-else-if="portValue" class="rsp-row" data-port-line>
            <span class="l">{{ t('start.port.label') }}</span>
            <span class="v">{{ portValue }}</span>
            <button v-tooltip.bottom="t('start.port.changeTip')" type="button" class="rsp-link" data-a="port-edit" :disabled="starting" @click="rs.editPort()">
              {{ t('start.port.change') }}
            </button>
          </div>
        </template>
        <div v-else-if="!noTabs" class="rsp-row" data-listing>
          <span class="v all rsp-mu">{{ t('start.listing') }}</span>
        </div>
        <template v-else>
          <div class="rsp-stat" role="status" data-empty>{{ notFound }}</div>
          <RunStartPlan ref="pageRow" part="page" :describedby="said ? errId : undefined" />
          <RunStartPlan ref="windowRow" part="window" :describedby="said ? errId : undefined" />
          <RunStartPort ref="portField" :describedby="said ? errId : undefined" @found="fieldDone" />
        </template>
      </div>
    </div>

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
        :aria-disabled="rs.barred(m) || undefined"
        :tabindex="m === modeStop ? 0 : -1"
        :disabled="starting"
        @click="pickMode(m)"
        @keydown="modeKey($event, m)"
      >
        {{ t(`start.modes.${m}`) }}
      </button>
    </div>
    <div v-if="source" class="rsp-note" data-source>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 5 6v5c0 4.6 2.9 8 7 10 4.1-2 7-5.4 7-10V6z" /></svg>
      <span v-tooltip.bottom="source" class="rsp-from">{{ t('start.source', { u: source.replace(/^(https|ssh):\/\//, '') }) }}</span>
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

    <!-- every error, the port's too, says itself here: one look, one place, folding in and out -->
    <div class="rsp-errw" :class="{ on: !!said }">
      <div>
        <div
          :id="errId"
          ref="errEl"
          class="rsp-err"
          :role="said?.offline ? 'status' : 'alert'"
          tabindex="-1"
          :data-offline="said?.offline ? '' : undefined"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="m15 9-6 6M9 9l6 6" /></svg>
          <span>{{ words }}</span>
        </div>
      </div>
    </div>

    <div class="rsp-acts">
      <Button
        ref="goEl"
        v-tooltip.bottom="kind === 'go' ? t('start.goTip') : t('start.launchTip')"
        class="rsp-go"
        size="small"
        data-a="go"
        :data-kind="kind"
        :disabled="!canAct"
        @click="act"
      >
        <template v-if="kind === 'busy'">
          <i class="rsp-spin" aria-hidden="true" />
          <span>{{ t('start.launching') }}</span>
        </template>
        <template v-else-if="starting">
          <i class="rsp-spin" aria-hidden="true" />
          <span>{{ t('start.going') }}</span>
        </template>
        <template v-else-if="kind === 'launch'">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" /></svg>
          <span>{{ t('start.launch') }}</span>
        </template>
        <template v-else>
          <svg viewBox="0 0 16 16" aria-hidden="true"><path class="fill" d="M5 3.2v9.6l8-4.8z" /></svg>
          <span>{{ t('start.go') }}</span>
        </template>
      </Button>
    </div>

    <!-- last: every start is the tab, the mode and 開始, and nothing set rarely stands between them -->
    <RunStartMore ref="more" :busy="starting" />
  </div>
</template>

<style scoped>
/* One grid: 12 px side padding is the only left and right edge, controls and rows are 28 px, text
   is 12 px, and a section is 12 px from the one before. */
.rsp {
  width: min(340px, calc(100vw - 16px));
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  /* under the title bar, inside the window: first the run settings' rows give way, then the box scrolls */
  max-height: calc(100dvh - var(--rsp-top, 48px) - 12px);
  overflow-y: auto;
  padding: 8px 12px 12px;
  font-size: 12px;
  outline: none;
}
.rsp > * {
  flex: none;
}
.rsp > :deep(.rsm) {
  flex: 0 1 auto;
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
}
.rsp-h b {
  font-weight: 600;
}
.rsp-gap {
  flex: 1;
}
.rsp :deep(.p-button.rsp-ib) {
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
.rsp-ib.rsp-off {
  visibility: hidden;
}
.rsp-sec {
  margin: 12px 0 4px;
  font-weight: 600;
  line-height: 16px;
  color: var(--muted);
}
.rsp-area {
  display: grid;
}
.rsp-in {
  display: flex;
  flex-direction: column;
  gap: 4px;
  animation: rsp-in var(--motion) var(--ease);
}
@keyframes rsp-in {
  from {
    opacity: 0;
    transform: translateY(-4px);
  }
}
.rsp-tabs {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.rsp-tab {
  display: grid;
  grid-template-columns: 20px minmax(0, 1fr) auto;
  align-items: center;
  height: 28px;
  padding: 0 8px;
  border: 0;
  border-radius: 6px;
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
  max-width: 12em;
  padding-left: 8px;
  color: var(--muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* the not-found line, and the rows under a section: label, value, a 28 px action */
.rsp-stat {
  display: flex;
  align-items: center;
  height: 28px;
}
.rsp :deep(.rsp-row) {
  display: grid;
  grid-template-columns: 40px minmax(0, 1fr) 28px;
  align-items: center;
  min-height: 28px;
}
.rsp :deep(.rsp-row .l) {
  color: var(--muted);
}
.rsp :deep(.rsp-row .v) {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.rsp :deep(.rsp-row .all) {
  grid-column: 1 / -1;
}
.rsp-mu {
  color: var(--muted);
}
.rsp-link {
  height: 28px;
  padding: 0;
  border: 0;
  background: none;
  color: var(--accent);
  font: inherit;
  text-align: right;
  cursor: pointer;
}
.rsp-link:hover:not(:disabled) {
  text-decoration: underline;
}
.rsp-link:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
.rsp-link:disabled {
  cursor: default;
  opacity: 0.6;
}
/* a row's field and its 28 px action (the port, the page, the size) */
.rsp :deep(.p-inputtext.rsp-pf) {
  width: 100%;
  height: 28px;
  box-sizing: border-box;
  padding: 0 8px;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.rsp :deep(.p-inputtext.rsp-pf[aria-invalid='true']) {
  border-color: var(--danger);
}
.rsp :deep(.p-inputtext.rsp-pf:focus-visible) {
  outline: 2px solid var(--accent);
  outline-offset: 0;
}
.rsp :deep(.p-button.rsp-pgo) {
  justify-self: end;
}
.rsp :deep(.rsp-pgo svg) {
  width: 16px;
  height: 16px;
  flex: none;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.rsp-seg {
  position: relative;
  display: flex;
  height: 28px;
  box-sizing: border-box;
  padding: 1px;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
}
.rsp-sg {
  position: relative;
  flex: 1;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--muted);
  font: inherit;
  cursor: pointer;
  transition: color 180ms ease;
}
.rsp-sg:hover:not(:disabled) {
  background: color-mix(in srgb, var(--fg) 5%, transparent);
  color: var(--fg);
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
.rsp-note {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 4px;
  color: var(--muted);
}
.rsp-from {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.rsp-sg[aria-disabled='true'],
.rsp-sg[aria-disabled='true']:hover:not(:disabled) {
  background: transparent;
  color: var(--muted);
  opacity: 0.45;
  cursor: default;
}
.rsp-note.bad {
  color: var(--danger);
}
.rsp-note.warn {
  color: var(--warn);
}
.rsp-errw {
  display: grid;
  grid-template-rows: 0fr;
  opacity: 0;
  visibility: hidden;
  transition:
    grid-template-rows var(--motion) var(--ease),
    opacity var(--motion) var(--ease),
    visibility 0s var(--motion);
}
.rsp-errw > div {
  min-height: 0;
  overflow: hidden;
}
.rsp-errw.on {
  grid-template-rows: 1fr;
  opacity: 1;
  visibility: visible;
  transition:
    grid-template-rows var(--motion) var(--ease),
    opacity var(--motion) var(--ease);
}
.rsp-err {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin: 12px 0 0;
  padding: 6px 8px;
  border: 1px solid color-mix(in srgb, var(--danger) 50%, transparent);
  border-radius: 6px;
  background: color-mix(in srgb, var(--danger) 8%, transparent);
  overflow-wrap: anywhere;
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
  outline-offset: -2px;
}
.rsp-acts {
  display: flex;
  justify-content: flex-end;
  margin-top: 12px;
}
.rsp :deep(.p-button.rsp-go) {
  height: 28px;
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
.rsp :deep(.p-button.rsp-go[data-kind='busy']),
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
  .rsp-in,
  .rsp-spin {
    animation: none;
  }
  .rsp-errw,
  .rsp-errw.on {
    transition: none;
  }
}
</style>
