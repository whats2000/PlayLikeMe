<script setup lang="ts">
import { useI18n } from 'vue-i18n'

const { t } = useI18n()
const regions = ['titlebar', 'canvas', 'inspector', 'timeline', 'health'] as const
</script>

<template>
  <div class="shell">
    <div v-for="r in regions" :key="r" :data-region="r" :aria-label="t(`region.${r}`)" />
  </div>
</template>

<style scoped>
.shell {
  display: flex;
  flex-direction: column;
  height: 100%;
}

[data-region='titlebar'] {
  min-height: 2.5rem;
}
</style>
