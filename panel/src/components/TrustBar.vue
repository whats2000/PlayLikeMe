<script setup lang="ts">
// The trust bar: a scenario that came from somewhere else is asked about here, under the title bar
// and over its graph, which can be looked through meanwhile. 信任 installs what its own nodes need
// first: 取消 while it does, and why with 除錯 and 重試 when that failed. It goes once it is trusted,
// and never comes back for that scenario. A review's bar sits below it.
// What it says stays drawn while it slides shut. Just after it comes, or turns to another scenario
// under the pointer, a press was meant for what was there before and does nothing.
import Button from 'primevue/button'
import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { motionMs } from '../canvas/motion'
import { vTooltip } from '../directives/tooltip'
import { useCode } from '../stores/code'
import { useConnection } from '../stores/connection'
import { READY_GUARD_MS } from '../stores/runStart'
import { useScenarioFolder } from '../stores/scenarioFolder'
import { useTrust } from '../stores/trust'
import AgentDebugButton from './AgentDebugButton.vue'
import LoadingSpin from './LoadingSpin.vue'

const { t } = useI18n()
const conn = useConnection()
const trust = useTrust()
const code = useCode()
const folder = useScenarioFolder()

/** the scenario asked to be deleted for good: its disk has no recycle bin, so that is asked first */
const sure = ref<string | null>(null)

type Phase = 'ask' | 'installing' | 'failed' | 'sure'
interface View {
  id: string
  phase: Phase
  code: boolean
  from: string
  busy: boolean
  cancelling: boolean
  why: string
}
const now = computed<View | null>(() => {
  const e = trust.asked
  if (!e) return null
  const w = trust.at(e.id)
  const code = !!e.code
  // with nothing of its own there is nothing to install: 信任 itself shows that it is being done
  const phase: Phase = w.busy ? (code ? 'installing' : 'ask') : sure.value === e.id ? 'sure' : w.why ? 'failed' : 'ask'
  return { id: e.id, phase, code, from: trust.from(e.id), busy: w.busy, cancelling: w.cancelling, why: w.why ? trust.failure(e.id) : '' }
})
/** what is drawn: the last thing asked, while the bar slides shut */
const view = shallowRef<View | null>(now.value)
watch(now, (v) => void (v && (view.value = v)), { flush: 'sync' })

const root = ref<HTMLElement | null>(null)
const region = ref<HTMLElement | null>(null)
/** until then a press may still be meant for what was here before */
let settled = 0
watch(
  () => now.value?.id ?? null,
  (id) => {
    if (id) settled = Date.now() + READY_GUARD_MS
    sure.value = null
  },
)
// where it is narrow what it says takes one row or two: the bar grows or folds to that, it does not jump
// (two sources: the list read again says nothing new)
const says = [() => now.value?.id ?? null, () => now.value?.phase ?? null] as const
let from = 0
watch(says, () => void (from = root.value?.getBoundingClientRect().height ?? 0), { flush: 'pre' })
watch(
  says,
  ([id], [was]) => {
    const el = root.value
    const to = region.value?.getBoundingClientRect().height ?? 0
    if (!el || !id || !was || from === to || !motionMs()) return
    el.animate([{ height: `${from}px` }, { height: `${to}px` }], { duration: motionMs(), easing: 'ease-out' })
  },
  { flush: 'post' },
)
// what the keyboard was on goes when the bar says something else: it stays in the bar, and once the
// bar is gone it is on ▶ (which works now), or on the scenario's name when another one is shown
watch(
  says,
  async ([id], [was]) => {
    if (!root.value?.contains(document.activeElement)) return
    await nextTick()
    if (id) return region.value?.focus({ preventScroll: true })
    const next = was && !trust.waits(was) && conn.status.some((e) => e.id === was) ? '[data-a="start"]' : '.scn'
    document.querySelector<HTMLElement>(`[data-region="titlebar"] ${next}`)?.focus({ preventScroll: true })
  },
)

