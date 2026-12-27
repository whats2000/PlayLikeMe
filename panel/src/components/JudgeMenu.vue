<script setup lang="ts">
// 「這張其實是…」 beside the state name in the inspector header: the author says what the step's
// frame really is, one of the states or 過場（正常）. The state the panel recognised is marked and
// cannot be picked. A pick writes into the composer what the author would have typed: the step's
// whole frame as a mark and a line saying what it is (see agent.judge); nothing is sent now. The
// composer takes the focus (Esc gives it back to the button). It is about the step it was opened on: a
// run that goes on leaves it open and does not change what is judged; going to another step closes it.
import Menu from 'primevue/menu'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { vTooltip } from '../directives/tooltip'
import { register } from '../domain/escStack'
import { useAgent, type Judged } from '../stores/agent'
import { useRun } from '../stores/run'

const props = defineProps<{
  /** no button of its own: the header's ⋯ opens the menu in a narrow panel */
  folded?: boolean
}>()
const { t } = useI18n()
const run = useRun()
const agent = useAgent()

/** the button it was opened from: the focus goes back there */
let from: HTMLElement | null = null
const menu = ref<InstanceType<typeof Menu> | null>(null)
const open = ref(false)

/** the picture it was opened on, and its step */
const on = ref<Judged | null>(null)
const hold = () => (on.value = agent.judged)
const recognised = computed(() => on.value?.state ?? null)
const items = computed(() => {
  // the composer opens with the caret at the end of the line: the keyboard goes there, not back here
  const pick = (as: string | null) => () => on.value && agent.judge(as, on.value)
  const states = (run.doc?.scenario.states ?? []).map((s) => ({
    label: s.id,
    recognised: s.id === recognised.value,
    disabled: s.id === recognised.value,
    command: pick(s.id),
  }))
  return [
    ...states,
    { separator: true },
    { label: t('judge.transition'), recognised: false, disabled: false, command: pick(null) },
  ]
})

function toggle(e: Event): void {
  from = e.currentTarget as HTMLElement
  if (!open.value) hold()
  open.value = !open.value
  menu.value?.toggle(e)
}
/** opened under another button (⋯) */
function openAt(el: HTMLElement): void {
  from = el
  hold()
  open.value = true
  menu.value?.show({ currentTarget: el } as unknown as Event)
}
defineExpose({ openAt, open })
// as the inspector's ⋯: the menu says it hid while the Esc that hid it is still going round
function onHide(): void {
  setTimeout(() => (open.value = false), 0)
}
function hide(focus: boolean): void {
  menu.value?.hide()
  open.value = false
  if (focus) from?.focus({ preventScroll: true })
}
watch(
  () => run.index,
  () => {
    if (open.value && !run.follow) hide(false)
  },
)
const offEsc = register('popover', () => open.value, () => hide(true))
onBeforeUnmount(offEsc)
</script>

<template>
  <button
    v-if="!props.folded"
    v-tooltip.bottom="open ? null : t('judge.pickTip')"
    type="button"
    class="jm-pick"
    aria-haspopup="menu"
    :aria-expanded="open"
    @click="toggle"
  >
    {{ t('judge.pick') }}
  </button>
  <Menu ref="menu" class="jm" :model="items" popup @hide="onHide">
    <template #item="{ item, props: p }">
      <a v-bind="p.action" class="jm-item">
        <span class="jm-l">{{ item.label }}</span>
        <span v-if="item.recognised" v-tooltip.right="t('judge.recognisedTip')" class="jm-tag">{{ t('judge.recognised') }}</span>
      </a>
    </template>
  </Menu>
</template>

<style scoped>
.jm-pick {
  flex: none;
  padding: 1px 4px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--muted);
  font: inherit;
  font-size: 12px;
  white-space: nowrap;
  cursor: pointer;
}
.jm-pick::after {
  content: ' ▾';
  opacity: 0.55;
}
.jm-pick:hover,
.jm-pick[aria-expanded='true'] {
  background: color-mix(in srgb, var(--fg) 7%, transparent);
  color: var(--fg);
}
.jm-pick:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
</style>

<style>
/* the popup menu is appended to <body>: not scoped */
.jm.p-menu {
  min-width: 160px;
  font-size: 13px;
}
.jm .jm-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 8px;
  cursor: pointer;
  color: inherit;
  text-decoration: none;
}
.jm .p-disabled .jm-item {
  cursor: default;
}
.jm .jm-l {
  flex: 1;
  white-space: nowrap;
}
.jm .jm-tag {
  padding: 0 5px;
  border: 1px solid var(--border-strong);
  border-radius: 8px;
  font-size: 10.5px;
  line-height: 15px;
  color: var(--muted);
}
</style>
