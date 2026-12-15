<script setup lang="ts">
// The panel's one confirm: going live with a stale draft (made from an older version than live)
// also undoes what the newer versions changed. A toast's undo could not show that work, so it asks
// first, beside the 上線 that was pressed: in the version list it opens in the draft's card, under
// the review bar it floats below the bar's 上線. 取消 has the keyboard; Tab stays inside; Esc and
// 取消 answer no and hand the keyboard back to 上線.
import Button from 'primevue/button'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { register } from '../domain/escStack'
import { useVersions } from '../stores/versions'

const props = defineProps<{
  /** the 上線 it answers for: focus goes back to it on no, and a floating box sits under it */
  anchor: () => HTMLElement | null
  floating?: boolean
}>()

const { t } = useI18n()
const versions = useVersions()
const box = ref<HTMLElement | null>(null)
/** the question, when it is asked here */
const ask = computed(() => (versions.ask && versions.ask.where === (props.floating ? 'bar' : 'list') ? versions.ask : null))
const pos = ref<{ left: string; top: string; width: string } | null>(null)

function place(): void {
  if (!props.floating) return
  const r = props.anchor()?.getBoundingClientRect()
  if (!r) return
  const w = Math.min(320, window.innerWidth - 12)
  const x = Math.max(6, Math.min(window.innerWidth - w - 6, r.right - w))
  pos.value = { left: `${x}px`, top: `${r.bottom + 6}px`, width: `${w}px` }
}

function no(): void {
  const a = props.anchor()
  versions.answer(false)
  a?.focus({ preventScroll: true })
}
function yes(): void {
  versions.answer(true)
}
function onKey(e: KeyboardEvent): void {
  if (e.key === 'Escape') {
    e.preventDefault()
    e.stopPropagation()
    no()
    return
  }
  if (e.key !== 'Tab' || !box.value) return
  const f = [...box.value.querySelectorAll<HTMLElement>('button')]
  const i = f.indexOf(document.activeElement as HTMLElement)
  e.preventDefault()
  f[(i + (e.shiftKey ? f.length - 1 : 1)) % f.length]?.focus()
}

// when the keyboard is elsewhere, Esc still answers it before anything else floating
const offEsc = register('popover', () => !!ask.value, no)
watch(
  ask,
  (a, was) => {
    if (!a || was) return
    place()
    void nextTick(() => box.value?.querySelector<HTMLElement>('[data-c="no"]')?.focus({ preventScroll: true }))
  },
  { immediate: true },
)
onMounted(() => window.addEventListener('resize', place))
onBeforeUnmount(() => {
  offEsc()
  window.removeEventListener('resize', place)
})
</script>

<template>
  <Teleport to="body" :disabled="!props.floating">
    <Transition name="vsc">
    <div
      v-if="ask"
      ref="box"
      class="vsc"
      :class="{ fl: props.floating }"
      :style="props.floating && pos ? pos : undefined"
      role="alertdialog"
      :aria-label="t('ver.staleAsk', { b: ask.base, n: ask.count })"
      @keydown="onKey"
    >
      <div class="vsc-t">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m21.7 18-8-14a2 2 0 0 0-3.4 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3" /><path d="M12 9v4M12 17h.01" /></svg>
        <span>{{ t('ver.staleAsk', { b: ask.base, n: ask.count }) }}</span>
      </div>
      <div class="vsc-a">
        <Button class="vsc-no" variant="outlined" severity="secondary" size="small" data-c="no" @click="no">{{ t('ver.cancel') }}</Button>
        <Button class="vsc-yes" size="small" data-c="yes" @click="yes">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6" /></svg>
          <span>{{ t('ver.staleGo') }}</span>
        </Button>
      </div>
    </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.vsc {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 8px 10px;
  border: 1px solid color-mix(in srgb, var(--warn) 55%, var(--border));
  border-radius: 6px;
  background: color-mix(in srgb, var(--warn) 8%, var(--card));
  font-size: 12px;
  color: var(--fg);
  transform-origin: top right;
}
.vsc.fl {
  position: fixed;
  z-index: 90;
  box-shadow: 0 6px 18px rgb(0 0 0 / 0.2);
}
.vsc-t {
  display: flex;
  gap: 6px;
  align-items: flex-start;
  line-height: 1.45;
}
.vsc svg {
  width: 14px;
  height: 14px;
  flex: none;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.vsc-t svg {
  margin-top: 2px;
  color: var(--warn);
}
.vsc-a {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
}
.vsc :deep(.p-button) {
  height: 26px;
  gap: 6px;
  padding: 0 10px;
  border-radius: 6px;
  font-size: 12px;
}
.vsc :deep(.p-button.vsc-yes) {
  border: 1px solid var(--accent);
  background: var(--accent);
  color: var(--bg);
  font-weight: 600;
}
.vsc-enter-active,
.vsc-leave-active {
  transition: opacity var(--motion) var(--ease), transform var(--motion) var(--ease);
}
.vsc-enter-from,
.vsc-leave-to {
  opacity: 0;
  transform: scale(0.96);
}
@media (prefers-reduced-motion: reduce) {
  .vsc-enter-active,
  .vsc-leave-active {
    transition: none;
  }
}
</style>
