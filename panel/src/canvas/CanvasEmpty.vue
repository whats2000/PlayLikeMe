<script setup lang="ts">
// The canvas of a scenario with nothing in it yet: 還是空的, and who builds it one press away. The
// agent composer opens with the request begun; words the author already has there stay.
// With no scenario at all (`scenario` null): 還沒有情境, and a new or an installed one; each opens
// its form in the scenario list at the top left, where the next one is made.
import Button from 'primevue/button'
import { useI18n } from 'vue-i18n'
import { useAddScenario, type AddKind } from '../stores/addScenario'
import { useAgent } from '../stores/agent'
import { useInbox } from '../stores/inbox'

const props = defineProps<{ scenario: string | null }>()
const add = useAddScenario()
const { t } = useI18n()
const agent = useAgent()

function first(k: AddKind, e: MouseEvent): void {
  add.ask(k, e.currentTarget as HTMLElement)
}
function ask(): void {
  if (!props.scenario) return
  useInbox().dropReturn()
  if (!agent.text.trim()) agent.text = t('canvas.buildPrompt', { s: props.scenario })
  agent.open = true
  agent.caretTo(null)
}
</script>

<template>
  <div v-if="!scenario" class="gc-empty" data-testid="canvas-none">
    <span>{{ t('runs.noneYet') }}</span>
    <div class="gc-first">
      <Button class="gc-build" size="small" data-a="first-new" @click="first('new', $event)">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
        <span>{{ t('runs.add.new') }}</span>
      </Button>
      <Button class="gc-alt" size="small" data-a="first-install" @click="first('install', $event)">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14" /></svg>
        <span>{{ t('runs.add.install') }}</span>
      </Button>
    </div>
  </div>
  <div v-else class="gc-empty" data-testid="canvas-empty">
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
.gc-first {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
  padding: 0 12px;
}
.gc-empty :deep(.p-button.gc-alt) {
  height: 28px;
  gap: 6px;
  padding: 0 10px;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  background: transparent;
  color: var(--fg);
  font-size: 12px;
  font-weight: 600;
  pointer-events: auto;
}
.gc-empty :deep(.p-button.gc-alt:hover) {
  background: color-mix(in srgb, var(--fg) 7%, transparent);
}
.gc-empty :deep(.p-button.gc-alt:active) {
  background: color-mix(in srgb, var(--fg) 12%, transparent);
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
