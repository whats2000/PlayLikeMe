<script setup lang="ts">
// Other run settings, the start box's last line: what is set once and rarely again, folded as
// Settings > Advanced folds what is rarely used, under 開始 and so out of the way of every start.
// Each is a row of its own there (name, slider and number box; a switch where it can be off), shows
// the value this computer uses, and is saved once it is settled. The scenario's value is the default,
// and a button goes back to it where there is something to undo. Folded, the line says how many differ.
// A change that could not be saved unfolds it; what is wrong is said in the box's one error place.
import Button from 'primevue/button'
import ToggleSwitch from 'primevue/toggleswitch'
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { vTooltip } from '../directives/tooltip'
import { RUN_SETTINGS, type RunSetting, type RunSettingKey } from '../domain/runSettings'
import { useRunSettings } from '../stores/runSettings'
import SaveNote, { type Note } from './SaveNote.vue'
import SettingAmount from './SettingAmount.vue'

defineProps<{ busy: boolean }>()
const { t } = useI18n()
const settings = useRunSettings()
/** how long a row says it is saved */
const SAID_MS = 2000

const open = ref(false)
watch(() => settings.error, (e) => void (e && (open.value = true)))

const rows = computed(() => {
  const p = settings.plan
  return p ? RUN_SETTINGS.map((s) => ({ ...s, ms: p[s.key], own: p.default[s.key], on: !s.off || p[s.key] > 0 })) : []
})
const words = (ms: number, s: RunSetting): string => (s.off && !ms ? t('start.more.off') : t('start.more.secs', { n: ms / 1000 }))
/** the seconds a row shows; switched off, the ones that come back with the switch */
const secs = (r: (typeof rows.value)[number]): number => (r.on ? r.ms : settings.lastPause) / 1000
const changed = computed(() => rows.value.filter((r) => settings.differing.includes(r.key)))
const changedTip = computed(() => changed.value.map((r) => t('start.more.is', { k: t(`start.more.${r.word}.label`), v: words(r.ms, r) })).join('\n'))

// -- saving, and the row saying so; of several on one row the last one says it ------------------
const notes = reactive<Partial<Record<RunSettingKey, Note>>>({})
const saves: Partial<Record<RunSettingKey, number>> = {}
const gone: Partial<Record<RunSettingKey, ReturnType<typeof setTimeout>>> = {}
async function save(key: RunSettingKey, ms: number): Promise<void> {
  const n = (saves[key] = (saves[key] ?? 0) + 1)
  clearTimeout(gone[key])
  notes[key] = 'saving'
  const ok = await settings.save(key, ms)
  if (n !== saves[key]) return
  if (!ok) return void delete notes[key]
  notes[key] = { cleared: 0 }
  gone[key] = setTimeout(() => delete notes[key], SAID_MS)
}
onBeforeUnmount(() => Object.values(gone).forEach((x) => clearTimeout(x)))

// -- 開始 waits for what is being set -----------------------------------------------------------
const amounts = ref<InstanceType<typeof SettingAmount>[]>([])
/** Settle what is being typed or moved; true when there is a change to wait for (`settings.settled`). */
function flush(): boolean {
  amounts.value.forEach((a) => a.settle())
  return settings.saving
}
defineExpose({ flush })
</script>

