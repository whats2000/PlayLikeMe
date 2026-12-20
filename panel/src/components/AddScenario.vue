<script setup lang="ts">
// The last two rows of the scenario list: 新增情境 and 從網址安裝. A row pressed turns into its field
// in place. Enter or the button adds; Esc gives the row back, or leaves the list to work under way.
// What is wrong folds out under the field.
import Button from 'primevue/button'
import InputText from 'primevue/inputtext'
import { nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { vTooltip } from '../directives/tooltip'
import { useAddScenario, type AddKind } from '../stores/addScenario'
import LoadingSpin from './LoadingSpin.vue'

const emit = defineEmits<{ leave: [] }>()
const { t } = useI18n()
const add = useAddScenario()
const root = ref<HTMLElement | null>(null)
const KINDS: AddKind[] = ['new', 'install']
const ICON: Record<AddKind, string> = { new: 'M8 3v10M3 8h10', install: 'M8 2.5v7M5 6.8l3 3 3-3M3 10.5v2.5h10v-2.5' }

async function focus(what: string): Promise<HTMLElement | null> {
  await nextTick()
  const el = root.value?.querySelector<HTMLElement>(what) ?? null
  el?.focus({ preventScroll: true })
  return el
}
function openField(k: AddKind): void {
  add.open(k)
  void focus('form input')
}
function esc(k: AddKind): void {
  if (add.busy) return emit('leave')
  add.close()
  void focus(`[data-add="${k}"]`)
}

/** the words stay while their line folds away */
const words = ref('')
watch(() => add.problem, (p) => void (p && (words.value = t(`runs.add.err.${p.key}`, p.args))), { immediate: true })
watch(() => add.failed, async () => ((await focus('form input')) as HTMLInputElement | null)?.select())
</script>

<template>
  <div ref="root" class="ads">
    <template v-for="k in KINDS" :key="k">
      <button v-if="add.kind !== k" type="button" class="ads-row" :data-add="k" :disabled="!!add.busy" @click.stop="openField(k)">
        <svg viewBox="0 0 16 16" aria-hidden="true"><path :d="ICON[k]" /></svg>
        <span>{{ t(`runs.add.${k}`) }}</span>
      </button>
      <form v-else class="ads-form" :data-form="k" :aria-busy="!!add.busy || undefined" @submit.prevent="add.submit()">
        <div class="ads-line">
          <svg viewBox="0 0 16 16" aria-hidden="true"><path :d="ICON[k]" /></svg>
          <InputText
            v-model="add.texts[k]"
            class="ads-in"
            size="small"
            autocomplete="off"
            spellcheck="false"
            :readonly="!!add.busy"
            :placeholder="t(`runs.add.${k}Field`)"
            :aria-label="t(`runs.add.${k}Field`)"
            :aria-invalid="!!add.problem || undefined"
            aria-describedby="ads-err"
            @input="add.typed()"
            @keydown.esc.stop.prevent="esc(k)"
          />
          <Button type="submit" class="ads-go" size="small" :disabled="!add.canAdd" :aria-busy="!!add.busy || undefined">
            <LoadingSpin v-if="add.busy" :delay="0" />
            <span>{{ t(add.busy ? `runs.add.${k}Busy` : `runs.add.${k}Go`) }}</span>
          </Button>
          <Button
            v-if="add.busy === 'install'"
            v-tooltip.bottom="t('runs.add.cancel')"
            class="ads-x"
            variant="text"
            severity="secondary"
            size="small"
            data-a="cancel"
            :aria-label="t('runs.add.cancel')"
            @click.stop="add.cancel()"
          >
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
          </Button>
        </div>
        <div class="ads-errw" :class="{ on: !!add.problem }">
          <div><p id="ads-err" role="alert">{{ words }}</p></div>
        </div>
      </form>
    </template>
  </div>
</template>

<style scoped>
.ads svg {
  width: 14px;
  height: 14px;
  flex: none;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
  stroke-linecap: round;
  stroke-linejoin: round;
}
/* the 14 px icon is centred on the axis of the rows' 8 px dots, and the text starts where theirs does */
.ads-row,
.ads-line {
  display: flex;
  align-items: center;
  gap: 3px;
  width: 100%;
  min-height: 28px;
  padding: 0 6px 0 3px;
  box-sizing: border-box;
  color: var(--muted);
}
.ads-line {
  gap: 6px;
  padding-right: 0;
}
.ads-row {
  border: 0;
  border-radius: 5px;
  background: transparent;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.ads-row,
.ads-form {
  animation: ads-in var(--motion) var(--ease);
}
@keyframes ads-in {
  from {
    opacity: 0;
  }
}
.ads-row:hover:not(:disabled) {
  background: color-mix(in srgb, var(--fg) 5%, transparent);
  color: var(--fg);
}
.ads-row:active:not(:disabled) {
  background: color-mix(in srgb, var(--fg) 10%, transparent);
}
.ads-row:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
.ads-row:disabled {
  opacity: 0.45;
  cursor: default;
}
.ads :deep(.p-inputtext.ads-in) {
  flex: 1;
  min-width: 0;
  height: 28px;
  box-sizing: border-box;
  margin-left: -3px;
  padding: 0 8px;
  font-size: 12px;
}
.ads :deep(.p-inputtext.ads-in[aria-invalid='true']) {
  border-color: var(--danger);
}
.ads :deep(.p-inputtext.ads-in:read-only) {
  opacity: 0.6;
}
.ads :deep(.p-button.ads-go) {
  flex: none;
  height: 28px;
  gap: 6px;
  padding: 0 10px;
  border: 1px solid var(--accent);
  border-radius: 6px;
  background: var(--accent);
  color: var(--bg);
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}
.ads :deep(.p-button.ads-go:not(:disabled):hover) {
  filter: brightness(1.1);
}
.ads :deep(.p-button.ads-go:disabled) {
  opacity: 0.4;
}
.ads :deep(.p-button.ads-go[aria-busy='true']) {
  opacity: 0.8;
}
.ads :deep(.p-button.ads-x) {
  flex: none;
  width: 28px;
  height: 28px;
  padding: 0;
  color: var(--fg);
}
.ads-errw {
  display: grid;
  grid-template-rows: 0fr;
  opacity: 0;
  transition:
    grid-template-rows var(--motion) var(--ease),
    opacity var(--motion) var(--ease);
}
.ads-errw > div {
  min-height: 0;
  overflow: hidden;
}
.ads-errw.on {
  grid-template-rows: 1fr;
  opacity: 1;
}
.ads-errw p {
  margin: 0;
  padding: 4px 6px 4px 20px;
  color: var(--danger);
  overflow-wrap: anywhere;
}
@media (prefers-reduced-motion: reduce) {
  .ads-row,
  .ads-form {
    animation: none;
  }
  .ads-errw {
    transition: none;
  }
}
</style>
