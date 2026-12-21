<script setup lang="ts">
// The health row under the timeline: nothing at rest (the dot at the end of the timeline row says
// all is well); when the author has something to do, or the connection is lost, a 30 px row grows
// leftwards out of the dot and the rows above move up with it; when it is over it shrinks back into
// the dot. A program older than the disk also offers 重新啟動: the daemon restarts on the version on
// disk and the run goes on from the next step. Frames filling the disk offer 整理: Settings > Advanced
// opens from the gear. The yellow rows end in a ×: it folds the row
// into the dot (still yellow), and the dot opens it again (HealthDot). Which cases get a row is
// `useHealth`'s.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { api } from '../api/client'
import { useHealth } from '../composables/useHealth'
import { vTooltip } from '../directives/tooltip'
import { useConnection } from '../stores/connection'
import { useFrameKeep } from '../stores/frameKeep'
import { useToasts } from '../stores/toasts'
import LoadingSpin from './LoadingSpin.vue'

/** how long 重新啟動 waits for the connection to drop and come back before it is free again */
const RESTART_WAIT_MS = 30_000

const { t } = useI18n()
const { offline, full, kind, banner, announce, tone, fold } = useHealth()
const conn = useConnection()
const toasts = useToasts()
const keep = useFrameKeep()

/** a panel this narrow shows the short wording; the full sentence is the row's tip */
const NARROW = '(max-width: 480px)'
const narrow = ref(false)
let mq: MediaQueryList | undefined
const onNarrow = (e: { matches: boolean }) => { narrow.value = e.matches }
onMounted(() => {
  if (typeof matchMedia !== 'function') return
  mq = matchMedia(NARROW)
  narrow.value = mq.matches
  mq.addEventListener?.('change', onNarrow)
})
onBeforeUnmount(() => mq?.removeEventListener?.('change', onNarrow))
const fullTip = computed(() => (narrow.value && banner.value.short ? banner.value.full : null))

/** × folds the row into the dot, and the dot has the focus (the button is gone with the row) */
function foldAway(): void {
  document.querySelector<HTMLElement>('[data-a="health-dot"]')?.focus({ preventScroll: true })
  fold()
}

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
  // a restart onto a disk that still differs is a new case: its row shows
  conn.foldedProg = null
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
      <div class="hs-ban" :class="{ on: full, off: offline, short: !!banner.short }" :inert="full ? undefined : true">
        <span class="hs-dot" aria-hidden="true" />
        <span v-tooltip.top="fullTip" class="hs-more" aria-live="off">
          <span class="hs-l">{{ banner.full }}</span>
          <span v-if="banner.short" class="hs-s" aria-hidden="true">{{ banner.short }}</span>
        </span>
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
          <LoadingSpin v-if="restarting" :delay="0" />
          <svg v-else viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" /><path d="M3 3v5h5" /></svg>
          <span>{{ t('health.restart') }}</span>
        </button>
        <button
          v-if="kind === 'disk'"
          v-tooltip.top="t('health.tidyTip')"
          type="button"
          class="hs-acc"
          data-a="tidy"
          @click="keep.openAsked++"
        >
          <span>{{ t('health.tidy') }}</span>
        </button>
        <button
          v-if="kind !== 'off'"
          v-tooltip.top="t('health.foldTip')"
          type="button"
          class="hs-fold"
          :aria-label="t('health.fold')"
          @click="foldAway"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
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
/* the short wording stands in for the full sentence on a narrow panel */
.hs-s {
  display: none;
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
@media (max-width: 480px) {
  .hs-r {
    display: none;
  }
  .hs-ban.short .hs-l {
    display: none;
  }
  .hs-ban.short .hs-s {
    display: inline;
  }
}
/* × at the row's right end: icon only, in the row it folds */
.hs-fold {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  margin-left: -2px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--muted);
  cursor: pointer;
}
.hs-fold:hover {
  background: color-mix(in srgb, var(--muted) 20%, transparent);
  color: var(--fg);
}
.hs-fold:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
.hs-fold svg {
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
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
