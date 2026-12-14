<script setup lang="ts">
// The health row under the timeline: nothing at rest (the dot at the end of the timeline row says
// all is well); on a version mismatch or a lost connection a 30 px row grows leftwards out of the
// dot and the rows above move up with it; on reconnect it shrinks back into the dot.
import { useI18n } from 'vue-i18n'
import { useHealth } from '../composables/useHealth'

const { t } = useI18n()
const { offline, full, banner, announce, tone } = useHealth()
</script>

<template>
  <div class="health" :data-tone="tone">
    <div class="sr-only" role="status">{{ announce }}</div>
    <div class="banw" :class="{ on: full }">
      <div class="hs-ban" :class="{ on: full, off: offline }" :inert="full ? undefined : true">
        <span class="hs-dot" aria-hidden="true" />
        <span class="hs-more" aria-live="off">{{ banner }}</span>
        <span v-if="offline" class="hs-r">{{ t('health.reconnecting') }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.health {
  flex: none;
  --hs-ban-h: 30px;
}

.banw {
  height: 0;
  overflow: hidden;
  transition: height var(--motion) var(--ease);
}
.banw.on {
  height: var(--hs-ban-h);
}

/* The row grows leftwards out of the dot: clipped to the dot's corner at rest. */
.hs-ban {
  display: flex;
  align-items: center;
  gap: 8px;
  box-sizing: border-box;
  height: var(--hs-ban-h);
  padding: 0 6px 0 12px;
  font-size: 12px;
  white-space: nowrap;
  border-top: 1px solid color-mix(in srgb, var(--muted) 40%, transparent);
  background: color-mix(in srgb, var(--warn) 16%, var(--side));
  clip-path: inset(0 0 0 calc(100% - 64px) round 6px);
  opacity: 0.4;
  pointer-events: none;
  transition:
    clip-path var(--motion) var(--ease),
    opacity var(--motion) var(--ease);
}
.hs-ban.on {
  clip-path: inset(0 0 0 0);
  opacity: 1;
  pointer-events: auto;
}
.hs-ban.off {
  background: color-mix(in srgb, var(--danger) 16%, var(--side));
}
.hs-more {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}
.hs-r {
  flex: none;
  color: var(--muted);
}
@media (max-width: 480px) {
  .hs-r {
    display: none;
  }
}

.hs-dot {
  width: 8px;
  height: 8px;
  flex: none;
  border-radius: 50%;
  background: var(--ok);
  transition: background-color var(--motion) var(--ease);
}
[data-tone='warn'] .hs-dot {
  background: var(--warn);
}
[data-tone='off'] .hs-dot {
  background: var(--danger);
}
[data-tone='wait'] .hs-dot {
  background: var(--muted);
}
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
</style>
