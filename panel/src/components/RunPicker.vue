<script setup lang="ts">
// The title bar's "scenario #run ▾": the run being viewed; the scenarios, with two rows that add one
// (AddScenario: what was added opens, or a toast offers it once the list is closed); and the runs,
// newest first, the one the daemon hosts marked with its status and mode. Picking a run loads it;
// a version that went live and has not run is a row above them (`Not run`, tagged v2), and is what is viewed then;
// ⏭ on the timeline goes back to the hosted run. Esc, a click outside or the button again close it.
import { useEventListener } from '@vueuse/core'
import Popover from 'primevue/popover'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { vTooltip } from '../directives/tooltip'
import { register } from '../domain/escStack'
import { runLabel } from '../domain/runStart'
import { useAddScenario } from '../stores/addScenario'
import { useConnection } from '../stores/connection'
import { useRun } from '../stores/run'
import { useScenarioFolder } from '../stores/scenarioFolder'
import { useToasts } from '../stores/toasts'
import { useVersions } from '../stores/versions'
import AddScenario from './AddScenario.vue'
import LoadingSpin from './LoadingSpin.vue'

const props = defineProps<{ kind?: string }>()
const { t } = useI18n()
const run = useRun()
const conn = useConnection()
const add = useAddScenario()
const toasts = useToasts()
const folder = useScenarioFolder()
const versions = useVersions()

const btn = ref<HTMLButtonElement | null>(null)
const pop = ref<InstanceType<typeof Popover> | null>(null)
const open = ref(false)

// the scenario and run on screen; while others load, the ones asked for
const scenario = computed(() => run.switching?.scenario ?? run.doc?.scenario.id ?? run.wanted ?? null)
const viewed = computed(() => (run.switching ? run.switching.run : (run.doc?.run?.id ?? null)))
const label = (id: string) => (scenario.value ? runLabel(scenario.value, id) : id)
const name = computed(() => {
  const s = scenario.value
  if (!s) return run.none ? t('runs.scenarios') : '—'
  return viewed.value ? `${s} ${label(viewed.value)}` : s
})
const tip = computed(() =>
  !scenario.value ? null : viewed.value ? t('runs.tip', { s: scenario.value, r: label(viewed.value) }) : t('runs.tipScenario', { s: scenario.value }))
const aria = computed(() =>
  !scenario.value ? t('runs.ariaNone') : viewed.value ? t('runs.aria', { s: scenario.value, r: label(viewed.value) }) : t('runs.ariaScenario', { s: scenario.value }))
/** every scenario the daemon has (the snapshot lists them), the viewed one among them */
const scenarios = computed(() => {
  const ids = conn.status.map((e) => e.id)
  if (scenario.value && !ids.includes(scenario.value)) ids.unshift(scenario.value)
  return ids
})

const entry = computed(() => (scenario.value ? conn.status.find((e) => e.id === scenario.value) ?? null : null))
const STATUS_WORD: Record<string, string> = { running: 'status.running', held: 'status.held', yielded: 'status.held', paused: 'status.paused' }
/** a scenario's own run while it goes on, whether or not it is the one on screen */
const going = (id: string) => {
  const st = conn.status.find((e) => e.id === id)?.run_status ?? ''
  return st in STATUS_WORD ? { k: st, word: t(STATUS_WORD[st]) } : { k: 'off', word: '' }
}
const rows = computed(() => {
  // another scenario's runs are not known until it is read
  const ids = scenario.value === run.doc?.scenario.id ? [...(run.doc?.runs ?? [])] : []
  if (viewed.value && !ids.includes(viewed.value)) ids.push(viewed.value)
  const hosted = scenario.value === run.doc?.scenario.id ? run.hostedRun : null
  if (hosted && !ids.includes(hosted)) ids.push(hosted)
  return ids.reverse().map((id) => {
    const live = id === hosted
    const mode = live ? (entry.value?.mode ?? (id === viewed.value ? run.doc?.run?.mode : null) ?? null) : null
    const st = live ? entry.value?.run_status ?? 'running' : null
    return { id, live, mode, st, v: run.doc?.run_versions?.[id] ?? null, word: st ? t(STATUS_WORD[st] ?? 'status.running') : '' }
  })
})