/** what each button does, but for a press that came too soon and while the engine cannot hear it */
function act(run: (id: string) => unknown): void {
  const id = now.value?.id
  if (id && Date.now() >= settled) void run(id)
}
function online(run: (id: string) => unknown): void {
  if (!conn.offline) act(run)
}
const remove = (id: string) => (folder.noBin(id) && sure.value !== id ? (sure.value = id) : trust.remove(id))
const removeTip = computed(() => {
  if (conn.offline) return t('ctl.offline')
  const id = view.value?.id
  return t(id && folder.noBin(id) ? 'runs.keep.delNoBin' : 'runs.keep.del')
})
/** 看程式碼 shows it, and pressed again closes it */
const see = () => (code.shown ? code.close() : void code.open())
const offTip = computed(() => (conn.offline ? t('ctl.offline') : undefined))
/** a key held down presses once: the next thing under it may be another scenario's */
function onKey(e: KeyboardEvent): void {
  if (e.repeat && (e.key === 'Enter' || e.key === ' ')) e.preventDefault()
}
</script>

<template>
  <div ref="root" class="trb-w" :class="{ on: now }" :inert="!now || undefined" @keydown.capture="onKey">
    <div class="trb-in">
      <div v-if="view" ref="region" class="trb" role="region" tabindex="-1" :aria-label="t('trust.region')" :data-phase="view.phase">
        <span v-if="view.phase === 'installing'" class="trb-l" role="status">
          <LoadingSpin :delay="0" :size="14" /><span>{{ t('trust.installing') }}</span>
        </span>
        <span v-else-if="view.phase === 'failed'" class="trb-l trb-bad" role="alert">
          <span :data-mark="trust.failRef(view.id)" :data-mark-name="t('trust.failMark')">{{ view.why }}</span>
        </span>
        <span v-else-if="view.phase === 'sure'" class="trb-l" role="alert">{{ t('runs.keep.askNoBin', { s: view.id }) }}</span>
        <span v-else class="trb-l">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 5 6v5c0 4.6 2.9 8 7 10 4.1-2 7-5.4 7-10V6z" /></svg>
          <span v-tooltip.bottom="view.from || undefined" class="trb-say" :tabindex="view.from ? 0 : undefined">{{ t(view.code ? 'trust.code' : 'trust.plain') }}</span>
          <span class="trb-from">{{ view.from }}</span>
        </span>

        <span v-if="view.phase === 'installing'" class="trb-r">
          <Button class="trb-alt" size="small" data-a="cancel" :aria-disabled="view.cancelling || undefined" @click="act(trust.cancel)">{{ t('trust.cancel') }}</Button>
        </span>
        <span v-else-if="view.phase === 'sure'" class="trb-r">
          <Button class="trb-alt" size="small" data-a="keep" @click="sure = null">{{ t('runs.keep.no') }}</Button>
          <Button v-tooltip.bottom="offTip" class="trb-danger" size="small" data-a="remove-yes" :aria-disabled="conn.offline || undefined" @click="online(trust.remove)">
            {{ t('runs.keep.yes') }}
          </Button>
        </span>
        <span v-else class="trb-r">
          <AgentDebugButton v-if="view.phase === 'failed'" class="trb-debug" :tip="t('trust.debugTip')" :act="() => act(trust.debug)" />
          <template v-else-if="view.code">
            <Button class="trb-link" variant="link" size="small" data-a="code" :aria-pressed="!!code.shown" @click="act(see)">{{ t('trust.see') }}</Button>
            <Button class="trb-link" variant="link" size="small" data-a="ask" @click="act(trust.askAi)">{{ t('trust.askAi') }}</Button>
          </template>
          <Button v-tooltip.bottom="removeTip" class="trb-alt" size="small" data-a="remove" :aria-disabled="conn.offline || undefined" @click="online(remove)">
            {{ t('trust.remove') }}
          </Button>
          <Button
            v-tooltip.bottom="offTip"
            class="trb-yes"
            size="small"
            data-a="trust"
            :aria-disabled="conn.offline || undefined"
            :aria-busy="view.busy || undefined"
            @click="online(trust.trust)"
          >
            <LoadingSpin v-if="view.busy" :delay="0" />
            <span>{{ t(view.phase === 'failed' ? 'trust.retry' : 'trust.yes') }}</span>
          </Button>
        </span>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* slides down out of the title bar to the height its row (or, where it is narrow, its rows) takes:
   its content keeps to the bottom edge */
