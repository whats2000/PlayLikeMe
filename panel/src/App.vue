<script setup lang="ts">
import { onBeforeUnmount, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import HealthStrip from './components/HealthStrip.vue'
import { useConnection } from './stores/connection'

const { t } = useI18n()
const conn = useConnection()
const regions = ['titlebar', 'canvas', 'inspector', 'timeline'] as const

onMounted(() => conn.start())
onBeforeUnmount(() => conn.stop())
</script>

<template>
  <div class="shell">
    <div v-for="r in regions" :key="r" class="region" :data-region="r" :aria-label="t(`region.${r}`)" />
    <HealthStrip data-region="health" :aria-label="t('region.health')" />
  </div>
</template>

<style scoped>
.shell {
  display: flex;
  flex-direction: column;
  height: 100%;
}

[data-region='canvas'] {
  flex: 1;
}

[data-region='titlebar'] {
  min-height: 2.5rem;
}

/* Offline: the whole panel greys out; the health strip stays in colour. */
.region {
  transition:
    filter var(--motion) ease-out,
    opacity var(--motion) ease-out;
}
</style>

<style>
html.is-offline .shell > .region {
  filter: grayscale(1);
  opacity: 0.6;
}
</style>
