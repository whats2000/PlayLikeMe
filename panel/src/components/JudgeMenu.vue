<script setup lang="ts">
// 「這張其實是…」 beside the state name in the inspector header: the author says what the step's
// frame really is, one of the states or 過場（正常）. The state the panel recognised is marked and
// cannot be picked; picking again replaces the step's judgement. A pick is only recorded on the
// agent store: it travels with the next handoff, nothing is sent now. The focus comes back to the
// button; a step change closes the menu.
import Menu from 'primevue/menu'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { vTooltip } from '../directives/tooltip'
import { register } from '../domain/escStack'
import { TRANSITION } from '../domain/handoff'
import { useAgent } from '../stores/agent'
import { useRun } from '../stores/run'

const { t } = useI18n()
const run = useRun()
const agent = useAgent()

const btn = ref<HTMLButtonElement | null>(null)
const menu = ref<InstanceType<typeof Menu> | null>(null)
const open = ref(false)

const recognised = computed(() => run.steps[run.index]?.state ?? null)
const items = computed(() => {
  const cur = agent.here?.as ?? null
  const pick = (as: string) => () => {
    agent.judge(as)
    void nextTick(() => btn.value?.focus({ preventScroll: true }))
  }
  const states = (run.doc?.scenario.states ?? []).map((s) => ({
    label: s.id,
    recognised: s.id === recognised.value,
    current: s.id === cur,
    disabled: s.id === recognised.value,
    command: pick(s.id),
  }))
  return [
    ...states,
    { separator: true },
    { label: t('judge.transition'), recognised: false, current: cur === TRANSITION, disabled: false, command: pick(TRANSITION) },
  ]
})

function toggle(e: Event): void {
  open.value = !open.value
  menu.value?.toggle(e)
}
// as the inspector's ⋯: the menu says it hid while the Esc that hid it is still going round
function onHide(): void {
  setTimeout(() => (open.value = false), 0)
}
function hide(focus: boolean): void {
  menu.value?.hide()
  open.value = false
  if (focus) btn.value?.focus({ preventScroll: true })
}
watch(
  () => run.index,
  () => {
    if (open.value) hide(false)
  },
)
const offEsc = register('popover', () => open.value, () => hide(true))
onBeforeUnmount(offEsc)
</script>

<template>
  <button
    ref="btn"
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
        <span class="jm-ck" aria-hidden="true">{{ item.current ? '✓' : '' }}</span>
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
.jm .jm-ck {
  width: 12px;
  flex: none;
  color: var(--accent);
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
