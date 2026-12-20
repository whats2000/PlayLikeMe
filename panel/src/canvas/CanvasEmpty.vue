<script setup lang="ts">
// The canvas of a scenario with nothing in it yet: 還是空的, and who builds it one press away. The
// agent composer opens with the request begun; words the author already has there stay.
import Button from 'primevue/button'
import { useI18n } from 'vue-i18n'
import { useAgent } from '../stores/agent'

const props = defineProps<{ scenario: string }>()
const { t } = useI18n()
const agent = useAgent()

function ask(): void {
  if (!agent.text.trim()) agent.text = t('canvas.buildPrompt', { s: props.scenario })
  agent.open = true
  agent.caretTo(null)
}
</script>

<template>
  <div class="gc-empty" data-testid="canvas-empty">
    <span>{{ t('canvas.empty') }}</span>
    <Button class="gc-build" size="small" data-a="build" @click="ask">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 8V4H8" /><rect width="16" height="12" x="4" y="8" rx="2" /><path d="M2 14h2M20 14h2M15 13v2M9 13v2" /></svg>
      <span>{{ t('canvas.build') }}</span>
    </Button>
  </div>
</template>

<style scoped>
.gc-empty {
  position: absolute;
  inset: 0;
  z-index: 2;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  color: var(--muted);
  font-size: 13px;
  pointer-events: none;
}
.gc-empty :deep(.p-button.gc-build) {
  height: 28px;
  gap: 6px;
  padding: 0 10px;
  border: 1px solid var(--accent);
  border-radius: 6px;
  background: var(--accent);
  color: var(--bg);
  font-size: 12px;
  font-weight: 600;
  pointer-events: auto;
}
.gc-empty :deep(.p-button.gc-build:hover) {
  filter: brightness(1.1);
}
.gc-empty svg {
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
</style>