.trb-w {
  flex: none;
  display: grid;
  grid-template-rows: 0fr;
}
/* with the offline greying of every region (App), whose own rule has the same weight and comes later */
.trb-w.region {
  transition:
    grid-template-rows var(--motion) var(--ease),
    filter var(--motion) var(--ease),
    opacity var(--motion) var(--ease);
}
.trb-w.on {
  grid-template-rows: 1fr;
}
.trb-in {
  min-height: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  container-type: inline-size;
}
.trb {
  flex: none;
  box-sizing: border-box;
  min-height: 36px;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 10px;
  padding: 3px 6px 4px 10px;
  border-bottom: 1px solid var(--border);
  background: color-mix(in srgb, var(--warn) 9%, var(--side));
  color: var(--fg);
  font-size: 12.5px;
  outline: none;
}
.trb:focus-visible {
  box-shadow: inset 0 0 0 2px var(--accent);
}
.trb-l {
  flex: 1 1 295px;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 6px;
}
.trb-bad {
  color: var(--danger);
}
/* room between the words and a mark's outline */
.trb-bad > span {
  margin: 0 -5px;
  padding: 2px 5px;
}
.trb-l > svg {
  flex: none;
  width: 14px;
  height: 14px;
  fill: none;
  stroke: var(--warn);
  stroke-width: 2;
  stroke-linejoin: round;
}
.trb-say:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.trb-from {
  flex: 0 1 auto;
  min-width: 0;
  margin-left: 4px;
  overflow: hidden;
  color: var(--muted);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
  user-select: text;
}
.trb-r {
  flex: none;
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 8px;
}
/* as high as the bar's own buttons */
.trb .trb-debug {
  height: 28px;
}
.trb :deep(.p-button) {
  height: 28px;
  min-width: 52px;
  gap: 6px;
  padding: 0 12px;
  border-radius: 6px;
  font-size: 12px;
}
.trb :deep(.p-button.trb-link) {
  min-width: 0;
  padding: 0 2px;
  border: 0;
  background: none;
  color: var(--accent);
  font-weight: 400;
}
.trb :deep(.p-button.trb-link:hover) {
  text-decoration: underline;
}
.trb :deep(.p-button.trb-yes) {
  border: 1px solid var(--accent);
  background: var(--accent);
  color: var(--bg);
  font-weight: 600;
}
.trb :deep(.p-button.trb-danger) {
  border: 1px solid var(--danger);
  background: var(--danger);
  color: var(--bg);
  font-weight: 600;
}
.trb :deep(.p-button.trb-yes:hover),
.trb :deep(.p-button.trb-danger:hover) {
  filter: brightness(1.1);
}
.trb :deep(.p-button.trb-alt) {
  border: 1px solid var(--border-strong);
  background: var(--card);
  color: var(--fg);
  font-weight: 400;
}
.trb :deep(.p-button.trb-alt:hover) {
  background: color-mix(in srgb, var(--fg) 7%, var(--card));
}
.trb :deep(.p-button[aria-disabled='true']) {
  opacity: 0.45;
  cursor: default;
}
/* no room beside the buttons: the address is in the sentence's tip */
@container (max-width: 860px) {
  .trb-from {
    display: none;
  }
}
@media (prefers-reduced-motion: reduce) {
  .trb-w.region {
    transition: none;
  }
}
</style>
