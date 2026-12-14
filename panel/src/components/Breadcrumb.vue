<script setup lang="ts">
// Where the canvas stands: the scenario, then the state when its level 2 is open (with the step
// it shows when that is not the current one) and ☰ to jump to one of its event groups.
import Menu from 'primevue/menu'
import { vTooltip } from '../directives/tooltip'
import { computed, onBeforeUnmount, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { register } from '../domain/escStack'
import type { Level } from '../stores/canvas'

export interface JumpGroup {
  key: string
  title: string
  /** the group the step decided in */
  on: boolean
}

const props = withDefaults(defineProps<{ scenario: string | null; level: Level; stepRef?: string | null; groups?: JumpGroup[] }>(), {
  stepRef: null,
  groups: () => [],
})
const emit = defineEmits<{ up: []; fit: []; jump: [key: string] }>()
const { t } = useI18n()
const inState = computed(() => (props.level.kind === 'state' ? props.level.id : null))

const menu = ref<InstanceType<typeof Menu> | null>(null)
const menuOpen = ref(false)
const items = computed(() => props.groups.map((g) => ({ label: g.title, on: g.on, command: () => emit('jump', g.key) })))
function toggle(e: Event) {
  menuOpen.value = !menuOpen.value
  menu.value?.toggle(e)
}
function onHide() {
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
</script>

<template>
  <nav class="bc" :aria-label="t('canvas.states')">
    <button v-if="inState" v-tooltip.bottom="t('canvas.backTip')" type="button" class="bc-i bc-up" @click="emit('up')">
      {{ scenario ?? t('canvas.states') }}
    </button>
    <span v-else class="bc-i bc-cur" aria-current="page">{{ scenario ?? t('canvas.states') }}</span>
    <template v-if="inState">
      <span class="bc-sep" aria-hidden="true">›</span>
      <button v-tooltip.bottom="t('canvas.fit')" type="button" class="bc-i bc-cur bc-state" aria-current="page" @click="emit('fit')">{{ inState }}</button>
      <span v-if="stepRef" class="bc-step">{{ stepRef }}</span>
      <button
        v-if="groups.length"
        v-tooltip.bottom="menuOpen ? null : t('canvas.jump')"
        type="button"
        class="bc-jump"
        :aria-label="t('canvas.jump')"
        aria-haspopup="true"
        :aria-expanded="menuOpen"
        @click="toggle"
      >
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 4.5h10M3 8h10M3 11.5h10" /></svg>
        <span>{{ groups.length }}</span>
      </button>
      <Menu ref="menu" class="bc-menu" :model="items" popup @hide="onHide">
        <template #item="{ item, props: p }">
          <a v-bind="p.action" class="bm-item" :class="{ on: item.on }">
            <span class="bm-label">{{ item.label }}</span>
          </a>
        </template>
      </Menu>
    </template>
  </nav>
</template>

<style scoped>
.bc {
  position: absolute;
  top: 8px;
  left: 8px;
  z-index: 3;
  display: flex;
  align-items: center;
  gap: 4px;
  max-width: calc(100% - 200px);
  min-width: 0;
  height: 32px;
  padding: 0 10px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: color-mix(in srgb, var(--bg) 92%, transparent);
  box-shadow: 0 1px 4px rgb(0 0 0 / 0.08);
  font-size: 13px;
  box-sizing: border-box;
}
.bc-i {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
}
.bc-cur {
  font-weight: 600;
}
.bc-up,
.bc-state,
.bc-jump {
  border: 0;
  background: none;
  cursor: pointer;
  padding: 0;
  font: inherit;
  color: inherit;
}
.bc-up {
  color: var(--accent);
  flex: 0 1 auto;
}
.bc-state {
  font-weight: 600;
}
.bc-sep {
  color: var(--muted);
}
.bc-step {
  color: var(--muted);
  font-size: 11.5px;
  white-space: nowrap;
}
.bc-jump {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  flex: none;
  height: 24px;
  padding: 0 5px;
  margin-left: 2px;
  border-radius: 5px;
  color: var(--muted);
  font-size: 12px;
}
.bc-jump:hover,
.bc-up:hover,
.bc-state:hover {
  background: color-mix(in srgb, var(--fg) 8%, transparent);
}
.bc-jump svg {
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
  stroke-linecap: round;
}
@media (max-width: 480px) {
  .bc {
    max-width: calc(100% - 180px);
    padding: 0 8px;
  }
}
</style>

<style>
.bc-menu.p-menu {
  min-width: 200px;
  max-width: calc(100vw - 16px);
  font-size: 13px;
}
.bc-menu .bm-item {
  display: flex;
  align-items: center;
  padding: 5px 8px;
  cursor: pointer;
  color: inherit;
  text-decoration: none;
}
.bc-menu .bm-item.on {
  font-weight: 600;
}
.bc-menu .bm-label {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
</style>
