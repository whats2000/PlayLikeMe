<script setup lang="ts">
// Where the canvas stands: the scenario, then the state when a level-2 view is open.
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { Level } from '../stores/canvas'

const props = defineProps<{ scenario: string | null; level: Level }>()
const emit = defineEmits<{ up: [] }>()
const { t } = useI18n()
const inState = computed(() => (props.level.kind === 'state' ? props.level.id : null))
</script>

<template>
  <nav class="bc" :aria-label="t('canvas.states')">
    <button v-if="inState" type="button" class="bc-i bc-up" @click="emit('up')">{{ scenario ?? t('canvas.states') }}</button>
    <span v-else class="bc-i bc-cur" aria-current="page">{{ scenario ?? t('canvas.states') }}</span>
    <template v-if="inState">
      <span class="bc-sep" aria-hidden="true">›</span>
      <span class="bc-i bc-cur" aria-current="page">{{ inState }}</span>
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
.bc-up {
  border: 0;
  background: none;
  color: var(--accent);
  cursor: pointer;
  padding: 0;
  font: inherit;
}
.bc-sep {
  color: var(--muted);
}
@media (max-width: 480px) {
  .bc {
    max-width: calc(100% - 180px);
    padding: 0 8px;
  }
}
</style>
