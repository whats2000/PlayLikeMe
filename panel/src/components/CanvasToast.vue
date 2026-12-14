<script setup lang="ts">
// The canvas' one toast: a sentence, at most one action, and × to dismiss it. The action is a real
// (outlined) button, not a link; × lets a narrow canvas have the space under it back at once.
import Button from 'primevue/button'
import { useI18n } from 'vue-i18n'

defineProps<{ text: string; action: string | null }>()
const emit = defineEmits<{ act: []; close: [] }>()
const { t } = useI18n()
</script>

<template>
  <div class="gc-toast" role="status">
    <span class="gt-text">{{ text }}</span>
    <Button v-if="action" class="gt-act" :label="action" variant="outlined" severity="secondary" size="small" @click="emit('act')" />
    <Button class="gt-x" variant="outlined" severity="secondary" size="small" :aria-label="t('canvas.toastClose')" @click="emit('close')">
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
    </Button>
  </div>
</template>

<style scoped>
.gc-toast {
  position: absolute;
  z-index: 5;
  left: 50%;
  bottom: 14px;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 10px;
  max-width: calc(100% - 24px);
  box-sizing: border-box;
  padding: 6px 6px 6px 12px;
  border-radius: 8px;
  background: var(--card);
  border: 1px solid var(--border-strong);
  box-shadow: 0 4px 14px rgb(0 0 0 / 0.18);
  font-size: 12.5px;
}
.gt-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.gc-toast :deep(.p-button.gt-act) {
  flex: none;
  height: 26px;
  padding: 0 10px;
  /* the panel's outlined button (the inspector's Enter): the strong border on the card colour */
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  background: var(--card);
  color: var(--fg);
  font-size: 12px;
  font-weight: 400;
  white-space: nowrap;
}
.gc-toast :deep(.p-button.gt-act:not(:disabled):hover) {
  background: color-mix(in srgb, var(--fg) 7%, var(--card));
  border-color: var(--border-strong);
  color: var(--fg);
}
.gc-toast :deep(.p-button.gt-x) {
  flex: none;
  width: 28px;
  height: 26px;
  padding: 0;
  /* outlined as the action (the board's toast): two buttons side by side, not a button and a glyph */
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  background: var(--card);
  color: var(--fg);
}
.gc-toast :deep(.p-button.gt-x:not(:disabled):hover) {
  background: color-mix(in srgb, var(--fg) 7%, var(--card));
  border-color: var(--border-strong);
  color: var(--fg);
}
.gt-x svg {
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
  stroke-linecap: round;
}
</style>
