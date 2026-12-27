<script setup lang="ts">
// |→ of the whole run: a level in needs one to go to, so it lists the scenario's states, the one the
// step shown is on told apart. The one picked is selected and brought into view on the canvas.
import Menu from 'primevue/menu'
import { computed, onBeforeUnmount, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { vTooltip } from '../directives/tooltip'
import { register } from '../domain/escStack'
import { useCanvas } from '../stores/canvas'
import { useLayout } from '../stores/layout'
import { useRun } from '../stores/run'
import { useSelection, type Ref } from '../stores/selection'
import { MENU_ICONS } from './menuIcons'

const { t } = useI18n()
const run = useRun()
const sel = useSelection()
const canvas = useCanvas()
const layout = useLayout()

const menu = ref<InstanceType<typeof Menu> | null>(null)
const open = ref(false)
const at = computed(() => run.steps[run.index]?.state ?? null)
const items = computed(() =>
  (run.doc?.scenario.states ?? []).map((s) => ({
    label: s.id,
    here: s.id === at.value,
    command: () => {
      open.value = false
      const r: Ref = { kind: 'state', id: s.id }
      sel.set([r], r)
      // (a maximised inspector covers the canvas: nothing to bring into view)
      if (!layout.maximised) canvas.revealRef(r)
    },
  })),
)
function toggle(e: Event) {
  open.value = !open.value
  menu.value?.toggle(e)
}
// a task later: the Esc that hid it is still going round, and would close the inspector too
function onHide() {
  setTimeout(() => (open.value = false), 0)
}
onBeforeUnmount(
  register(
    'popover',
    () => open.value,
    () => {
      menu.value?.hide()
      open.value = false
    },
  ),
)
</script>

<template>
  <button
    v-if="items.length"
    v-tooltip.bottom="open ? null : t('inspector.pickTip')"
    type="button"
    class="ih-enter ih-pick"
    :aria-label="t('inspector.pickTip')"
    aria-haspopup="true"
    :aria-expanded="open"
    @click="toggle"
  >
    <svg viewBox="0 0 16 16" aria-hidden="true"><path v-for="d in MENU_ICONS.enter" :key="d" :d="d" /></svg>
  </button>
  <!-- (its rows: Breadcrumb's menu, the other list of places to go) -->
  <Menu ref="menu" class="bc-menu sp-menu" :model="items" popup @hide="onHide">
    <template #item="{ item, props: p }">
      <a v-bind="p.action" class="bm-item">
        <span class="bm-label">{{ item.label }}</span>
        <span v-if="item.here" class="sp-here">{{ t('inspector.pickHere') }}</span>
      </a>
    </template>
  </Menu>
</template>

<style>
/* the menu is teleported to <body>: not scoped */
.sp-menu.p-menu {
  max-height: 60vh;
  overflow-y: auto;
}
.sp-menu .sp-here {
  margin-left: auto;
  padding-left: 12px;
  color: var(--ok);
  font-size: 11.5px;
  white-space: nowrap;
}
</style>
