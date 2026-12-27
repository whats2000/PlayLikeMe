<script setup lang="ts">
// The ⋯ menu (the keyboard path to another side) and ⤢ of a docked pane's header: the inspector's and
// the incident report's, which move together. The pane's own × goes in the slot. In a header with
// no room (`folded`) ⤢ goes into ⋯, with what else the pane folds there; × always stays out.
import Button from 'primevue/button'
import Menu from 'primevue/menu'
import { computed, onBeforeUnmount, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { vTooltip } from '../directives/tooltip'
import { DOCKS, isSide, sideFits } from '../domain/dock'
import { register } from '../domain/escStack'
import { useLayout } from '../stores/layout'

const props = defineProps<{
  /** the pane's class prefix: `ih` the inspector, `fly` the report */
  k: 'ih' | 'fly'
  /** the pane is maximised */
  max: boolean
  /** the header has no room: ⤢ is in ⋯ */
  folded?: boolean
  /** what else is in ⋯ then; `run` is given the ⋯ button, to open under it */
  extra?: { label: string; icon: string; run: (at: HTMLElement) => void }[]
}>()
const emit = defineEmits<{ max: [] }>()
const { t } = useI18n()
const layout = useLayout()

const menu = ref<InstanceType<typeof Menu> | null>(null)
const menuOpen = ref(false)
const dockKey = { left: 'inspector.dockLeft', right: 'inspector.dockRight', bottom: 'inspector.dockBottom' } as const
const MAX = 'M9.5 2.5h4v4M13.5 2.5 9 7M6.5 13.5h-4v-4M2.5 13.5 7 9'
const RESTORE = 'M13.5 6.5h-4v-4M9.5 6.5 14 2M2.5 9.5h4v4M6.5 9.5 2 14'
const moreTip = computed(() => (props.folded ? t('canvas.more') : t('inspector.more')))
/** the ⋯ button */
let more: HTMLElement | null = null
/** a task later: this menu has gone, and another can open in its place */
const after = (f: () => void) => () => {
  menuOpen.value = false
  setTimeout(f, 0)
}
const foldedItems = computed(() =>
  props.folded
    ? [
        ...(props.extra ?? []).map((x) => ({ label: x.label, icon: x.icon, command: after(() => more && x.run(more)) })),
        { label: props.max ? t('inspector.restore') : t('inspector.max'), icon: props.max ? RESTORE : MAX, command: after(() => emit('max')) },
        { separator: true },
      ]
    : [],
)
const menuItems = computed(() => [...foldedItems.value, ...dockItems.value])
const dockItems = computed(() =>
  DOCKS.map((d) => {
    const fits = !isSide(d) || sideFits(layout.width)
    return {
      label: `${t(dockKey[d])}${fits ? '' : ` · ${t('inspector.tooNarrow')}`}`,
      side: d,
      current: d === layout.dock,
      disabled: !fits,
      command: () => {
        menuOpen.value = false
        layout.setDock(d)
      },
    }
  }),
)
function toggleMenu(e: Event) {
  more = e.currentTarget as HTMLElement
  menuOpen.value = !menuOpen.value
  menu.value?.toggle(e)
}
// The menu reports it has hidden while the Esc that hid it is still being
// dispatched (Vue flushes between listeners), so the popover layer would look
// inactive and that same Esc would go on to close the inspector. Clear the flag
// a task later, after the event is done.
function onMenuHide() {
  setTimeout(() => (menuOpen.value = false), 0)
}
const offMenuEsc = register(
  'popover',
  () => menuOpen.value,
  () => {
    menu.value?.hide()
    menuOpen.value = false
  },
)
onBeforeUnmount(offMenuEsc)
</script>

<template>
  <span class="ih-btns">
    <Button
      v-tooltip.bottom="menuOpen ? null : moreTip"
      :class="`${props.k}-more`"
      variant="text"
      severity="secondary"
      size="small"
      :aria-label="moreTip"
      aria-haspopup="true"
      :aria-expanded="menuOpen"
      @click="toggleMenu"
    >
      <svg viewBox="0 0 16 16" aria-hidden="true" class="dots">
        <circle cx="3.5" cy="8" r="1.1" /><circle cx="8" cy="8" r="1.1" /><circle cx="12.5" cy="8" r="1.1" />
      </svg>
    </Button>
    <Button
      v-if="!props.folded"
      v-tooltip.bottom="props.max ? t('inspector.restore') : t('inspector.max')"
      :class="`${props.k}-max`"
      variant="text"
      severity="secondary"
      size="small"
      :aria-label="props.max ? t('inspector.restore') : t('inspector.max')"
      :aria-pressed="props.max"
      @click="emit('max')"
    >
      <svg v-if="!props.max" viewBox="0 0 16 16" aria-hidden="true">
        <path :d="MAX" />
      </svg>
      <svg v-else viewBox="0 0 16 16" aria-hidden="true">
        <path :d="RESTORE" />
      </svg>
    </Button>
    <slot />
    <Menu ref="menu" class="dock-menu" :model="menuItems" popup @hide="onMenuHide">
      <template #item="{ item, props: p }">
        <a v-bind="p.action" class="dm-item">
          <svg v-if="item.icon" viewBox="0 0 16 16" aria-hidden="true"><path :d="item.icon" /></svg>
          <svg v-else viewBox="0 0 16 16" aria-hidden="true">
            <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" />
            <path v-if="item.side === 'bottom'" d="M1.5 9.5h13" />
            <path v-else-if="item.side === 'left'" d="M6 2.5v11" />
            <path v-else d="M10 2.5v11" />
          </svg>
          <span class="dm-label">{{ item.label }}</span>
          <span v-if="item.current" class="dm-check" aria-hidden="true">✓</span>
        </a>
      </template>
    </Menu>
  </span>
</template>

<style scoped>
.ih-btns {
  display: flex;
  align-items: center;
  gap: 2px;
  flex: none;
}
.ih-btns :deep(.p-button) {
  width: 28px;
  height: 28px;
  padding: 0;
  color: var(--muted);
  cursor: pointer;
}
.ih-btns :deep(svg) {
  width: 16px;
  height: 16px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.ih-btns :deep(svg.dots) {
  fill: currentColor;
  stroke: none;
}
</style>

<style>
/* the menu is teleported to <body>: not scoped */
.dock-menu.p-menu {
  min-width: 170px;
  font-size: 13px;
}
.dock-menu .dm-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 8px;
  cursor: pointer;
  color: inherit;
  text-decoration: none;
}
.dock-menu .dm-item svg {
  width: 16px;
  height: 16px;
  flex: none;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.4;
}
.dock-menu .dm-label {
  flex: 1;
  white-space: nowrap;
}
.dock-menu .dm-check {
  color: var(--accent);
}
</style>
