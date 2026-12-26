<script setup lang="ts">
// Settings > Advanced: what is kept of the recorded frames, for this computer's workspace. Two
// groups as the settings menu has them, a small muted header each and a line between:
//   保留 (keep): the frames of the last N minutes, or the newest N frames, one slider and one box
//     for both units (switching slides the handle to the other value); 更多 folds out the frames
//     kept of each screen, the runs kept of each scenario, and how many days the agent's inbox keeps
//     what was dealt with.
//   磁碟空間 (disk space): what all recorded frames take now, 立刻清除 (asks once on the same line:
//     what it deletes cannot come back), and the storage limit, folded out by its switch.
// A change is saved once it is settled (SettingAmount), with no Apply, and its row says so beside its
// name: 儲存中…, then ✓ 已儲存 for SAID_MS (longer when it also says what the change cleared).
import ToggleSwitch from 'primevue/toggleswitch'
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { vTooltip } from '../directives/tooltip'
import { GB, gb, useFrameKeep } from '../stores/frameKeep'
import { useToasts } from '../stores/toasts'
import LoadingSpin from './LoadingSpin.vue'
import SaveNote, { type Note } from './SaveNote.vue'
import SegThumb from './SegThumb.vue'
import SettingAmount from './SettingAmount.vue'

const { t } = useI18n()
const keep = useFrameKeep()
const toasts = useToasts()
onMounted(() => void keep.refresh())

const UNITS = ['time', 'count'] as const
type Unit = (typeof UNITS)[number]
const UNIT_WORD = { time: 'adv.unit.min', count: 'adv.unit.count' } as const
const RANGE = { time: { min: 1, max: 120, step: 1 }, count: { min: 50, max: 5000, step: 50 } } as const
const unit = computed(() => keep.settings.keep_by)
const range = computed(() => RANGE[unit.value])

type Row = 'keep' | 'screen' | 'runs' | 'inbox' | 'limit'
const notes = reactive<Partial<Record<Row, Note>>>({})
const SAID_MS = 2000
const CLEARED_MS = 4000
const saves: Partial<Record<Row, number>> = {}
const gone: Partial<Record<Row, ReturnType<typeof setTimeout>>> = {}
/** save a change and say on its row how it went; of several on one row the last one says it */
async function save(row: Row, write: () => Promise<number>): Promise<void> {
  const n = (saves[row] = (saves[row] ?? 0) + 1)
  clearTimeout(gone[row])
  notes[row] = 'saving'
  try {
    const cleared = await write()
    if (n !== saves[row]) return
    notes[row] = { cleared }
    gone[row] = setTimeout(() => delete notes[row], cleared ? CLEARED_MS : SAID_MS)
  } catch (e) {
    if (n === saves[row]) delete notes[row]
    toasts.show(t('adv.saveFailed', { e: e instanceof Error ? e.message : String(e) }))
  }
}
const set = (row: Row, c: Parameters<typeof keep.save>[0]) => void save(row, () => keep.save(c))
onBeforeUnmount(() => Object.values(gone).forEach((x) => clearTimeout(x)))

const amount = computed(() => (unit.value === 'time' ? keep.settings.keep_minutes : keep.settings.keep_count))
const setAmount = (v: number) => set('keep', unit.value === 'time' ? { keep_minutes: v } : { keep_count: v })
/** the amount and the limit being dragged or typed: their hints follow them before they are saved */
const amountDraft = ref<number | null>(null)
const limitDraft = ref<number | null>(null)
// the handle glides to the other unit's value only on a switch; a drag follows the pointer at once
const sliding = ref(false)
let slid: ReturnType<typeof setTimeout> | undefined
function pickUnit(u: Unit): void {
  if (u === unit.value) return
  sliding.value = true
  set('keep', { keep_by: u })
  clearTimeout(slid)
  slid = setTimeout(() => (sliding.value = false), 260)
}
/** at the recent rate, about how many minutes the frames kept by count cover */
const approx = computed(() => {
  const r = keep.usage?.rate ?? 0
  return r > 0 ? Math.max(1, Math.round((amountDraft.value ?? keep.settings.keep_count) / r / 60)) : null
})

const limitOn = computed({ get: () => keep.limitOn, set: (on: boolean) => void save('limit', () => keep.setLimitOn(on)) })
const limit = computed(() => keep.settings.limit_gb ?? keep.lastLimit)
const over = computed(() => (limitDraft.value === null ? keep.over : !!keep.usage && keep.usage.used > limitDraft.value * GB))
const more = ref(false)

const asking = ref(false)
const clearing = ref(false)
async function clearNow(): Promise<void> {
  clearing.value = true
  try {
    const freed = await keep.clear()
    toasts.show(t('adv.cleared', { g: gb(freed) }))
    asking.value = false
  } catch (e) {
    toasts.show(t('adv.clearFailed', { e: e instanceof Error ? e.message : String(e) }))
  } finally {
    clearing.value = false
  }
}
</script>

