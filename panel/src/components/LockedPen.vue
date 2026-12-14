<script setup lang="ts">
// The pen beside parameters: there, locked, and it says why (this version only views). Hover and
// a click say the same sentence; a click shows the canvas's view-only note.
import { vTooltip } from '../directives/tooltip'
import { useI18n } from 'vue-i18n'
import { useCanvas } from '../stores/canvas'

const { t } = useI18n()
const canvas = useCanvas()
</script>

<template>
  <button
    v-tooltip.left="t('menu.editLater')"
    type="button"
    class="pen"
    aria-disabled="true"
    :aria-label="t('insp.params')"
    :aria-description="t('menu.editLater')"
    @click="canvas.refuse()"
  >
    <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10.5 2.5l3 3-8 8H2.5v-3z M9 4l3 3" /></svg>
  </button>
</template>

<style scoped>
.pen {
  margin: -6px 0 -6px auto;
  width: 24px;
  height: 22px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 4px;
  background: none;
  color: var(--muted);
  opacity: 0.55;
  cursor: not-allowed;
}
.pen:hover,
.pen:focus-visible {
  background: color-mix(in srgb, var(--muted) 12%, transparent);
}
.pen svg {
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.4;
  stroke-linejoin: round;
}
</style>
