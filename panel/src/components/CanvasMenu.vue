<script setup lang="ts">
// The canvas' right-click menu (see canvas/menu.ts for what it lists). It grows from where it was
// opened; ↑ ↓ move, Esc or a click outside closes it. An editing item is greyed with a lock and its
// reason shows beside the menu; choosing one only repeats the reason (a toast), nothing changes.
import ContextMenu from 'primevue/contextmenu'
import { vTooltip } from '../directives/tooltip'
import { computed, onBeforeUnmount, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { MenuEntry } from '../canvas/menu'
import { MENU_ICONS } from './menuIcons'
import { register } from '../domain/escStack'

const props = defineProps<{ entries: MenuEntry[] }>()
const emit = defineEmits<{ pick: [id: string]; locked: []; why: [text: string] }>()
const { t } = useI18n()

const cm = ref<InstanceType<typeof ContextMenu> | null>(null)
const open = ref(false)
const model = computed(() =>
  props.entries.map((e) =>
    e.sep
      ? { separator: true }
      : {
          id: e.id,
          label: e.name ?? t(e.label),
          key: e.key,
          note: e.note,
          locked: !!e.locked,
          glyph: e.icon ? MENU_ICONS[e.icon] : null,
          on: e.on,
          tip: e.tip ? t(e.tip) : undefined,
          // a view item that does not apply is greyed but not PrimeVue-disabled (that turns pointer
          // events off and its reason would never show); choosing it repeats its reason (a toast)
          dis: !!e.disabled,
          command: () => (e.disabled ? (e.tip ? emit('why', t(e.tip)) : undefined) : e.locked ? emit('locked') : emit('pick', e.id)),
        },
  ),
)

function show(ev: MouseEvent) {
  open.value = true
  cm.value?.show(ev)
}
function hide() {
  cm.value?.hide()
  open.value = false
}
// hidden by its own Esc: clear the flag after that Esc has finished (see InspectorPane)
function onHide() {
  setTimeout(() => (open.value = false), 0)
}
// a locked or greyed item is aria-disabled for assistive tech, on its menuitem, without
// PrimeVue's own disabled (which turns pointer events off: its reason would never show)
const pt = {
  item: ({ context }: { context: { item: { locked?: boolean; dis?: boolean } } }) => ({
    'aria-disabled': context.item.locked || context.item.dis ? 'true' : undefined,
  }),
}
const offEsc = register('popover', () => open.value, hide)
onBeforeUnmount(offEsc)
defineExpose({ show, hide, isOpen: () => open.value })
</script>

<template>
  <ContextMenu ref="cm" class="gc-menu" :model="model" :pt="pt" :aria-label="t('menu.aria')" @hide="onHide">
    <template #item="{ item, props: p }">
      <a
        v-tooltip.right="item.tip ? { value: item.tip, showDelay: 150 } : null"
        v-bind="p.action"
        class="gm-item"
        :class="{ locked: item.locked, dis: item.dis }"
        :aria-description="item.tip"
      >
        <svg v-if="item.glyph" class="gm-icon" viewBox="0 0 16 16" aria-hidden="true"><path v-for="d in item.glyph" :key="d" :d="d" /></svg>
        <span v-else class="gm-icon" aria-hidden="true" />
        <span class="gm-label">{{ item.label }}</span>
        <span v-if="item.note" class="gm-note">{{ item.note }}</span>
        <kbd v-if="item.key" class="gm-key">{{ item.key }}</kbd>
        <span v-if="item.on" class="gm-check" aria-hidden="true">✓</span>
        <svg v-if="item.locked" class="gm-lock" viewBox="0 0 16 16" aria-hidden="true">
          <rect x="3.5" y="7" width="9" height="6.5" rx="1.2" />
          <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
        </svg>
      </a>
    </template>
  </ContextMenu>
</template>

<style>
.gc-menu.p-contextmenu {
  min-width: 190px;
  max-width: calc(100vw - 16px);
  font-size: 13px;
}
.gc-menu .gm-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 8px;
  cursor: pointer;
  color: inherit;
  text-decoration: none;
}
.gc-menu .gm-item.locked,
.gc-menu .gm-item.dis {
  color: var(--muted);
  cursor: default;
}
.gc-menu .gm-icon {
  width: 14px;
  height: 14px;
  flex: none;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.4;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.gc-menu .gm-label {
  flex: 1;
  white-space: nowrap;
}
/* (its frame: tip.css) */
.gc-menu .gm-key {
  color: var(--muted);
}
.gc-menu .gm-note {
  color: var(--muted);
  font-size: 12px;
}
.gc-menu .gm-check {
  color: var(--accent);
}
.gc-menu .gm-lock {
  width: 12px;
  height: 12px;
  flex: none;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.4;
  opacity: 0.75;
}
</style>
