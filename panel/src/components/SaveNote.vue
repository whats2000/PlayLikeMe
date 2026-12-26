<script setup lang="ts">
// Beside a setting's name: that its change is being saved, then that it is (and what that cleared).
import { useI18n } from 'vue-i18n'

export type Note = 'saving' | { cleared: number }
defineProps<{ note?: Note }>()
const { t } = useI18n()
</script>

<template>
  <span class="sn" role="status">
    <Transition name="sn" mode="out-in">
      <span v-if="note === 'saving'" key="ing" class="sn-t ing" data-note="saving">{{ t('adv.saving') }}</span>
      <span v-else-if="note" key="ok" class="sn-t ok" data-note="saved">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 5 5 9-10" /></svg>{{ note.cleared ? t('adv.savedCleared', { n: note.cleared }) : t('adv.saved') }}
      </span>
    </Transition>
  </span>
</template>

<style scoped>
.sn {
  flex: none;
  font-size: 12px;
  white-space: nowrap;
}
.sn-t {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  color: var(--muted);
}
.sn-t.ok {
  color: var(--ok);
}
.sn svg {
  width: 13px;
  height: 13px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2.5;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.sn-enter-active,
.sn-leave-active {
  transition: opacity 120ms ease-out;
}
.sn-enter-from,
.sn-leave-to {
  opacity: 0;
}
@media (prefers-reduced-motion: reduce) {
  .sn-enter-active,
  .sn-leave-active {
    transition: none;
  }
}
</style>
