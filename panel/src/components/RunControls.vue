<script setup lang="ts">
import Button from 'primevue/button'
import { vTooltip } from '../directives/tooltip'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { api, ApiError } from '../api/client'
import { useConnection } from '../stores/connection'
import { HOSTED, useRun } from '../stores/run'
import { useToasts } from '../stores/toasts'
import { useTrust } from '../stores/trust'
import LoadingSpin from './LoadingSpin.vue'

// ■ on the left, ⏸ / ▶ on the right while a run is hosted; a lone ▶ when there is none. The
// right-hand button is one element throughout, so a pause that becomes a resume (or a stop that
// leaves only ▶) keeps the keyboard focus where it was. They act on the hosted run, also while
// another run is viewed: ▶ shows only when the scenario has no run, so two never run at once.
const emit = defineEmits<{ 'open-run-start': [e: Event] }>()
const { t } = useI18n()
const conn = useConnection()
const run = useRun()
const toasts = useToasts()
const trust = useTrust()

type Act = 'hold' | 'resume' | 'stop'
const info = computed(() => run.doc?.run ?? null)
/** the run the buttons act on: the viewed one while it is hosted, else the one the daemon hosts */
const subject = computed<{ id: string; status: string } | null>(() => {
  const r = info.value
  if (r?.kind && HOSTED.includes(r.status ?? '')) return { id: r.id, status: r.status! }
  const h = run.hostedRun
  if (!h) return null
  return { id: h, status: conn.status.find((e) => e.run === h)?.run_status ?? 'running' }
})
const hosted = computed(() => !!subject.value)
const held = computed(() => hosted.value && subject.value?.status !== 'running')
const offline = computed(() => conn.state === 'offline')
const main = computed<Act | 'start'>(() => (!hosted.value ? 'start' : held.value ? 'resume' : 'hold'))

// One command at a time: until the run's status shows the result both buttons lock.
// The run store holds it: the status sentence says 暫停中… / 繼續中… / 停止中… meanwhile.
const pending = computed<Act | null>({ get: () => run.ctlPending, set: (v) => { run.ctlPending = v } })
let lockTimer: ReturnType<typeof setTimeout> | undefined
function unlock(): void {
  clearTimeout(lockTimer)
  pending.value = null
}
watch(() => [subject.value?.id, subject.value?.status], unlock)
// An ok answer that no run item follows (or a reconnect that missed it) must not lock for good:
// a fresh snapshot, or LOCK_MS, lifts it.
const LOCK_MS = 5000
let offSnap: (() => void) | undefined
onMounted(() => { offSnap = conn.on('snapshot', unlock) })
onBeforeUnmount(() => { offSnap?.(); clearTimeout(lockTimer) })

async function act(a: Act): Promise<void> {
  const id = subject.value?.id
  if (!id || pending.value) return
  pending.value = a
  lockTimer = setTimeout(unlock, LOCK_MS)
  try {
    await api[a](id)
  } catch (e) {
    unlock()
    // refused: the daemon's sentence; no answer (a drop): it may have been done, the status tells
    toasts.show(e instanceof ApiError ? t(`ctl.refused.${a}`, { e: e.message }) : t('ctl.unsure'))
  }
}
/** no scenario at all: nothing to run (one with no states yet can observe: the start box says so) */
const nothing = computed(() => main.value === 'start' && run.none)
/** it came from somewhere else and was not trusted: ▶ waits for the bar's answer */
const untrusted = computed(() => main.value === 'start' && !!trust.asked)
function onMain(e: Event): void {
  if (nothing.value || untrusted.value) return
  if (main.value === 'start') emit('open-run-start', e)
  else void act(main.value)
}

const tip = (a: Act | 'start') => (offline.value ? t('ctl.offline') : a === 'start' && nothing.value ? t('ctl.nothing') : a === 'start' && untrusted.value ? t('trust.first') : pending.value === a ? t('ctl.busy') : t(`ctl.${a}`))

// The stop button leaves when the run ends; if it had the focus, the lone ▶ takes it.
const stopBtn = ref<{ $el: HTMLElement } | null>(null)
const mainBtn = ref<{ $el: HTMLElement } | null>(null)
watch(hosted, async (now) => {
  if (now || document.activeElement !== stopBtn.value?.$el) return
  await nextTick()
  mainBtn.value?.$el.focus({ preventScroll: true })
}, { flush: 'pre' })
</script>

<template>
  <div class="rc" role="group" :aria-label="t('ctl.group')" :data-offline="offline || undefined">
    <span v-if="hosted" v-tooltip.bottom="offline ? t('ctl.offline') : undefined" :tabindex="offline ? 0 : undefined" class="rc-w">
      <Button
        ref="stopBtn"
        v-tooltip.bottom="offline ? undefined : tip('stop')"
        class="rc-b"
        variant="text"
        severity="secondary"
        size="small"
        data-a="stop"
        :disabled="offline"
        :aria-disabled="pending ? 'true' : undefined"
        :aria-busy="pending === 'stop' ? 'true' : undefined"
        :aria-label="tip('stop')"
        @click="act('stop')"
      >
        <LoadingSpin v-if="pending === 'stop'" :delay="0" />
        <svg v-else viewBox="0 0 16 16" aria-hidden="true"><rect x="4" y="4" width="8" height="8" rx="1" /></svg>
      </Button>
    </span>
    <span v-tooltip.bottom="offline ? t('ctl.offline') : undefined" :tabindex="offline ? 0 : undefined" class="rc-w">
      <Button
        ref="mainBtn"
        v-tooltip.bottom="offline ? undefined : tip(main)"
        class="rc-b"
        :class="{ 'rc-start': main === 'start' }"
        variant="text"
        severity="secondary"
        size="small"
        :data-a="main"
        :disabled="offline"
        :aria-disabled="pending || nothing || untrusted ? 'true' : undefined"
        :aria-busy="pending === main ? 'true' : undefined"
        :aria-haspopup="main === 'start' ? 'dialog' : undefined"
        :aria-label="tip(main)"
        @click="onMain"
      >
        <LoadingSpin v-if="pending === main" :delay="0" />
        <svg v-else-if="main === 'hold'" viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3.5v9M11 3.5v9" /></svg>
        <svg v-else viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3.2v9.6l8-4.8z" /></svg>
      </Button>
    </span>
  </div>
</template>

<style scoped>
.rc {
  display: flex;
  gap: 2px;
  flex: none;
}
.rc-w {
  display: inline-flex;
}
.rc-b {
  width: 28px;
  height: 28px;
  padding: 0;
  color: var(--fg);
}
.rc-b svg {
  width: 16px;
  height: 16px;
  fill: currentColor;
  stroke: currentColor;
  stroke-width: 1.6;
  stroke-linecap: round;
}
.rc-b[data-a='hold'] svg {
  fill: none;
}
.rc-b[aria-disabled='true'] {
  opacity: 0.45;
  cursor: default;
}
.rc-b[aria-busy='true'] {
  opacity: 1;
}
.rc-b:disabled {
  opacity: 0.4;
}
</style>
