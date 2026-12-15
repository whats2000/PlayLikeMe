<script setup lang="ts">
import Button from 'primevue/button'
import Popover from 'primevue/popover'
import { vTooltip } from '../directives/tooltip'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRunStatus } from '../composables/useRunStatus'
import { register } from '../domain/escStack'
import { runLabel } from '../domain/runStart'
import { useConnection } from '../stores/connection'
import { useLayout } from '../stores/layout'
import { HOSTED, useRun } from '../stores/run'
import { useRunStart } from '../stores/runStart'
import { useAgent } from '../stores/agent'
import AgentComposer from './AgentComposer.vue'
import RunControls from './RunControls.vue'
import RunPicker from './RunPicker.vue'
import RunStartPopover from './RunStartPopover.vue'
import SettingsMenu from './SettingsMenu.vue'
import StatusSentence from './StatusSentence.vue'
import VersionChip from './VersionChip.vue'

const emit = defineEmits<{ 'open-run-start': [] }>()
const { t } = useI18n()
const layout = useLayout()
const run = useRun()
const conn = useConnection()
const rs = useRunStart()
const { status } = useRunStatus()
const agent = useAgent()

// a stuck run (failed) offers Debug with agent: the composer opens on it with the reason attached
const stuck = computed(() => status.value.kind === 'failed')
function debug(): void {
  const s = status.value
  agent.debug(s.wait ? t('status.timeout') : s.reason)
}

const inspTip = computed(() => (layout.inspectorOpen ? t('inspector.hide') : t('inspector.show')))

// The hosted run's mode, always in sight after the status: the viewed run's own, or (viewing
// another) the hosted run's, named.
const tag = computed(() => {
  const d = run.doc
  const r = d?.run
  if (!d) return null
  if (r?.kind && HOSTED.includes(r.status ?? '') && r.mode && !run.elsewhere) {
    return { mode: r.mode, text: t(`start.modes.${r.mode}`), tip: t('start.tagTip', { r: runLabel(d.scenario.id, r.id), d: t(`start.modeTip.${r.mode}`) }) }
  }
  const h = run.hostedRun
  const m = conn.status.find((e) => e.id === d.scenario.id)?.mode
  if (!run.elsewhere || !h || !m) return null
  const name = runLabel(d.scenario.id, h)
  const viewed = r ? runLabel(d.scenario.id, r.id) : '—'
  return {
    mode: m,
    text: `${name} · ${t(`start.modes.${m}`)}`,
    tip: `${t('start.tagTip', { r: name, d: t(`start.modeTip.${m}`) })}\n${t('start.tagElsewhere', { v: viewed, r: name })}`,
  }
})

// -- ▶ opens the start popover, grown from it ---------------------------------------------------------
const bar = ref<HTMLElement | null>(null)
const startPop = ref<InstanceType<typeof Popover> | null>(null)
const startBody = ref<InstanceType<typeof RunStartPopover> | null>(null)
const mainBtn = () => bar.value?.querySelector<HTMLElement>('.rc .rc-w:last-child button') ?? null

function onStart(e?: Event): void {
  emit('open-run-start')
  const anchor = mainBtn()
  if (!anchor) return
  startPop.value?.toggle(e ?? new MouseEvent('click'), anchor)
}
function onShow(): void {
  if (!rs.isOpen) rs.open()
  mainBtn()?.setAttribute('aria-expanded', 'true')
  void nextTick(() => startBody.value?.focusIn())
}
function onHide(): void {
  mainBtn()?.setAttribute('aria-expanded', 'false')
  rs.close()
}
/** the box closes (Esc, a start done, a run followed): the keyboard goes back to ▶ (now ⏸ if a run began) */
watch(
  () => rs.isOpen,
  async (on) => {
    if (on) return
    const inside = !!document.activeElement?.closest?.('.rsp') || document.activeElement === document.body
    startPop.value?.hide()
    await nextTick()
    if (inside) mainBtn()?.focus({ preventScroll: true })
  },
)
const offEsc = register('popover', () => rs.isOpen, () => rs.close())
onBeforeUnmount(offEsc)
</script>