<template>
  <div class="adv" data-a="advanced">
    <section class="adv-g" :aria-label="t('adv.groupKeep')">
      <div class="adv-h">{{ t('adv.groupKeep') }}</div>
      <div class="adv-row">
        <span v-tooltip.top="t('adv.keepTip')" class="adv-l">{{ t('adv.keep') }}</span>
        <SaveNote :note="notes.keep" data-row="keep" />
        <div class="adv-seg" role="radiogroup" :aria-label="t('adv.keep')">
          <SegThumb :index="UNITS.indexOf(unit)" />
          <button
            v-for="u in UNITS"
            :key="u"
            type="button"
            role="radio"
            data-seg-item
            :data-a="`unit-${u}`"
            :aria-checked="unit === u"
            @click="pickUnit(u)"
          >
            {{ t(UNIT_WORD[u]) }}
          </button>
        </div>
      </div>
      <SettingAmount
        :value="amount"
        :min="range.min"
        :max="range.max"
        :step="range.step"
        :unit="t(UNIT_WORD[unit])"
        :label="t('adv.keep')"
        :sliding="sliding"
        @settle="setAmount"
        @draft="amountDraft = $event"
      />
      <div class="adv-sub" data-a="approx" :class="{ on: unit === 'count' && approx != null }">{{ approx != null ? t('adv.approx', { m: approx }) : '' }}</div>

      <button type="button" class="adv-more" data-a="more" :aria-expanded="more" @click="more = !more">
        <svg viewBox="0 0 24 24" aria-hidden="true" :class="{ open: more }"><path d="m9 6 6 6-6 6" /></svg>
        {{ t('adv.more') }}
      </button>
      <div class="adv-fold" data-a="more-fold" :class="{ on: more }" :inert="more ? undefined : true">
        <div class="adv-in">
          <div class="adv-row">
            <span v-tooltip.top="t('adv.perScreenTip')" class="adv-l">{{ t('adv.perScreen') }}</span>
            <SaveNote :note="notes.screen" data-row="screen" />
          </div>
          <SettingAmount :value="keep.settings.per_screen" :min="5" :max="100" :unit="t('adv.unit.count')" :label="t('adv.perScreen')" @settle="set('screen', { per_screen: $event })" />
          <div class="adv-row">
            <span v-tooltip.top="t('adv.runsTip')" class="adv-l">{{ t('adv.runs') }}</span>
            <SaveNote :note="notes.runs" data-row="runs" />
          </div>
          <SettingAmount :value="keep.settings.runs_keep" :min="1" :max="20" :unit="t('adv.runsU')" :label="t('adv.runs')" @settle="set('runs', { runs_keep: $event })" />
          <div class="adv-row">
            <span v-tooltip.top="t('adv.inboxTip')" class="adv-l" data-a="inbox-keep">{{ t('adv.inbox') }}</span>
            <SaveNote :note="notes.inbox" data-row="inbox" />
          </div>
          <SettingAmount :value="keep.settings.inbox_keep_days" :min="1" :max="90" :unit="t('adv.inboxU')" :label="t('adv.inbox')" @settle="set('inbox', { inbox_keep_days: $event })" />
        </div>
      </div>
    </section>

    <section class="adv-g" :aria-label="t('adv.groupDisk')">
      <div class="adv-h">{{ t('adv.groupDisk') }}</div>
      <div class="adv-row adv-clear">
        <Transition name="adv-swap" mode="out-in">
          <div v-if="!asking" key="used" class="adv-swap">
            <span v-tooltip.top="t('adv.usedTip', { p: gb(keep.usage?.protected ?? 0) })" class="adv-l" tabindex="0">{{ t('adv.usedL') }}</span>
            <span class="adv-used" data-a="used" :class="{ warn: over }">
              <LoadingSpin v-if="!keep.usage" />
              <template v-else>{{ gb(keep.usage.used) }} GB</template>
            </span>
            <button
              v-tooltip.top="t('adv.clearTip')"
              type="button"
              class="adv-danger"
              data-a="clear-now"
              :disabled="keep.clearable < 0.05e9"
              @click="asking = true"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14" /></svg>
              <span>{{ t('adv.clear') }}</span>
            </button>
          </div>
          <div v-else key="ask" class="adv-swap">
            <span class="adv-ask">{{ t('adv.ask', { g: gb(keep.clearable) }) }}</span>
            <button type="button" class="adv-danger solid" data-a="clear-yes" :disabled="clearing" @click="clearNow">
              <LoadingSpin v-if="clearing" :delay="0" />
              <span>{{ t('adv.yes') }}</span>
            </button>
            <button type="button" class="adv-plain" data-a="clear-no" :disabled="clearing" @click="asking = false">{{ t('adv.no') }}</button>
          </div>
        </Transition>
      </div>
      <div class="adv-row">
        <span v-tooltip.top="t('adv.limitTip')" class="adv-l">{{ t('adv.limit') }}</span>
        <SaveNote :note="notes.limit" data-row="limit" />
        <ToggleSwitch v-model="limitOn" data-a="limit-on" :aria-label="t('adv.limit')" />
      </div>
      <div class="adv-fold" data-a="limit-fold" :class="{ on: limitOn }" :inert="limitOn ? undefined : true">
        <div class="adv-in">
          <SettingAmount :value="limit" :min="1" :max="500" unit="GB" :label="t('adv.limit')" @settle="set('limit', { limit_gb: $event })" @draft="limitDraft = $event" />
          <div class="adv-sub warn" data-a="over" :class="{ on: over }">{{ t('adv.over') }}</div>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.adv {
  width: 320px;
  max-width: calc(100vw - 24px);
  padding: 4px 2px;
  font-size: 13px;
}
/* grouped as the settings menu is: a small muted header each, a line between */
.adv-g + .adv-g {
  margin: 8px -10px 0;
  padding: 6px 10px 0;
  border-top: 1px solid var(--border);
}
.adv-h {
  padding: 0 0 2px;
  font-size: 11px;
  font-weight: 400;
  color: var(--muted);
  white-space: nowrap;
}
.adv-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 30px;
}
.adv-l {
  flex: 1;
  min-width: 0;
  color: var(--fg);
}
/* what became of the change stands beside the name, which gives way to it when both do not fit */
.adv-row:has([data-note]) .adv-l {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.adv-l[tabindex] {
  cursor: help;
  text-decoration: underline dotted var(--muted);
  text-underline-offset: 3px;
}
.adv-sub {
  height: 0;
  overflow: hidden;
  font-size: 12px;
  color: var(--muted);
  text-align: right;
  opacity: 0;
  transition:
    height var(--motion) var(--ease),
    opacity var(--motion) var(--ease);
}
.adv-sub.on {
  height: 18px;
  opacity: 1;
}
.adv-used {
  display: inline-flex;
  justify-content: flex-end;
  font-variant-numeric: tabular-nums;
  color: var(--muted);
  transition: color var(--motion) var(--ease);
}
.adv-used.warn,
.adv-sub.warn {
  color: var(--warn);
}
.adv-fold {
  display: grid;
  grid-template-rows: 0fr;
  opacity: 0;
  transition:
    grid-template-rows var(--motion) var(--ease),
    opacity var(--motion) var(--ease);
}
.adv-fold.on {
  grid-template-rows: 1fr;
  opacity: 1;
}
.adv-in {
  min-height: 0;
  overflow: hidden;
}
.adv-seg {
  position: relative;
  display: inline-flex;
  padding: 2px;
  border-radius: 7px;
  background: var(--track);
  --seg-thumb-radius: 5px;
  --seg-thumb-bg: var(--bg);
  --seg-thumb-shadow: 0 1px 2px rgb(0 0 0 / 0.1);
}
.adv-seg button {
  position: relative;
  height: 24px;
  padding: 0 10px;
  border: 0;
  background: none;
  color: var(--muted);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.adv-seg button[aria-checked='true'] {
  color: var(--fg);
  font-weight: 600;
}
/* the clear row's two contents cross-fade in place, on one line of the same height */
.adv-clear {
  gap: 6px;
}
.adv-clear .adv-used {
  min-width: 64px;
}
.adv-swap {
  display: flex;
  flex: 1;
  align-items: center;
  gap: inherit;
  min-width: 0;
}
.adv-swap-enter-active,
.adv-swap-leave-active {
  transition:
    opacity 120ms ease-out,
    transform 120ms ease-out;
}
.adv-swap-enter-from,
.adv-swap-leave-to {
  opacity: 0;
  transform: translateY(2px);
}
.adv-ask {
  flex: 1;
  font-size: 12px;
}
.adv-danger,
.adv-plain {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 26px;
  padding: 0 10px;
  border: 1px solid var(--danger);
  border-radius: 6px;
  background: none;
  color: var(--danger);
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.adv-danger.solid {
  background: var(--danger);
  color: var(--bg);
}
.adv-plain {
  border-color: var(--border);
  color: var(--fg);
  font-weight: 400;
}
.adv-danger:disabled,
.adv-plain:disabled {
  opacity: 0.45;
  cursor: default;
}
.adv-danger svg,
.adv-more svg {
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.adv-more {
  display: flex;
  align-items: center;
  gap: 4px;
  width: 100%;
  height: 28px;
  margin-top: 4px;
  padding: 0;
  border: 0;
  background: none;
  color: var(--muted);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.adv-more:hover {
  color: var(--fg);
}
.adv-more svg {
  transition: transform var(--motion) var(--ease);
}
.adv-more svg.open {
  transform: rotate(90deg);
}
@media (prefers-reduced-motion: reduce) {
  .adv-fold,
  .adv-sub,
  .adv-more svg,
  .adv-swap-enter-active,
  .adv-swap-leave-active {
    transition: none;
  }
}
</style>
