<script setup lang="ts">
// The title bar's version chip: the live version, and in purple how many drafts wait for the
// author. It opens the versions list (Enter too, when focused); Esc, a click outside or the chip
// again close it and hand the keyboard back to the chip. Offline its border is dashed: the version
// it names is the last one known.
import Popover from 'primevue/popover'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { vTooltip } from '../directives/tooltip'
import { register } from '../domain/escStack'
import { useConnection } from '../stores/connection'
import { useReview } from '../stores/review'
import { useVersions } from '../stores/versions'
import { useAgent } from '../stores/agent'
import VersionsPopover from './VersionsPopover.vue'

const { t } = useI18n()
const versions = useVersions()
const review = useReview()
const conn = useConnection()
const agent = useAgent()

const chip = ref<HTMLButtonElement | null>(null)
const pop = ref<InstanceType<typeof Popover> | null>(null)
const open = ref(false)

const v = computed(() => versions.live ?? '—')
const n = computed(() => versions.pending)
// a version waiting for the next step to go live, and a pinned one: said after the drafts
const more = computed(() =>
  (versions.goingLive != null ? ` · ${t('ver.chipGoing', { v: versions.goingLive })}` : '') + (versions.pinned != null ? ` · ${t('ver.chipPinned', { v: versions.pinned })}` : ''))
const tip = computed(() =>
  conn.offline ? t('ver.chipTipOff', { v: v.value }) : (n.value ? t('ver.chipTipDrafts', { v: v.value, n: n.value }, n.value) : t('ver.chipTip', { v: v.value })) + more.value,
)
const label = computed(() => (n.value ? t('ver.chipAriaDrafts', { v: v.value, n: n.value }, n.value) : t('ver.chipAria', { v: v.value })) + more.value)

function toggle(e: Event): void {
  pop.value?.toggle(e, chip.value ?? undefined)
}
function onShow(): void {
  open.value = true
  // one floating box at a time: the agent composer folds away
  agent.open = false
  void versions.refresh()
  // the keyboard goes into the list: its first key
  void nextTick(() => document.querySelector<HTMLElement>('.vp button:not(:disabled)')?.focus({ preventScroll: true }))
}
function onHide(): void {
  open.value = false
}
function close(focus: boolean): void {
  pop.value?.hide()
  open.value = false
  if (focus) chip.value?.focus({ preventScroll: true })
}

// opening the agent composer closes the list
watch(
  () => agent.open,
  (on) => {
    if (on && open.value) close(false)
  },
)

const offEsc = register('popover', () => open.value, () => close(true))
watch(open, (on) => (versions.listOpen = on), { flush: 'sync' })
onBeforeUnmount(() => {
  offEsc()
  versions.listOpen = false
})
</script>

<template>
  <button
    ref="chip"
    v-tooltip.bottom="tip"
    type="button"
    class="vc"
    :class="{ off: conn.offline, rv: review.active, wait: versions.goingLive != null }"
    data-version-chip
    aria-haspopup="dialog"
    :aria-expanded="open"
    :aria-label="label"
    @click="toggle"
  >
    <span class="vc-v">v{{ v }}</span>
    <span v-if="n" class="vc-n">{{ n }}</span>
  </button>
  <Popover ref="pop" :close-on-escape="false" @show="onShow" @hide="onHide">
    <VersionsPopover @done="close(false)" />
  </Popover>
</template>

<style scoped>
.vc {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 26px;
  flex: none;
  padding: 0 10px;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  background: var(--card);
  color: var(--fg);
  font: inherit;
  font-size: 12px;
  white-space: nowrap;
  cursor: pointer;
}
.vc:hover {
  background: color-mix(in srgb, var(--fg) 7%, var(--card));
}
.vc[aria-expanded='true'],
.vc:active {
  background: color-mix(in srgb, var(--fg) 12%, var(--card));
}
.vc:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
.vc-n {
  background: var(--review);
  color: #fff;
  border-radius: 8px;
  padding: 0 5px;
  font-size: 10.5px;
  line-height: 15px;
  font-variant-numeric: tabular-nums;
}
:root.dark .vc-n {
  color: #10131a;
}
.vc.wait {
  border-style: dashed;
}
.vc.off {
  border-style: dashed;
  color: var(--muted);
}
.vc.off .vc-n {
  background: var(--muted);
}
</style>
