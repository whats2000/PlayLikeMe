<script setup lang="ts">
// The panel's toasts: one stack just above the timeline, oldest on top, so a toast is seen
// whatever the canvas shows (also with the inspector maximised). The space between toasts lets
// clicks through. Each has its sentence, at most one action and ×; an action that takes time turns
// into a spinner that says what it is doing until it ends.
import Button from 'primevue/button'
import { useI18n } from 'vue-i18n'
import { useToasts } from '../stores/toasts'

const { t } = useI18n()
const toasts = useToasts()
</script>

<template>
  <div class="toasts" role="status" data-through="true">
    <TransitionGroup name="toast">
      <div v-for="x in toasts.items" :key="x.n" class="toast" :aria-busy="x.working || undefined">
        <span class="toast-tx">{{ x.text }}</span>
        <Button
          v-if="x.undo"
          class="toast-act"
          variant="outlined"
          severity="secondary"
          size="small"
          data-a="act"
          :disabled="x.working"
          :aria-busy="x.working || undefined"
          @click="toasts.act(x.n)"
        >
          <template v-if="x.working"><i class="toast-spin" aria-hidden="true" />{{ x.busy || t('ctl.busy') }}</template>
          <template v-else>{{ x.label || t('canvas.undo') }}</template>
        </Button>
        <Button class="toast-x" variant="outlined" severity="secondary" size="small" data-a="close" :aria-label="t('canvas.toastClose')" @click="toasts.clear(x.n)">
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
        </Button>
      </div>
    </TransitionGroup>
  </div>
</template>

<style scoped>
.toasts {
  position: absolute;
  left: 8px;
  right: 8px;
  bottom: calc(100% + 8px);
  z-index: 80;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  pointer-events: none;
}
.toast {
  pointer-events: auto;
  display: flex;
  align-items: center;
  gap: 10px;
  max-width: 100%;
  box-sizing: border-box;
  padding: 6px 6px 6px 12px;
  border-radius: 8px;
  background: var(--card);
  border: 1px solid var(--border-strong);
  box-shadow: 0 4px 14px rgb(0 0 0 / 0.18);
  font-size: 12.5px;
  color: var(--fg);
}
.toast-tx {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.toast :deep(.p-button.toast-act) {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 26px;
  padding: 0 10px;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  background: var(--card);
  color: var(--fg);
  font-size: 12px;
  font-weight: 400;
  white-space: nowrap;
}
.toast :deep(.p-button.toast-act:not(:disabled):hover),
.toast :deep(.p-button.toast-x:not(:disabled):hover) {
  background: color-mix(in srgb, var(--fg) 7%, var(--card));
  border-color: var(--border-strong);
  color: var(--fg);
}
.toast :deep(.p-button.toast-x) {
  flex: none;
  width: 28px;
  height: 26px;
  padding: 0;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  background: var(--card);
  color: var(--fg);
}
.toast-x svg {
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
  stroke-linecap: round;
}
.toast-spin {
  width: 10px;
  height: 10px;
  border: 2px solid color-mix(in srgb, var(--fg) 25%, transparent);
  border-top-color: var(--fg);
  border-radius: 50%;
  animation: toast-spin 0.8s linear infinite;
}
@keyframes toast-spin {
  to {
    transform: rotate(360deg);
  }
}
.toast-enter-active,
.toast-leave-active {
  transition:
    opacity var(--motion) var(--ease),
    transform var(--motion) var(--ease);
}
.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translateY(12px);
}
@media (prefers-reduced-motion: reduce) {
  .toast-spin {
    animation: none;
  }
}
</style>
