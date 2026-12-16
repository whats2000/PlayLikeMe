<script setup lang="ts">
// The health row under the timeline: nothing at rest (the dot at the end of the timeline row says
// all is well); on a version mismatch or a lost connection a 30 px row grows leftwards out of the
// dot and the rows above move up with it; on reconnect it shrinks back into the dot. A version
// mismatch between the daemon and the disk also offers 重新啟動: the daemon restarts on the version
// on disk and the run goes on from the next step.
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { api } from '../api/client'
import { useHealth } from '../composables/useHealth'
import { vTooltip } from '../directives/tooltip'
import { useConnection } from '../stores/connection'
import { useToasts } from '../stores/toasts'

/** how long 重新啟動 waits for the connection to drop and come back before it is free again */
const RESTART_WAIT_MS = 30_000

const { t } = useI18n()
const { offline, full, banner, announce, tone } = useHealth()
const conn = useConnection()
const toasts = useToasts()

/** the daemon is not the version on disk, and it can be asked (a lost connection cannot ask) */
const canRestart = computed(() => conn.mismatch && !offline.value)
const restarting = ref(false)
let wait: ReturnType<typeof setTimeout> | undefined
function free(): void {
  clearTimeout(wait)
  restarting.value = false
}
async function restart(): Promise<void> {
  if (restarting.value) return
  restarting.value = true
  try {
    const answer = await api.restart()
    toasts.show(t('health.restarting', { version: answer.version ?? conn.disk ?? '' }))
    // busy until the socket drops and returns (below); if it never does, not for ever
    wait = setTimeout(free, RESTART_WAIT_MS)
  } catch (e) {
    free()
    toasts.show(t('health.restartFailed', { e: e instanceof Error ? e.message : String(e) }))
  }
}
// the new process is up: a version still different shows the button again, the same one retracts the row
watch(() => conn.state, (s) => { if (s === 'online') free() })
onBeforeUnmount(() => clearTimeout(wait))
</script>

<template>
  <div class="health" :data-tone="tone">
    <div class="sr-only" role="status">{{ announce }}</div>
    <div class="banw" :class="{ on: full }">
      <div class="hs-ban" :class="{ on: full, off: offline }" :inert="full ? undefined : true">
        <span class="hs-dot" aria-hidden="true" />
        <span class="hs-more" aria-live="off">{{ banner }}</span>
        <span v-if="offline" class="hs-r">{{ t('health.reconnecting') }}</span>
        <button
          v-if="canRestart"
          v-tooltip.top="t('health.restartTip')"
          type="button"
          class="hs-acc"
          data-a="restart"
          :disabled="restarting"
          :aria-busy="restarting || undefined"
          @click="restart"
        >
          <i v-if="restarting" class="hs-spin" aria-hidden="true" />
          <svg v-else viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" /><path d="M3 3v5h5" /></svg>
          <span>{{ t('health.restart') }}</span>
        </button>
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
/* the accent button: only for an action that changes what is running */
.hs-acc {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 26px;
  padding: 0 10px;
  border: 1px solid var(--accent);
  border-radius: 6px;
  background: var(--accent);
  color: var(--bg);
  font: inherit;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
}
.hs-acc:not(:disabled):hover {
  filter: brightness(1.1);
}
.hs-acc:not(:disabled):active {
  filter: brightness(0.88);
}
.hs-acc:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.hs-acc:disabled {
  opacity: 0.4;
  cursor: default;
}
.hs-acc[aria-busy='true']:disabled {
  opacity: 0.8;
}
.hs-acc svg {
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.hs-spin {
  width: 12px;
  height: 12px;
  flex: none;
  border: 2px solid color-mix(in srgb, currentColor 30%, transparent);
  border-top-color: currentColor;
  border-radius: 50%;
  animation: hs-spin 0.8s linear infinite;
}
@keyframes hs-spin {
  to {
    transform: rotate(360deg);
  }
}
@media (prefers-reduced-motion: reduce) {
  .hs-spin {
    animation: none;
  }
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
