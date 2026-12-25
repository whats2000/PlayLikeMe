<script setup lang="ts">
// One thing a launch opens, as a row of the start box (label, field, 28 px action) like the port:
// the page, or the window size. The scenario declares the default; what is typed here goes before
// it on this computer only (a mirror near the author, a smaller screen), never into the scenario.
// Enter and leaving the field save, and 啟動 Chrome saves first. The button at the right goes back
// to the default, as an emptied field does (it shows the default while empty); it can be pressed
// only where there is something to undo. Esc puts the value back and does not close the box; on a
// field that holds it already it closes the box. What is wrong is said in the box's one error place.
import Button from 'primevue/button'
import InputText from 'primevue/inputtext'
import { computed, nextTick, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { vTooltip } from '../directives/tooltip'
import { windowLabel } from '../domain/runStart'
import { useRunStart, type PlanPart } from '../stores/runStart'

const props = defineProps<{
  part: PlanPart
  /** the id of the box's error, while it says something: what describes this field then */
  describedby?: string
}>()
const { t } = useI18n()
const rs = useRunStart()
const id = useId()

/** a page or size as the field holds it; a blank tab is an empty field */
const textOf = (of: { url: string | null; window: [number, number] } | undefined) =>
  !of ? '' : props.part === 'page' ? (of.url ?? '') : windowLabel(of.window)
/** what a launch opens now, and what the scenario declares */
const now = computed(() => textOf(rs.plan ?? undefined))
const byDefault = computed(() => textOf(rs.plan?.default))
const defaultWords = computed(() => (rs.plan ? byDefault.value || t('start.blank') : '—'))
const bad = computed(() => rs.planMsg?.part === props.part)

const draft = ref(now.value)
const changed = computed(() => draft.value.trim() !== now.value)
watch(now, (v) => void (draft.value = v))
const canReset = computed(() => !!rs.plan && (changed.value || now.value !== byDefault.value))

const root = ref<HTMLElement | null>(null)
const input = ref<{ $el: HTMLInputElement } | null>(null)

function restore(): void {
  draft.value = now.value
  if (bad.value) rs.clearPlanMsg()
}
/** the save that is out: a second ask for it (the button pressed as the field is left) gets its answer */
let out: { text: string; answer: Promise<boolean> } | null = null
/** Save what is typed, if it differs; false when it cannot be, with what was typed kept. */
async function commit(): Promise<boolean> {
  const text = draft.value
  if (out?.text === text) return out.answer
  if (!rs.plan || !changed.value) {
    restore()
    return true
  }
  const mine = (out = { text, answer: rs.savePlan(props.part, text) })
  const ok = await mine.answer
  if (out === mine) out = null
  if (ok && draft.value === text) draft.value = now.value
  return ok
}
async function saveHere(): Promise<boolean> {
  const ok = await commit()
  if (!ok) input.value?.$el.focus({ preventScroll: true })
  return ok
}
defineExpose({ commit: saveHere, pending: () => !!out || (!!rs.plan && changed.value) })

async function reset(): Promise<void> {
  restore()
  if (now.value !== byDefault.value) {
    draft.value = ''
    if (!(await commit())) return
  }
  await nextTick()
  input.value?.$el.focus({ preventScroll: true }) // the button has nothing left to undo
}
/** leaving the field saves it, unless it is left for its own button */
function onBlur(e: FocusEvent): void {
  if (!rs.isOpen || root.value?.contains(e.relatedTarget as Node | null)) return
  void commit()
}
function onKey(e: KeyboardEvent): void {
  if (e.isComposing) return
  if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
    e.preventDefault()
    if (!e.repeat) void saveHere()
  } else if (e.key === 'Escape') {
    e.preventDefault()
    e.stopPropagation()
    if (changed.value || bad.value) restore()
    else rs.close()
  }
}
</script>

<template>
  <div ref="root" class="rsp-row" :data-plan="part">
    <label :for="id" class="l">{{ t(`start.${part}`) }}</label>
    <InputText
      :id="id"
      ref="input"
      v-model="draft"
      v-tooltip.bottom="t('start.plan.fieldTip')"
      class="rsp-pf"
      size="small"
      type="text"
      :inputmode="part === 'page' ? 'url' : 'text'"
      autocomplete="off"
      spellcheck="false"
      :placeholder="defaultWords"
      :disabled="!rs.plan || rs.launching"
      :invalid="bad"
      :aria-invalid="bad ? 'true' : undefined"
      :aria-describedby="describedby"
      @input="rs.clearPlanMsg()"
      @keydown="onKey"
      @blur="onBlur"
    />
    <Button
      v-tooltip.bottom="t('start.plan.reset', { d: defaultWords })"
      class="rsp-ib rsp-pgo"
      variant="text"
      severity="secondary"
      size="small"
      data-a="plan-reset"
      :aria-label="t('start.plan.reset', { d: defaultWords })"
      :disabled="!canReset || rs.launching"
      @click="reset"
    >
      <template #icon>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3 2.8 6.2 6 9.4" /><path d="M3 6.2h6.4a3.6 3.6 0 0 1 0 7.2H6.5" /></svg>
      </template>
    </Button>
  </div>
</template>