// A form asked for from elsewhere: the list opens on it, at this button. Popover takes the press
// that asked for its opener (`currentTarget`), so the same press is not a click outside it.
/** the live version, while it has not run: a row above the runs, which ▶ turns into one */
const unrun = computed(() =>
  !!run.doc?.versions.unrun && scenario.value === run.doc.scenario.id && !run.hostedRun ? versions.live : null)

watch(() => add.asked, (a) => {
  if (!a) return
  add.asked = null
  if (open.value) void nextTick(() => document.querySelector<HTMLElement>('.rpk form input')?.focus({ preventScroll: true }))
  else pop.value?.show({ currentTarget: a.from } as unknown as Event, btn.value ?? undefined)
})

function toggle(e: Event): void {
  pop.value?.toggle(e, btn.value ?? undefined)
}
function onShow(): void {
  open.value = true
  void folder.reread(true)
  void nextTick(() => {
    // a scenario without runs, or one still loading, has no run row to start from
    const at = ['form input', '[data-live][aria-current="true"]', '[data-run][aria-current="true"]', '[data-run]', '[data-scenario][aria-current="true"]', '[data-scenario]', '[data-add]']
    for (const q of at) {
      const el = document.querySelector<HTMLElement>(`.rpk ${q}`)
      if (el) return el.focus({ preventScroll: true })
    }
  })
}
function close(focus: boolean): void {
  pop.value?.hide()
  open.value = false
  if (focus) btn.value?.focus({ preventScroll: true })
}
function pickScenario(id: string): void {
  close(true)
  if (id !== scenario.value) run.pickScenario(id)
}
function pick(id: string): void {
  close(true)
  const s = scenario.value
  if (s && id !== viewed.value) void run.load(s, id)
}
function pickLive(): void {
  close(true)
  const s = scenario.value
  if (s && viewed.value) void run.load(s)
}
/** ↑ ↓ move along the list */
function onKey(e: KeyboardEvent): void {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
  const all = [...document.querySelectorAll<HTMLElement>('.rpk [data-live], .rpk [data-run], .rpk [data-scenario], .rpk [data-add]:not(:disabled)')]
  const i = all.indexOf(e.target as HTMLElement)
  if (i < 0) return
  e.preventDefault()
  all[(i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus({ preventScroll: true })
}

/** it came from somewhere else, and was not trusted yet */
const untrusted = (id: string) => conn.status.find((e) => e.id === id)?.trusted === false
function onHide(): void {
  open.value = false
  asking.value = null
  add.close()
}
watch(() => add.done, (d) => {
  if (!d) return
  if (open.value) return pickScenario(d.id)
  toasts.show(t(`runs.add.${d.kind}Done`, { s: d.id }), { label: t('runs.add.open'), undo: () => run.pickScenario(d.id) })
})
watch(() => add.failed, () => {
  if (!open.value && add.problem) toasts.show(t(`runs.add.err.${add.problem.key}`, add.problem.args))
})

// something may have been put in the folder by hand meanwhile
useEventListener(window, 'focus', () => void (open.value && folder.reread(true)))
const rowOf = (id: string) => document.querySelector<HTMLElement>(`.rpk [data-scenario="${CSS.escape(id)}"]`)
/** the scenario asked about before it is deleted: its disk has no recycle bin, so nothing could undo it */
const asking = ref<string | null>(null)
/** Fold the question; the keyboard goes back to its line. */
function unask(): void {
  const id = asking.value
  asking.value = null
  if (id) void nextTick(() => rowOf(id)?.focus({ preventScroll: true }))
}
/** Delete a scenario; the keyboard goes on to the one that takes its place. Where nothing could undo
 * it, the first press unfolds a question under its line (a second one folds it), and `sure` deletes. */
async function del(id: string, sure = false): Promise<void> {
  if (!sure && folder.noBin(id)) {
    if (asking.value === id) return unask()
    if (folder.deleting || folder.kept(id, scenario.value)) return
    asking.value = id
    await nextTick()
    return rowOf(id)?.closest('.rpk-ln')?.querySelector<HTMLElement>('[data-a="delete-yes"]')?.focus({ preventScroll: true })
  }
  const i = scenarios.value.indexOf(id)
  if (!(await folder.remove(id, scenario.value))) return void (asking.value === id && unask())
  if (asking.value === id) asking.value = null
  if (!open.value) return
  const left = scenarios.value.filter((s) => s !== id)
  const next = left[Math.min(i, left.length - 1)]
  await nextTick()
  const all = [...document.querySelectorAll<HTMLElement>('.rpk [data-scenario]')]
  all.find((e) => e.dataset.scenario === next)?.focus({ preventScroll: true })
}

const offEsc = register('popover', () => open.value, () => (asking.value ? unask() : close(true)))
onBeforeUnmount(offEsc)
</script>

<template>
  <button
    ref="btn"
    v-tooltip.bottom="tip"
    type="button"
    class="scn"
    :data-k="props.kind ?? 'idle'"
    aria-haspopup="dialog"
    :aria-expanded="open"
    :aria-busy="!!run.switching || undefined"
    :aria-label="aria"
    @click="toggle"
  >
    <LoadingSpin v-if="run.switching" :delay="0" :size="10" />
    <span v-else class="scn-dot" aria-hidden="true" />
    <span class="scn-name">{{ name }}</span>
    <svg class="scn-caret" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6l4 4 4-4" /></svg>
  </button>
  <Popover ref="pop" :close-on-escape="false" @show="onShow" @hide="onHide">
    <div class="rpk" role="dialog" :aria-label="t('runs.list')" @keydown="onKey">
      <div class="rpk-sec rpk-top">
        {{ t('runs.scenarios') }} <span>{{ scenarios.length }}</span>
        <button
          v-tooltip.bottom="t('runs.keep.folder')"
          type="button"
          class="rpk-ib"
          data-a="folder"
          :aria-label="t('runs.keep.folder')"
          :disabled="conn.offline"
          @click="folder.show()"
        >
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 12.5v-9h4l1.5 2H14v7z" /></svg>
        </button>
        <button
          v-tooltip.bottom="t('runs.keep.reread')"
          type="button"
          class="rpk-ib"
          data-a="reread"
          :aria-label="t('runs.keep.reread')"
          :aria-busy="folder.rereading || undefined"
          :disabled="conn.offline"
          @click="folder.reread()"
        >
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M13 8a5 5 0 1 1-1.5-3.6M13 2.5V5h-2.5" /></svg>
        </button>
      </div>
      <TransitionGroup name="rpk-ln" tag="div">
        <div v-for="s in scenarios" :key="s" class="rpk-ln" :data-going="folder.deleting === s || undefined">
          <div class="rpk-lni">
            <button
              type="button"
              class="rpk-row"
              :data-scenario="s"
              :aria-current="s === scenario || undefined"
              @click="pickScenario(s)"
              @keydown.delete.prevent="del(s)"
            >
              <i class="rpk-dot" :data-k="going(s).k" aria-hidden="true" />
              <b>{{ s }}</b>
              <span v-if="untrusted(s)" v-tooltip.bottom="t('trust.first')" class="rpk-mt">{{ t('runs.untrusted') }}</span>
              <span class="rpk-st">{{ going(s).word }}</span>
              <svg v-if="s === scenario" class="rpk-ck" viewBox="0 0 16 16" :aria-label="t('runs.viewing')"><path d="M3.5 8.5l3 3 6-7" /></svg>
              <i v-else class="rpk-ck" aria-hidden="true" />
            </button>
            <button
              v-tooltip.bottom="t(`runs.keep.${folder.kept(s, scenario) ?? (folder.noBin(s) ? 'delTipNoBin' : 'delTip')}`)"
              type="button"
              class="rpk-ib rpk-del"
              data-a="delete"
              tabindex="-1"
              :aria-label="t(folder.noBin(s) ? 'runs.keep.delNoBin' : 'runs.keep.del')"
              :aria-expanded="folder.noBin(s) ? asking === s : undefined"
              :aria-disabled="!!folder.kept(s, scenario) || undefined"
              @click.stop="del(s)"
            >
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 4.5h10M6.5 4.5v-2h3v2M4.5 4.5l.5 9h6l.5-9M7 7v4M9 7v4" /></svg>
            </button>
            <!-- no recycle bin on its disk: the one question, folded under the line it is about -->
            <div v-if="folder.noBin(s)" class="rpk-ask" :data-on="asking === s" :inert="asking !== s || undefined">
              <div class="rpk-aski">
                <div class="rpk-askc" role="group" :aria-labelledby="`rpk-ask-${s}`">
                  <span :id="`rpk-ask-${s}`" class="rpk-askt">{{ t('runs.keep.askNoBin', { s }) }}</span>
                  <span class="rpk-askb">
                    <button
                      type="button"
                      class="rpk-danger solid"
                      data-a="delete-yes"
                      :aria-disabled="folder.deleting === s || undefined"
                      @click="del(s, true)"
                    >
                      <LoadingSpin v-if="folder.deleting === s" :delay="0" :size="10" />
                      <span>{{ t('runs.keep.yes') }}</span>
                    </button>
                    <button type="button" class="rpk-plain" data-a="delete-no" :aria-disabled="folder.deleting === s || undefined" @click="folder.deleting !== s && unask()">
                      {{ t('runs.keep.no') }}
                    </button>
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </TransitionGroup>
      <AddScenario @leave="close(true)" />
      <div v-if="!run.none" class="rpk-sec" data-list>{{ t('runs.list') }} <span>{{ rows.length }}</span></div>
      <div class="rpk-runs">
        <button v-if="unrun !== null" type="button" class="rpk-row" data-live :aria-current="!viewed || undefined" @click="pickLive">
          <i class="rpk-dot" data-k="off" aria-hidden="true" />
          <b>{{ t('runs.unrun') }}</b>
          <span class="rpk-v"><span class="rpk-mt">v{{ unrun }}</span></span>
          <span class="rpk-more" />
          <svg v-if="!viewed" class="rpk-ck" viewBox="0 0 16 16" :aria-label="t('runs.viewing')"><path d="M3.5 8.5l3 3 6-7" /></svg>
          <i v-else class="rpk-ck" aria-hidden="true" />
        </button>
        <button
          v-for="(r, i) in rows"
          :key="r.id"
          type="button"
          class="rpk-row"
          :data-run="r.id"
          :data-running="r.live || undefined"
          :aria-current="r.id === viewed || undefined"
          @click="pick(r.id)"
        >
          <i class="rpk-dot" :data-k="r.st ?? 'off'" aria-hidden="true" />
          <b>{{ label(r.id) }}</b>
          <span class="rpk-v"><span v-if="r.v" class="rpk-mt">v{{ r.v }}</span></span>
          <span class="rpk-more">
            <span v-if="r.mode" class="rpk-mt" :data-mode="r.mode">{{ t(`start.modes.${r.mode}`) }}</span>
            <span class="rpk-st">{{ [r.word, i === 0 && unrun === null ? t('runs.newest') : ''].filter(Boolean).join(' · ') }}</span>
          </span>
          <svg v-if="r.id === viewed" class="rpk-ck" viewBox="0 0 16 16" :aria-label="t('runs.viewing')"><path d="M3.5 8.5l3 3 6-7" /></svg>
          <i v-else class="rpk-ck" aria-hidden="true" />
        </button>
      </div>
    </div>
  </Popover>
</template>

<style scoped>
.scn {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 6px 0 4px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--fg);
  font: inherit;
  font-weight: 600;
  min-width: 0;
  max-width: 40%;
  flex: 0 1 auto;
  cursor: pointer;
  --c: var(--muted);
}
.scn:hover {
  background: color-mix(in srgb, var(--fg) 7%, transparent);
}
.scn[aria-expanded='true'],
.scn:active {
  background: color-mix(in srgb, var(--fg) 12%, transparent);
}
.scn:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
.scn[data-k='running'] { --c: var(--ok) }
.scn[data-k='waiting'] { --c: var(--warn) }
.scn[data-k='failed'],
.scn[data-k='unreadable'],
.scn[data-k='paused'] { --c: var(--danger) }
.scn[data-k='held'] { --c: var(--past) }
.scn-dot {
  width: 8px;
  height: 8px;
  flex: none;
  border-radius: 50%;
  background: var(--c);
  transition: background-color var(--motion) var(--ease);
}
.scn-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.scn-caret {
  width: 12px;
  height: 12px;
  flex: none;
  fill: none;
  stroke: var(--muted);
  stroke-width: 1.6;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.rpk {
  width: min(300px, calc(100vw - 16px));
  max-height: min(60vh, 420px);
  overflow: auto;
  box-sizing: border-box;
  padding: 6px;
  font-size: 12px;
}
.rpk-sec {
  margin: 2px 0 4px;
  padding-left: 6px;
  font-size: 11px;
  font-weight: 600;
  color: var(--muted);
}
.ads + .rpk-sec {
  margin-top: 8px;
}
.rpk-sec span {
  font-weight: 400;
}
.rpk-top {
  display: flex;
  align-items: center;
  gap: 4px;
  height: 24px;
}
.rpk-top span {
  flex: 1;
}
.rpk-ib {
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  flex: none;
  padding: 0;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--muted);
  cursor: pointer;
}
.rpk-ib svg {
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.rpk-ib:hover:not([aria-disabled='true'], :disabled) {
  background: color-mix(in srgb, var(--fg) 9%, transparent);
  color: var(--fg);
}
.rpk-ib:active:not([aria-disabled='true'], :disabled) {
  background: color-mix(in srgb, var(--fg) 15%, transparent);
}
.rpk-ib:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
.rpk-ib[aria-busy='true'] svg {
  animation: rpk-turn 0.7s linear infinite;
}
@keyframes rpk-turn {
  to {
    transform: rotate(360deg);
  }
}
/* a scenario's line: ✓'s place turns into the bin while the line is pointed at */
.rpk-ln {
  display: grid;
  grid-template-rows: 1fr;
}
.rpk-lni {
  position: relative;
  min-height: 0;
  overflow: hidden;
}
.rpk-del {
  position: absolute;
  top: 2px;
  right: 1px;
  opacity: 0;
  transition: opacity var(--motion) var(--ease);
}
.rpk-lni .rpk-ck {
  transition: opacity var(--motion) var(--ease);
}
.rpk-ln:hover .rpk-del,
.rpk-ln:focus-within .rpk-del {
  opacity: 1;
}
.rpk-ln:hover .rpk-ck,
.rpk-ln:focus-within .rpk-ck {
  opacity: 0;
}
.rpk-del:hover:not([aria-disabled='true']) {
  color: var(--danger);
}
.rpk-ln:hover .rpk-del[aria-disabled='true'],
.rpk-ln:focus-within .rpk-del[aria-disabled='true'] {
  opacity: 0.4;
  cursor: default;
}
.rpk-ln[data-going] {
  opacity: 0.5;
}
/* the question unfolds under its line and folds away again the same way, however it is closed; it is
   inside the line, so a deleted line folds with its question as one */
.rpk-ask {
  display: grid;
  grid-template-rows: 0fr;
  opacity: 0;
  transition:
    grid-template-rows var(--motion) var(--ease),
    opacity var(--motion) var(--ease);
}
.rpk-ask[data-on='true'] {
  grid-template-rows: 1fr;
  opacity: 1;
}
.rpk-aski {
  min-height: 0;
  overflow: hidden;
}
.rpk-askc {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding: 2px 0 6px 20px;
}
.rpk-askt {
  flex: 1 1 160px;
  line-height: 16px;
}
/* the two buttons stay together at the end, on the question's line or under it */
.rpk-askb {
  display: flex;
  gap: 6px;
  margin-left: auto;
}
.rpk-ln:has(.rpk-ask[data-on='true']) .rpk-del {
  opacity: 1;
  color: var(--danger);
}
.rpk-ln:has(.rpk-ask[data-on='true']) .rpk-ck {
  opacity: 0;
}
/* the buttons of Settings > Advanced's "clear now" question: solid red, and a plain one */
.rpk-danger,
.rpk-plain {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 24px;
  padding: 0 10px;
  border: 1px solid var(--danger);
  border-radius: 6px;
  background: none;
  color: var(--danger);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}
.rpk-danger.solid {
  background: var(--danger);
  color: var(--bg);
}
.rpk-plain {
  border-color: var(--border);
  color: var(--fg);
  font-weight: 400;
}
.rpk-danger[aria-disabled='true'],
.rpk-plain[aria-disabled='true'] {
  opacity: 0.45;
  cursor: default;
}
.rpk-danger:focus-visible,
.rpk-plain:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
.rpk-ln-enter-active,
.rpk-ln-leave-active {
  transition:
    grid-template-rows var(--motion) var(--ease),
    opacity var(--motion) var(--ease);
}
.rpk-ln-enter-from,
.rpk-ln-leave-to {
  grid-template-rows: 0fr;
  opacity: 0;
}
@media (hover: none) {
  .rpk-del {
    opacity: 1;
  }
  .rpk-lni .rpk-ck {
    margin-right: 22px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .rpk-ln-enter-active,
  .rpk-ln-leave-active,
  .rpk-del,
  .rpk-ask,
  .rpk-lni .rpk-ck {
    transition: none;
  }
  .rpk-ib[aria-busy='true'] svg {
    animation-duration: 2s;
  }
}
.rpk-row {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  min-height: 28px;
  padding: 0 6px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--fg);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.rpk-row:hover {
  background: color-mix(in srgb, var(--fg) 5%, transparent);
}
.rpk-row[aria-current='true'],
.rpk-row:active {
  background: color-mix(in srgb, var(--fg) 10%, transparent);
}
.rpk-row:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
.rpk-row b {
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
/* one grid for all the runs: their versions stand under one another, whatever the names' lengths */
.rpk-runs {
  display: grid;
  grid-template-columns: auto max-content max-content minmax(0, 1fr) auto;
  column-gap: 6px;
}
.rpk-runs .rpk-row {
  display: grid;
  grid-column: 1 / -1;
  grid-template-columns: subgrid;
}
.rpk-v {
  display: flex;
  font-variant-numeric: tabular-nums;
}
.rpk-more {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.rpk-dot {
  width: 8px;
  height: 8px;
  flex: none;
  border-radius: 50%;
  background: var(--border-strong);
}
.rpk-dot[data-k='running'] { background: var(--ok) }
.rpk-dot[data-k='held'],
.rpk-dot[data-k='yielded'] { background: var(--past) }
.rpk-dot[data-k='paused'] { background: var(--danger) }
.rpk-mt {
  flex: none;
  padding: 0 5px;
  border: 1px solid var(--border-strong);
  border-radius: 4px;
  color: var(--muted);
  font-size: 10.5px;
  line-height: 16px;
}
.rpk-mt[data-mode='safe'] {
  border-color: color-mix(in srgb, var(--safe) 55%, transparent);
  color: var(--safe);
}
.rpk-mt[data-mode='live'] {
  border-color: color-mix(in srgb, var(--danger) 60%, transparent);
  color: var(--danger);
}
.rpk-st {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--muted);
}
.rpk-ck {
  width: 14px;
  height: 14px;
  flex: none;
  fill: none;
  stroke: var(--accent);
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
</style>
