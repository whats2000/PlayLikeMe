<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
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

// The tooltip sits beside the clipped sentence, not in it; it is shifted left when it would pass
// the viewport's right edge, and wraps.
const wrap = ref<HTMLElement | null>(null)
const tipEl = ref<HTMLElement | null>(null)
const shift = ref(0)
async function place(): Promise<void> {
  await nextTick()
  if (!wrap.value || !tipEl.value) return
  const left = wrap.value.getBoundingClientRect().left
  const w = tipEl.value.offsetWidth
  const room = window.innerWidth - 8
  shift.value = left + w > room ? Math.max(8 - left, room - w - left) : 0
}
function onEsc(e: KeyboardEvent): void {
  if (!tipShown.value) return
  tipShown.value = false
  e.stopPropagation()
}

const secs = (ms: number) => `${(ms / 1000).toFixed(1)}s`
const limitText = (ms: number) => (ms % 1000 === 0 ? `${ms / 1000}s` : `${(ms / 1000).toFixed(1)}s`)

const KNOWN: Record<string, string> = {
  'end of frames': 'status.reasonEnd',
  'stopped by the user': 'status.reasonUser',
  'stopped by the author': 'status.reasonUser',
  // the daemon's word for a run another daemon (or none) is running (uidata.NOT_HERE)
  'not running in this daemon': 'status.reasonNotHere',
}
function reasonText(s: Status): string {
  if (s.kind === 'failed' && s.wait) return t('status.timeout')
  if (s.kind === 'running') return s.reason ? t('status.in', { s: s.reason }) : t('status.unknownScreen')
  if (s.kind === 'idle') return t('status.noRun')
  if (s.kind === 'starting') return s.reason ? t('status.connecting', { t: s.reason }) : ''
  if (s.kind === 'waiting') return ''
  const known = KNOWN[s.reason]
  if (known) return t(known)
  if (s.reason) return s.reason
  return s.kind === 'paused' || s.kind === 'failed' ? t('status.noReason') : ''
}

const words = computed(() => {
  const s = props.status
  // 開始中: a start of this panel, connecting to the tab it names
  const tx = s.kind === 'waiting' && s.wait ? `${t('status.waiting')} ${s.wait.state}` : s.kind === 'starting' && s.reason ? t('status.begin') : t(`status.${s.kind}`)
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
watch(() => [tipShown.value, words.value.tip], () => { if (tipShown.value) void place() })

const layerKey = computed(() => `${props.status.kind}:${props.status.wait?.state ?? ''}`)
</script>

<template>
  <div ref="wrap" class="stw" :data-k="status.kind">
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
      @keydown.esc="onEsc"
    >
      <Transition name="stv">
        <span :key="layerKey" class="stv">
          <span class="st-ic" aria-hidden="true"><i class="st-i" /></span>
          <span class="st-tx">{{ words.tx }}</span>
          <span v-if="words.why" class="st-why">{{ '· ' + words.why }}</span>
          <span class="st-sh" :class="{ 'st-sec': words.sec }">{{ words.short }}</span>
        </span>
      </Transition>
    </div>
    <Transition name="plm-tip">
      <div v-if="tipShown" :id="tipId" ref="tipEl" class="st-tip plm-tip" role="tooltip" :style="{ left: shift + 'px' }">{{ words.tip }}</div>
    </Transition>
  </div>
</template>

<style scoped>
.stw {
  position: relative;
  display: flex;
  flex: 0 1 auto;
  min-width: 40px;
}
.st {
  position: relative;
  flex: 1 1 auto;
  display: flex;
  align-items: center;
  flex: 0 1 auto;
  min-width: 40px;
  height: 28px;
  border-radius: 6px;
  color: var(--c, var(--muted));
  overflow: hidden;
  transition:
    color var(--motion) var(--ease),
    background-color var(--motion) var(--ease);
}
.st:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
.stw[data-k='running'] { --c: var(--ok) }
.stw[data-k='waiting'] { --c: var(--warn) }
.stw[data-k='failed'],
.stw[data-k='paused'] { --c: var(--danger) }
.stw[data-k='failed'] .st {
  background: color-mix(in srgb, var(--danger) 12%, transparent);
}
.stw[data-k='held'] { --c: var(--past) }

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
.stw[data-k='running'] .st-i,
.stw[data-k='starting'] .st-i { border-radius: 50% }
.stw[data-k='waiting'] .st-i {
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
    transform var(--motion) var(--ease),
    opacity var(--motion) var(--ease);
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

/* the look is the shared tip's (tip.css) */
.st-tip {
  position: absolute;
  left: 0;
  top: calc(100% + 6px);
  z-index: 20;
  width: max-content;
}
</style>