<template>
  <div ref="bar" class="region tb" data-region="titlebar" :aria-label="t('region.titlebar')">
    <RunPicker :kind="status.kind" />
    <StatusSentence :status="status" />
    <span v-if="tag" v-tooltip.bottom="tag.tip" class="mt" :data-mode="tag.mode" tabindex="0">{{ tag.text }}</span>
    <button v-if="stuck" v-tooltip.bottom="t('ag.debugTip')" type="button" class="tb-debug" :aria-label="t('ag.debug')" @click="debug">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 8V4H8" /><rect width="16" height="12" x="4" y="8" rx="2" /><path d="M2 14h2M20 14h2M15 13v2M9 13v2" />
      </svg>
      <span>{{ t('ag.debug') }}</span>
    </button>
    <span class="tb-gap" />
    <VersionChip />
    <RunControls @open-run-start="onStart" />
    <Popover ref="startPop" :close-on-escape="false" @show="onShow" @hide="onHide">
      <RunStartPopover ref="startBody" />
    </Popover>
    <AgentComposer />
    <Button
      v-tooltip.bottom="inspTip"
      class="tb-insp"
      variant="text"
      severity="secondary"
      size="small"
      :aria-label="inspTip"
      :aria-pressed="layout.inspectorOpen"
      @click="layout.toggle()"
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" />
        <path v-if="layout.dock === 'bottom'" d="M1.5 9.5h13" />
        <path v-else-if="layout.dock === 'left'" d="M6 2.5v11" />
        <path v-else d="M10 2.5v11" />
      </svg>
    </Button>
    <SettingsMenu />
  </div>
</template>

<style scoped>
.tb {
  height: 2.5rem;
  flex: none;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 6px 0 8px;
  min-width: 0;
  white-space: nowrap;
  border-bottom: 1px solid var(--border);
  background: var(--side);
}
.tb-gap {
  flex: 1 1 0;
  min-width: 0;
}
.mt {
  flex: none;
  padding: 0 6px;
  border: 1px solid var(--border-strong);
  border-radius: 4px;
  color: var(--muted);
  font-size: 11px;
  font-weight: 600;
  line-height: 18px;
  white-space: nowrap;
}
.mt:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
.mt[data-mode='safe'] {
  border-color: color-mix(in srgb, var(--safe) 55%, transparent);
  background: color-mix(in srgb, var(--safe) 8%, transparent);
  color: var(--safe);
}
.mt[data-mode='live'] {
  border-color: color-mix(in srgb, var(--danger) 60%, transparent);
  background: color-mix(in srgb, var(--danger) 10%, transparent);
  color: var(--danger);
}
@media (max-width: 480px) {
  .mt {
    padding: 0 4px;
    font-size: 10.5px;
  }
}
/* the panel's outlined button (the inspector's 進入): icon and word, 26 px; icon only when narrow */
.tb-debug {
  display: inline-flex;
  align-items: center;
  flex: none;
  gap: 6px;
  height: 26px;
  padding: 0 10px;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  background: var(--card);
  color: var(--fg);
  font: inherit;
  font-size: 12px;
  white-space: nowrap;
  cursor: pointer;
  box-sizing: border-box;
}
.tb-debug:hover {
  background: color-mix(in srgb, var(--fg) 7%, var(--card));
}
.tb-debug:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
.tb .tb-debug svg {
  width: 14px;
  height: 14px;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
@media (max-width: 750px) {
  .tb-debug {
    padding: 0 6px;
  }
  .tb-debug span {
    display: none;
  }
}
.tb-insp[aria-pressed='true'] {
  background: color-mix(in srgb, var(--fg) 10%, transparent);
}
.tb-insp {
  width: 28px;
  height: 28px;
  padding: 0;
  flex: none;
}
.tb svg {
  width: 16px;
  height: 16px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.4;
}
</style>
