<script setup lang="ts">
// The title bar's "scenario #run ▾": the run being viewed; the scenarios, with two rows that add one
// (AddScenario: what was added opens, or a toast offers it once the list is closed); and the runs,
// newest first, the one the daemon hosts marked with its status and mode. Picking a run loads it;
// ⏭ on the timeline goes back to the hosted run. Esc, a click outside or the button again close it.
import Popover from 'primevue/popover'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { vTooltip } from '../directives/tooltip'
import { register } from '../domain/escStack'
import { runLabel } from '../domain/runStart'
import { useAddScenario } from '../stores/addScenario'
import { useConnection } from '../stores/connection'
import { useRun } from '../stores/run'
import { useToasts } from '../stores/toasts'
import AddScenario from './AddScenario.vue'
import LoadingSpin from './LoadingSpin.vue'

const props = defineProps<{ kind?: string }>()
const { t } = useI18n()
const run = useRun()
const conn = useConnection()
const add = useAddScenario()
const toasts = useToasts()

const btn = ref<HTMLButtonElement | null>(null)
const pop = ref<InstanceType<typeof Popover> | null>(null)
const open = ref(false)

// the scenario and run on screen; while others load, the ones asked for
const scenario = computed(() => run.switching?.scenario ?? run.doc?.scenario.id ?? run.wanted ?? null)
const viewed = computed(() => (run.switching ? run.switching.run : (run.doc?.run?.id ?? null)))
const label = (id: string) => (scenario.value ? runLabel(scenario.value, id) : id)
const name = computed(() => {
  const s = scenario.value
  if (!s) return '—'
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
    return { id, live, mode, st, word: st ? t(STATUS_WORD[st] ?? 'status.running') : '' }
  })
})

function toggle(e: Event): void {
  pop.value?.toggle(e, btn.value ?? undefined)
}
function onShow(): void {
  open.value = true
  void nextTick(() =>
    (document.querySelector<HTMLElement>('.rpk [data-run][aria-current="true"]') ?? document.querySelector<HTMLElement>('.rpk [data-run]'))?.focus({ preventScroll: true }),
  )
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
/** ↑ ↓ move along the list */
function onKey(e: KeyboardEvent): void {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
  const all = [...document.querySelectorAll<HTMLElement>('.rpk [data-run], .rpk [data-scenario], .rpk [data-add]:not(:disabled)')]
  const i = all.indexOf(e.target as HTMLElement)
  if (i < 0) return
  e.preventDefault()
  all[(i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus({ preventScroll: true })
}

/** installed, and not allowed to act yet */
const untrusted = (id: string) => conn.status.find((e) => e.id === id)?.trusted === false
function onHide(): void {
  open.value = false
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

const offEsc = register('popover', () => open.value, () => close(true))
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
      <div class="rpk-sec">{{ t('runs.scenarios') }} <span>{{ scenarios.length }}</span></div>
      <button
        v-for="s in scenarios"
        :key="'s:' + s"
        type="button"
        class="rpk-row"
        :data-scenario="s"
        :aria-current="s === scenario || undefined"
        @click="pickScenario(s)"
      >
        <i class="rpk-dot" :data-k="going(s).k" aria-hidden="true" />
        <b>{{ s }}</b>
        <span v-if="untrusted(s)" v-tooltip.bottom="t('runs.untrustedTip')" class="rpk-mt">{{ t('runs.untrusted') }}</span>
        <span class="rpk-st">{{ going(s).word }}</span>
        <svg v-if="s === scenario" class="rpk-ck" viewBox="0 0 16 16" :aria-label="t('runs.viewing')"><path d="M3.5 8.5l3 3 6-7" /></svg>
        <i v-else class="rpk-ck" aria-hidden="true" />
      </button>
      <AddScenario @leave="close(true)" />
      <div class="rpk-sec">{{ t('runs.list') }} <span>{{ rows.length }}</span></div>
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
        <span v-if="r.mode" class="rpk-mt" :data-mode="r.mode">{{ t(`start.modes.${r.mode}`) }}</span>
        <span class="rpk-st">{{ [r.word, i === 0 ? t('runs.newest') : ''].filter(Boolean).join(' · ') }}</span>
        <svg v-if="r.id === viewed" class="rpk-ck" viewBox="0 0 16 16" :aria-label="t('runs.viewing')"><path d="M3.5 8.5l3 3 6-7" /></svg>
        <i v-else class="rpk-ck" aria-hidden="true" />
      </button>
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
