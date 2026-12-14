<script setup lang="ts">
import Button from 'primevue/button'
import { vTooltip } from '../directives/tooltip'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRunStatus } from '../composables/useRunStatus'
import { useLayout } from '../stores/layout'
import { useRun } from '../stores/run'
import RunControls from './RunControls.vue'
import SettingsMenu from './SettingsMenu.vue'
import StatusSentence from './StatusSentence.vue'
import VersionChip from './VersionChip.vue'

defineEmits<{ 'open-run-start': [] }>()
const { t } = useI18n()
const layout = useLayout()
const run = useRun()
const { status } = useRunStatus()

// "toy #0001": the run is named by what follows the scenario's id in its own
const name = computed(() => {
  const d = run.doc
  if (!d) return '—'
  const id = d.run?.id
  return d.scenario.id + (id ? ` #${id.replace(`${d.scenario.id}-`, '')}` : '')
})
const inspTip = computed(() => (layout.inspectorOpen ? t('inspector.hide') : t('inspector.show')))
</script>

<template>
  <div class="region tb" data-region="titlebar" :aria-label="t('region.titlebar')">
    <div class="scn" :data-k="status.kind">
      <span class="scn-dot" aria-hidden="true" />
      <span class="scn-name">{{ name }}</span>
    </div>
    <StatusSentence :status="status" />
    <span class="tb-gap" />
    <VersionChip />
    <RunControls @open-run-start="$emit('open-run-start')" />
    <Button
      v-tooltip.bottom="inspTip"
      class="tb-insp"
      variant="text"
      severity="secondary"
      size="small"
      :aria-label="inspTip"
      :aria-pressed="layout.inspectorOpen"
      @click="layout.toggle()"
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" />
        <path v-if="layout.dock === 'bottom'" d="M1.5 9.5h13" />
        <path v-else-if="layout.dock === 'left'" d="M6 2.5v11" />
        <path v-else d="M10 2.5v11" />
      </svg>
    </Button>
    <SettingsMenu />
  </div>
</template>

<style scoped>
.tb {
  height: 2.5rem;
  flex: none;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 6px 0 8px;
  min-width: 0;
  white-space: nowrap;
  border-bottom: 1px solid var(--border);
  background: var(--side);
}
.tb-gap {
  flex: 1 1 0;
  min-width: 0;
}
.scn {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 6px 0 4px;
  font-weight: 600;
  min-width: 0;
  max-width: 40%;
  flex: 0 1 auto;
  --c: var(--muted);
}
.scn[data-k='running'] { --c: var(--ok) }
.scn[data-k='waiting'] { --c: var(--warn) }
.scn[data-k='failed'],
.scn[data-k='paused'] { --c: var(--danger) }
.scn[data-k='held'] { --c: var(--past) }
.scn-dot {
  width: 8px;
  height: 8px;
  flex: none;
  border-radius: 50%;
  background: var(--c);
  transition: background-color var(--motion) var(--ease);
}
.scn-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.tb-insp[aria-pressed='true'] {
  background: color-mix(in srgb, var(--fg) 10%, transparent);
}
.tb-insp {
  width: 28px;
  height: 28px;
  padding: 0;
  flex: none;
}
.tb svg {
  width: 16px;
  height: 16px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.4;
}
</style>
