<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useConnection } from '../stores/connection'

const { t, locale } = useI18n()
const tipId = 'health-tip'
const tipShown = ref(false)
const focusVisible = (el: EventTarget | null) => {
  try { return (el as Element).matches(':focus-visible') } catch { return true }
}
const onFocus = (e: FocusEvent) => { if (focusVisible(e.currentTarget)) tipShown.value = true }
const conn = useConnection()

// One tick a second keeps every "N s" on this strip current.
const now = ref(Date.now())
let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => { timer = setInterval(() => { now.value = Date.now() }, 1000) })
onBeforeUnmount(() => clearInterval(timer))

const secondsSince = (at: number) => Math.max(0, Math.floor((now.value - at) / 1000))
const offline = computed(() => conn.state === 'offline')
const full = computed(() => offline.value || conn.mismatch)
const age = computed(() => (conn.lastStepAt == null ? null : secondsSince(conn.lastStepAt)))
const lastTime = computed(() =>
  conn.lastUpdateAt == null ? t('health.never') : new Date(conn.lastUpdateAt).toLocaleTimeString(locale.value, { hour12: false }))

const banner = computed(() =>
  offline.value
    ? t('health.bannerOffline', { time: lastTime.value, n: (conn.lastUpdateAt == null ? 0 : secondsSince(conn.lastUpdateAt)) })
    : t('health.bannerMismatch', { daemon: conn.versions.daemon, disk: conn.versions.disk }))

const tip = computed(() => {
  const v = conn.versions
  const lines = [
    offline.value ? t('health.offlineTip') : conn.state === 'online' ? t('health.ok') : t('health.connecting'),
    t('health.versions', { daemon: v.daemon ?? '-', disk: v.disk ?? '-', scenario: v.scenario ?? '-' }),
    t('health.last', { time: lastTime.value }),
  ]
  return lines.join('\n')
})
// One stable announcement per state change; the ticking text is never in a live region.
const announce = computed(() =>
  offline.value ? t('health.announceOffline') : conn.mismatch ? t('health.bannerMismatch', { daemon: conn.versions.daemon, disk: conn.versions.disk }) : '')
const tone = computed(() => (offline.value ? 'off' : conn.mismatch ? 'warn' : conn.state === 'connecting' ? 'wait' : 'ok'))
</script>

<template>
  <div class="health" :data-tone="tone">
    <div class="sr-only" role="status">{{ announce }}</div>
    <div
      class="hs"
      tabindex="0"
      :aria-label="t('region.health')"
      :aria-describedby="tipShown ? tipId : undefined"
      @mouseenter="tipShown = true"
      @mouseleave="tipShown = false"
      @focus="onFocus"
      @blur="tipShown = false"
      @keydown.esc="tipShown = false"
    >
      <div v-if="tipShown" :id="tipId" class="hs-tip" role="tooltip">{{ tip }}</div>
      <span class="hs-dot" aria-hidden="true" />
      <span v-if="offline" class="hs-tx">{{ t('health.offline') }}</span>
      <span v-else-if="age != null" class="hs-tx">{{ t('health.age', { n: age }) }}</span>
    </div>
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
  display: flex;
  flex-direction: column;
  align-items: stretch;
  flex: none;
  --hs-ban-h: 30px;
}

.banw {
  height: 0;
  overflow: hidden;
  transition: height var(--motion) ease-out;
}
.banw.on {
  height: var(--hs-ban-h);
}

/* The full strip grows leftwards out of the dot: clipped to the dot's width at rest. */
.hs-ban {
  display: flex;
  align-items: center;
  gap: 8px;
  box-sizing: border-box;
  height: var(--hs-ban-h);
  padding: 0 0.5rem 0 0.75rem;
  font-size: 12px;
  white-space: nowrap;
  border-top: 1px solid color-mix(in srgb, var(--muted) 40%, transparent);
  background: color-mix(in srgb, var(--warn) 16%, var(--bg));
  clip-path: inset(0 0 0 calc(100% - 2.5rem) round 6px);
  opacity: 0.4;
  pointer-events: none;
  transition:
    clip-path var(--motion) ease-out,
    opacity var(--motion) ease-out;
}
.hs-ban.on {
  clip-path: inset(0 0 0 0);
  opacity: 1;
  pointer-events: auto;
}
.hs-ban.off {
  background: color-mix(in srgb, var(--danger) 16%, var(--bg));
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

.hs {
  align-self: flex-end;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  min-width: 28px;
  box-sizing: border-box;
  padding: 0 8px;
  justify-content: center;
  border-radius: 6px;
  font-size: 11.5px;
  color: var(--muted);
  white-space: nowrap;
}
.hs:hover {
  color: var(--fg);
  background: color-mix(in srgb, var(--muted) 14%, transparent);
}

.hs-dot {
  width: 8px;
  height: 8px;
  flex: none;
  border-radius: 50%;
  background: var(--ok);
  transition: background-color var(--motion) ease-out;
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
.hs {
  position: relative;
}
.hs:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
.hs-tip {
  position: absolute;
  right: 0;
  bottom: calc(100% + 4px);
  z-index: 10;
  white-space: pre;
  padding: 6px 8px;
  border-radius: 6px;
  font-size: 12px;
  color: var(--bg);
  background: var(--fg);
  pointer-events: none;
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
