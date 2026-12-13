<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { Status } from '../domain/status'

// Bold status, grey reason. At 600 px and below the grey reason gives way to an icon plus a short
// form; the whole sentence is always in the tooltip, which opens on hover and on keyboard focus.
const props = defineProps<{ status: Status }>()
const { t } = useI18n()

const tipId = 'status-tip'
const tipShown = ref(false)
const focusVisible = (el: EventTarget | null) => {
  try { return (el as Element).matches(':focus-visible') } catch { return true }
}
const onFocus = (e: FocusEvent) => { if (focusVisible(e.currentTarget)) tipShown.value = true }

const secs = (ms: number) => `${(ms / 1000).toFixed(1)}s`
const limitText = (ms: number) => (ms % 1000 === 0 ? `${ms / 1000}s` : `${(ms / 1000).toFixed(1)}s`)

const KNOWN: Record<string, string> = {
  'end of frames': 'status.reasonEnd',
  'stopped by the user': 'status.reasonUser',
  'stopped by the author': 'status.reasonUser',
}
function reasonText(s: Status): string {
  if (s.kind === 'failed' && s.wait) return t('status.timeout')
  if (s.kind === 'running') return s.reason ? t('status.in', { s: s.reason }) : t('status.unknownScreen')
  if (s.kind === 'idle') return t('status.noRun')
  if (s.kind === 'waiting' || s.kind === 'starting') return ''
  const known = KNOWN[s.reason]
  if (known) return t(known)
  if (s.reason) return s.reason
  return s.kind === 'paused' || s.kind === 'failed' ? t('status.noReason') : ''
}

const words = computed(() => {
  const s = props.status
  const tx = s.kind === 'waiting' && s.wait ? `${t('status.waiting')} ${s.wait.state}` : t(`status.${s.kind}`)
  const w = s.kind === 'waiting' ? s.wait : undefined
  const why = w ? t('status.waitFull', { e: secs(w.elapsedMs), l: limitText(w.limitMs) }) : reasonText(s)
  const reason = reasonText(s)
  const shortSecs = w ? t('status.waitShort', { e: Math.floor(w.elapsedMs / 1000), l: Math.round(w.limitMs / 1000) }) : ''
  const short = w ? shortSecs : reason.length <= 6 ? reason : ''
  const tip = w && s.kind === 'waiting'
    ? t('status.waitTip', { s: w.state, e: secs(w.elapsedMs), l: limitText(w.limitMs) })
    : `${tx}${reason ? ` · ${reason}` : ''}${s.kind === 'failed' && w ? ` (${t('status.waitFull', { e: secs(w.elapsedMs), l: limitText(w.limitMs) })})` : ''}`
  const raw = s.kind === 'paused' || s.kind === 'failed' || s.kind === 'stopped' ? s.reason : ''
  return { tx, why, short, tip: raw && raw !== reason && !tip.includes(raw) ? `${tip}\n${raw}` : tip, sec: !!w }
})
// The slide is keyed on the kind (and the wait target): ticking seconds update in place.
const layerKey = computed(() => `${props.status.kind}:${props.status.wait?.state ?? ''}`)
</script>

<template>
  <div
    class="st"
    :data-k="status.kind"
    tabindex="0"
    role="group"
    :aria-label="`${words.tx}${words.why ? ` ${words.why}` : ''}`"
    :aria-describedby="tipShown ? tipId : undefined"
    @mouseenter="tipShown = true"
    @mouseleave="tipShown = false"
    @focus="onFocus"
    @blur="tipShown = false"
    @keydown.esc.stop="tipShown && (tipShown = false)"
  >
    <Transition name="stv">
      <span :key="layerKey" class="stv">
        <span class="st-ic" aria-hidden="true"><i class="st-i" /></span>
        <span class="st-tx">{{ words.tx }}</span>
        <span v-if="words.why" class="st-why">{{ '· ' + words.why }}</span>
        <span class="st-sh" :class="{ 'st-sec': words.sec }">{{ words.short }}</span>
      </span>
    </Transition>
    <div v-if="tipShown" :id="tipId" class="st-tip" role="tooltip">{{ words.tip }}</div>
  </div>
</template>

<style scoped>
.st {
  position: relative;
  display: flex;
  align-items: center;
  flex: 0 1 auto;
  min-width: 40px;
  height: 28px;
  border-radius: 6px;
  color: var(--c, var(--muted));
  overflow: hidden;
  transition:
    color var(--motion) ease-out,
    background-color var(--motion) ease-out;
}
/* the tooltip hangs below the bar, outside the clipped sentence */
.st:has(.st-tip) {
  overflow: visible;
}
.st:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
.st[data-k='running'] { --c: var(--ok) }
.st[data-k='waiting'] { --c: var(--warn) }
.st[data-k='failed'],
.st[data-k='paused'] { --c: var(--danger) }
.st[data-k='failed'] {
  background: color-mix(in srgb, var(--danger) 12%, transparent);
}
.st[data-k='held'] { --c: var(--past) }

.stv {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 8px;
  min-width: 0;
  white-space: nowrap;
}
.st-ic {
  display: flex;
  flex: none;
}
.st-i {
  width: 8px;
  height: 8px;
  border-radius: 2px;
  background: currentColor;
}
.st[data-k='running'] .st-i,
.st[data-k='starting'] .st-i { border-radius: 50% }
.st[data-k='waiting'] .st-i {
  border-radius: 50%;
  background: none;
  border: 2px solid currentColor;
  box-sizing: border-box;
}
.st-tx {
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
}
.st-why {
  color: var(--muted);
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
}
.st-sh {
  display: none;
  color: var(--muted);
  font-size: 11.5px;
}
.st-sh:empty {
  display: none !important;
}

/* the old words slide up and out while the new ones slide up in */
.stv-enter-active,
.stv-leave-active {
  transition:
    transform var(--motion) ease-out,
    opacity var(--motion) ease-out;
}
.stv-enter-from {
  transform: translateY(8px);
  opacity: 0;
}
.stv-leave-active {
  position: absolute;
  left: 0;
  top: 0;
}
.stv-leave-to {
  transform: translateY(-8px);
  opacity: 0;
}
@media (prefers-reduced-motion: reduce) {
  .stv-enter-from,
  .stv-leave-to {
    transform: none;
    opacity: 1;
  }
}

/* 600 px and narrower: icon and two or three words; the reason is in the tooltip */
@media (max-width: 600px) {
  .st-why {
    display: none;
  }
  .st-sh {
    display: inline;
  }
}
/* 400 px and narrower: the seconds go too */
@media (max-width: 400px) {
  .st-sh.st-sec {
    display: none !important;
  }
}

.st-tip {
  position: absolute;
  left: 0;
  top: calc(100% + 6px);
  z-index: 20;
  white-space: pre;
  max-width: calc(100vw - 16px);
  padding: 6px 8px;
  border-radius: 6px;
  font-size: 12px;
  color: var(--bg);
  background: var(--fg);
  pointer-events: none;
}
</style>