<template>
  <section class="rsm" :class="{ busy }" :inert="busy ? true : undefined" :aria-label="t('start.more.title')" data-more>
    <button type="button" class="rsm-h" data-a="more" :aria-expanded="open && !!rows.length" :disabled="!rows.length" @click="open = !open">
      <svg viewBox="0 0 24 24" aria-hidden="true" :class="{ open }"><path d="m9 6 6 6-6 6" /></svg>
      <span class="rsm-l">{{ t('start.more.title') }}</span>
      <Transition name="rsm-fade">
        <span v-if="!open && changed.length" v-tooltip.top="changedTip" class="rsm-n" data-more-changed>{{ t('start.more.changed', { n: changed.length }) }}</span>
      </Transition>
    </button>
    <div class="rsm-fold rsm-all" :class="{ on: open && rows.length }" :inert="open ? undefined : true" data-more-fold>
      <div class="rsm-in">
        <div v-for="r in rows" :key="r.key" :data-setting="r.word">
          <div class="rsm-row">
            <span v-tooltip.top="t(`start.more.${r.word}.tip`)" class="rsm-l">{{ t(`start.more.${r.word}.label`) }}</span>
            <SaveNote :note="notes[r.key]" />
            <Transition name="rsm-fade">
              <Button
                v-if="r.ms !== r.own"
                v-tooltip.top="t('start.plan.reset', { d: words(r.own, r) })"
                class="rsp-ib"
                variant="text"
                severity="secondary"
                size="small"
                data-a="setting-reset"
                :aria-label="t('start.plan.reset', { d: words(r.own, r) })"
                @click="save(r.key, r.own)"
              >
                <template #icon>
                  <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3 2.8 6.2 6 9.4" /><path d="M3 6.2h6.4a3.6 3.6 0 0 1 0 7.2H6.5" /></svg>
                </template>
              </Button>
            </Transition>
            <ToggleSwitch
              v-if="r.off"
              :model-value="r.on"
              data-a="setting-on"
              :aria-label="t(`start.more.${r.word}.label`)"
              @update:model-value="save(r.key, $event ? settings.lastPause : 0)"
            />
          </div>
          <div class="rsm-fold" :class="{ on: r.on }" :inert="r.on ? undefined : true">
            <div class="rsm-in">
              <SettingAmount ref="amounts" :value="secs(r)" :min="1" :max="r.max" :unit="t(`start.more.${r.word}.unit`)" :label="t(`start.more.${r.word}.aria`)" @settle="save(r.key, $event * 1000)" />
            </div>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
/* a group of the settings' boxes: a line above, rows of 30 px */
.rsm {
  display: flex;
  flex: 0 1 auto;
  flex-direction: column;
  min-height: 0;
  margin: 12px 0 -6px;
  padding-top: 6px;
  border-top: 1px solid var(--border);
  transition: opacity var(--motion) var(--ease);
}
.rsm.busy {
  opacity: 0.6;
}
.rsm-h {
  display: flex;
  flex: none;
  align-items: center;
  gap: 4px;
  width: 100%;
  height: 28px;
  padding: 0;
  border: 0;
  background: none;
  color: var(--muted);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.rsm-h:hover:not(:disabled),
.rsm-h[aria-expanded='true'] {
  color: var(--fg);
}
.rsm-h:disabled {
  cursor: default;
  opacity: 0.6;
}
.rsm-h:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
  border-radius: 4px;
}
.rsm svg {
  fill: none;
  stroke: currentColor;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.rsm-h svg {
  width: 14px;
  height: 14px;
  flex: none;
  stroke-width: 2;
  transition: transform var(--motion) var(--ease);
}
.rsm-h svg.open {
  transform: rotate(90deg);
}
.rsm-l {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.rsm-n {
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}
.rsm-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 30px;
}
.rsm-fold {
  display: grid;
  grid-template-rows: 0fr;
  min-height: 0;
  opacity: 0;
  transition:
    grid-template-rows var(--motion) var(--ease),
    opacity var(--motion) var(--ease);
}
.rsm-fold.on {
  grid-template-rows: 1fr;
  opacity: 1;
}
.rsm-in {
  min-height: 0;
  overflow: hidden;
}
/* in a low window the rows scroll here, so the mode and 開始 above stay in view */
.rsm-all.on > .rsm-in {
  overflow-y: auto;
  scrollbar-gutter: auto;
}
.rsm :deep(.sa) {
  /* the handle at the least value is whole */
  padding: 0 0 0 10px;
}
.rsm :deep(.un-in input) {
  width: 30px;
  font-size: 12px;
}
/* a scenario's own value may be longer than any set here */
@supports (field-sizing: content) {
  .rsm :deep(.un-in input) {
    width: auto;
    min-width: 30px;
    max-width: 64px;
    field-sizing: content;
  }
}
.rsm :deep(.rsp-ib svg) {
  width: 16px;
  height: 16px;
  stroke-width: 1.6;
}
.rsm-fade-enter-active,
.rsm-fade-leave-active {
  transition: opacity 120ms ease-out;
}
.rsm-fade-enter-from,
.rsm-fade-leave-to {
  opacity: 0;
}
@media (prefers-reduced-motion: reduce) {
  .rsm,
  .rsm-fold,
  .rsm-h svg,
  .rsm-fade-enter-active,
  .rsm-fade-leave-active {
    transition: none;
  }
}
</style>
