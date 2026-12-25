<script setup lang="ts">
// The canvas' corner tools: − 100% + ⤢ and ⋯ (Minimap, Reset layout).
// The percentage is live; clicking it returns to 100 %. On a narrow canvas − and + leave the bar
// and ⋯ carries zoom in, zoom out and 100 % instead; a wide one does not repeat them there.
import Button from 'primevue/button'
import Menu from 'primevue/menu'
import { vTooltip } from '../directives/tooltip'
import { computed, onBeforeUnmount, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { register } from '../domain/escStack'
import { MENU_ICONS } from './menuIcons'

const props = defineProps<{
  zoom: number
  minimap: boolean
  /** what fit frames, said in its tooltip (level 2 with a group picked: that event) */
  fitTip?: string | null
  /** Reset layout does not apply (level 2 with nothing moved) */
  resetOff?: boolean
  /** Reset layout's tooltip (level 2 says what it resets, or why it is greyed) */
  resetTip?: string | null
}>()
const emit = defineEmits<{
  zoomIn: []
  zoomOut: []
  zoom100: []
  fit: []
  reset: []
  minimap: []
}>()
const { t } = useI18n()

const pct = computed(() => `${Math.round(props.zoom * 100)}%`)

const menu = ref<InstanceType<typeof Menu> | null>(null)
const menuOpen = ref(false)
const bar = ref<HTMLElement | null>(null)
/** the bar's − and + are collapsed (the narrow canvas' container rule), read when ⋯ opens */
const zoomInMenu = ref(false)
const zoomItems = computed(() => [
  { label: t('canvas.zoomIn'), glyph: MENU_ICONS.plus, command: () => emit('zoomIn') },
  { label: t('canvas.zoomOut'), glyph: MENU_ICONS.minus, command: () => emit('zoomOut') },
  { label: t('canvas.zoomTo100'), glyph: MENU_ICONS.fit, command: () => emit('zoom100') },
])
const items = computed(() => [
  ...(zoomInMenu.value ? zoomItems.value : []),
  { label: t('canvas.minimap'), glyph: MENU_ICONS.map, on: props.minimap, command: () => emit('minimap') },
  {
    label: t('canvas.resetLayout'),
    glyph: MENU_ICONS.reset,
    tip: props.resetTip ?? undefined,
    dis: !!props.resetOff,
    // greyed, not PrimeVue-disabled (that turns pointer events off, and its reason would never show)
    command: () => (props.resetOff ? undefined : emit('reset')),
  },
])
const pt = {
  item: ({ context }: { context: { item: { dis?: boolean } } }) => ({ 'aria-disabled': context.item.dis ? 'true' : undefined }),
}
function toggleMenu(e: Event) {
  const minus = bar.value?.querySelector('.cc-zoom')
  zoomInMenu.value = !!minus && getComputedStyle(minus).display === 'none'
  menuOpen.value = !menuOpen.value
  menu.value?.toggle(e)
}
// hidden by its own Esc: clear the flag after that Esc has finished (see InspectorPane)
function onMenuHide() {
  setTimeout(() => (menuOpen.value = false), 0)
}
const offEsc = register(
  'popover',
  () => menuOpen.value,
  () => {
    menu.value?.hide()
    menuOpen.value = false
  },
)
onBeforeUnmount(offEsc)
defineExpose({
  isOpen: () => menuOpen.value,
  close: () => {
    menu.value?.hide()
    menuOpen.value = false
  },
})
</script>

<template>
  <div ref="bar" class="cc" role="toolbar" :aria-label="t('region.canvas')">
    <Button v-tooltip.bottom="t('canvas.zoomOut')" class="cc-b cc-zoom" variant="text" severity="secondary" size="small" :aria-label="t('canvas.zoomOut')" @click="emit('zoomOut')">
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8h9" /></svg>
    </Button>
    <button v-tooltip.bottom="t('canvas.zoomPct')" type="button" class="cc-pct" :aria-label="t('canvas.zoomPct')" @click="emit('zoom100')">{{ pct }}</button>
    <Button v-tooltip.bottom="t('canvas.zoomIn')" class="cc-b cc-zoom" variant="text" severity="secondary" size="small" :aria-label="t('canvas.zoomIn')" @click="emit('zoomIn')">
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8h9M8 3.5v9" /></svg>
    </Button>
    <Button v-tooltip.bottom="fitTip ?? t('canvas.fit')" class="cc-b cc-fit" variant="text" severity="secondary" size="small" :aria-label="fitTip ?? t('canvas.fit')" @click="emit('fit')">
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10" /></svg>
    </Button>
    <Button
      v-tooltip.bottom="menuOpen ? null : t('canvas.more')"
      class="cc-b cc-more"
      variant="text"
      severity="secondary"
      size="small"
      :aria-label="t('canvas.more')"
      aria-haspopup="true"
      :aria-expanded="menuOpen"
      @click="toggleMenu"
    >
      <svg viewBox="0 0 16 16" aria-hidden="true" class="dots"><circle cx="3.5" cy="8" r="1.1" /><circle cx="8" cy="8" r="1.1" /><circle cx="12.5" cy="8" r="1.1" /></svg>
    </Button>
    <Menu ref="menu" class="cc-menu" :model="items" :pt="pt" popup @hide="onMenuHide">
      <template #item="{ item, props: p }">
        <a v-tooltip.left="item.tip ? { value: item.tip, showDelay: 150 } : null" v-bind="p.action" class="cm-item" :class="{ dis: item.dis }" :aria-description="item.tip">
          <svg viewBox="0 0 16 16" aria-hidden="true"><path v-for="d in item.glyph" :key="d" :d="d" /></svg>
          <span class="cm-label">{{ item.label }}</span>
          <span v-if="item.on" class="cm-check" aria-hidden="true">✓</span>
        </a>
      </template>
    </Menu>
  </div>
</template>

<style scoped>
.cc {
  position: absolute;
  top: 8px;
  right: 8px;
  z-index: 3;
  display: flex;
  align-items: center;
  gap: 1px;
  padding: 2px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: color-mix(in srgb, var(--bg) 92%, transparent);
  box-shadow: 0 1px 4px rgb(0 0 0 / 0.08);
}
.cc :deep(.p-button.cc-b) {
  width: 26px;
  height: 26px;
  padding: 0;
}
.cc svg {
  width: 15px;
  height: 15px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.cc svg.dots {
  fill: currentColor;
  stroke: none;
}
.cc-pct {
  min-width: 44px;
  height: 26px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--fg);
  font: 12px ui-monospace, Consolas, monospace;
  cursor: pointer;
  font-variant-numeric: tabular-nums;
}
.cc-pct:hover {
  background: color-mix(in srgb, var(--fg) 8%, transparent);
}
.cc-pct:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
/* a narrow canvas (the demo's 440 px): − and + are in ⋯ (toggleMenu reads this) */
@container (max-width: 440px) {
  .cc :deep(.p-button.cc-zoom) {
    display: none;
  }
}
@media (max-width: 480px) {
  .cc :deep(.p-button.cc-b) {
    width: 24px;
  }
  .cc-pct {
    min-width: 38px;
  }
}
</style>

<style>
.cc-menu.p-menu {
  min-width: 170px;
  font-size: 13px;
}
.cc-menu .cm-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 8px;
  cursor: pointer;
  color: inherit;
  text-decoration: none;
}
.cc-menu .cm-item svg {
  width: 16px;
  height: 16px;
  flex: none;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.4;
  stroke-linecap: round;
}
.cc-menu .cm-label {
  flex: 1;
  white-space: nowrap;
}
.cc-menu .cm-check {
  color: var(--accent);
}
/* a view item that does not apply here: greyed, its reason in the tooltip */
.cc-menu .cm-item.dis {
  color: var(--muted);
  cursor: default;
}
</style>
