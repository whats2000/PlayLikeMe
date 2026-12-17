<script setup lang="ts">
// The debug Chrome's port, one row of the start box (label, value, 28 px action) like the others:
// shown where no tab is found, and from 改 beside the tabs. Enter and ⟳ look again on the port
// typed; while it looks the field waits. Only a whole number 1024-65535 is taken, and what is
// wrong with it is said in the box's one error place, not here. There is no host: the daemon
// connects to this machine alone. Esc puts the port in use back and does not close the box; Esc
// on a field that holds it already leaves the field (or, where no tab is found, closes the box).
import Button from 'primevue/button'
import InputText from 'primevue/inputtext'
import { nextTick, onMounted, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { vTooltip } from '../directives/tooltip'
import { useRunStart } from '../stores/runStart'

defineProps<{
  /** the id of the box's error, while it says something: what describes this field then */
  describedby?: string
}>()
const emit = defineEmits<{ found: []; left: [] }>()
const { t } = useI18n()
const rs = useRunStart()
const id = useId()

const shown = (p: number | null) => (p === null ? '' : String(p))
const draft = ref(shown(rs.port))
/** the author has typed: the port in use no longer overwrites the field */
let touched = false
watch(
  () => rs.port,
  (p) => {
    if (!touched) draft.value = shown(p)
  },
)
const input = ref<{ $el: HTMLInputElement } | null>(null)
const el = () => input.value?.$el ?? null

function focus(): void {
  const f = el()
  f?.focus({ preventScroll: true })
  f?.select()
}
async function find(): Promise<void> {
  const ok = await rs.findPort(draft.value)
  if (ok) return void emit('found')
  await nextTick()
  focus()
}
/** what the field holds now: the port a launch is asked to use */
const text = () => draft.value
defineExpose({ find, focus, text })
onMounted(() => {
  if (rs.portEditing) focus()
})

function onInput(): void {
  touched = true
  rs.clearPortMsg()
}
function onKey(e: KeyboardEvent): void {
  if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
    e.preventDefault()
    if (!e.repeat) void find()
  } else if (e.key === 'Escape') {
    e.preventDefault()
    e.stopPropagation()
    if (draft.value.trim() !== shown(rs.port) || rs.portMsg) {
      draft.value = shown(rs.port)
      touched = false
      rs.clearPortMsg()
    } else if (rs.portEditing) {
      rs.restorePort()
      emit('left')
    } else rs.close()
  }
}
</script>

<template>
  <div class="rsp-row rsp-prow" data-port>
    <label :for="id" class="l">{{ t('start.port.label') }}</label>
    <InputText
      :id="id"
      ref="input"
      v-model="draft"
      class="rsp-pf"
      size="small"
      type="text"
      inputmode="numeric"
      autocomplete="off"
      spellcheck="false"
      data-port-input
      :disabled="rs.finding || rs.launching"
      :invalid="!!rs.portMsg"
      :aria-invalid="rs.portMsg ? 'true' : undefined"
      :aria-describedby="describedby"
      :aria-busy="rs.finding || undefined"
      @input="onInput"
      @keydown="onKey"
    />
    <Button
      v-tooltip.bottom="t('start.port.find')"
      class="rsp-ib rsp-pgo"
      variant="text"
      severity="secondary"
      size="small"
      data-a="port-find"
      :aria-label="t('start.port.find')"
      :loading="rs.finding"
      :disabled="rs.launching"
      @click="find"
    >
      <template #icon>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M13 8a5 5 0 1 1-1.5-3.6" /><path d="M13 2.5v3h-3" /></svg>
      </template>
    </Button>
  </div>
</template>

<style scoped>
.rsp-prow {
  min-width: 0;
}
.rsp-prow :deep(.p-inputtext.rsp-pf) {
  width: 100%;
  height: 28px;
  box-sizing: border-box;
  padding: 0 8px;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.rsp-prow :deep(.p-inputtext.rsp-pf[aria-invalid='true']) {
  border-color: var(--danger);
}
.rsp-prow :deep(.p-inputtext.rsp-pf:focus-visible) {
  outline: 2px solid var(--accent);
  outline-offset: 0;
}
.rsp-prow :deep(.p-button.rsp-pgo) {
  justify-self: end;
  width: 28px;
  height: 28px;
  padding: 0;
  color: var(--fg);
}
.rsp-pgo svg {
  width: 16px;
  height: 16px;
  flex: none;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
  stroke-linecap: round;
  stroke-linejoin: round;
}
</style>
