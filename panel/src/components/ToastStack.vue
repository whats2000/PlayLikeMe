<script setup lang="ts">
// The panel's toasts, drawn by PrimeVue's Toast: one stack just above the timeline, oldest on top,
// so a toast is seen whatever the canvas shows (also with the inspector maximised). The space
// between toasts lets clicks through. Each has its sentence, at most one action and ×; an action
// that takes time turns into a spinner that says what it is doing until it ends.
// What is on the stack, and for how long, is the toasts store's (a toast at work outlives its
// time, one that must be acted on stays): this mirrors it into PrimeVue's messages, which carry
// no life of their own. PrimeVue's stack lives in <body>; it is placed over the spot this
// component holds in the layout, and placed again whenever that spot moves.
import { useElementBounding, useResizeObserver } from '@vueuse/core'
import Button from 'primevue/button'
import Toast from 'primevue/toast'
import type { ToastMessageOptions } from 'primevue/toast'
import { useToast } from 'primevue/usetoast'
import { computed, onBeforeUnmount, onMounted, ref, watch, type CSSProperties } from 'vue'
import { useI18n } from 'vue-i18n'
import { useToasts, type Toast as Item } from '../stores/toasts'

const { t } = useI18n()
const toasts = useToasts()
const toast = useToast()

/** PrimeVue's toasts answer only to this stack */
const GROUP = 'panel'

// ---- the stack's place: over the spot, 8 px in from each side, its foot 8 px above it
const spot = ref<HTMLElement | null>(null)
const { top, left, width, update } = useElementBounding(spot)
/** what lies under the spot (the timeline, the health strip): when it grows, the spot moves up */
const below = computed<HTMLElement[]>(() => {
  const out: HTMLElement[] = []
  for (let e = spot.value?.parentElement?.nextElementSibling; e; e = e.nextElementSibling) if (e instanceof HTMLElement) out.push(e)
  return out
})
useResizeObserver(below, () => update())
const place = computed<CSSProperties>(() => ({
  position: 'fixed',
  top: 'auto',
  right: 'auto',
  left: `${left.value + 8}px`,
  width: `${Math.max(0, width.value - 16)}px`,
  bottom: `${Math.max(0, globalThis.innerHeight - top.value) + 8}px`,
  zIndex: 80,
  pointerEvents: 'none',
}))

// ---- the store's toasts, mirrored into PrimeVue's
const shown = new Map<number, ToastMessageOptions>()
function mirror(items: readonly Item[]): void {
  const now = new Set(items.map((x) => x.n))
  for (const [n, m] of shown)
    if (!now.has(n)) {
      shown.delete(n)
      toast.remove(m)
    }
  for (const x of items)
    if (!shown.has(x.n)) {
      const m: ToastMessageOptions & { n: number } = { group: GROUP, closable: false, n: x.n }
      shown.set(x.n, m)
      toast.add(m)
    }
}
/** the store's toast a PrimeVue message stands for (none once it has gone) */
const itemOf = (n: unknown): Item[] => toasts.items.filter((x) => x.n === n)

// PrimeVue's stack listens once it is mounted, which is after this component's setup
let ready = false
onMounted(() => {
  ready = true
  update()
  mirror(toasts.items)
})
watch(
  () => toasts.items,
  (items) => {
    if (!ready) return
    if (items.length && !shown.size) update()
    mirror(items)
  },
  { flush: 'post' },
)
onBeforeUnmount(() => {
  ready = false
  toast.removeGroup(GROUP)
  shown.clear()
})

const pt = computed(() => ({
  root: { style: place.value },
  // polite: a toast says what happened, it never interrupts
  message: {
    role: 'status',
    'aria-live': 'polite',
    // a toast is about what is open: a click on it is no click outside (the popovers listen on the
    // document), so 復原 leaves the list it came from open
    onClick: (e: MouseEvent) => e.stopPropagation(),
  },
  transition: { name: 'toast' },
}))
</script>

<template>
  <div ref="spot" class="toast-spot" aria-hidden="true" />
  <Toast :group="GROUP" class="pl-toasts" :auto-z-index="false" :pt="pt">
    <template #container="{ message }">
      <div v-for="x in itemOf(message.n)" :key="x.n" class="toast-row" :aria-busy="x.working || undefined">
        <span class="toast-tx">{{ x.text }}</span>
        <Button
          v-if="x.undo"
          class="toast-act"
          variant="outlined"
          severity="secondary"
          size="small"
          data-a="act"
          :disabled="x.working"
          :aria-busy="x.working || undefined"
          @click="toasts.act(x.n)"
        >
          <template v-if="x.working"><i class="toast-spin" aria-hidden="true" />{{ x.busy || t('ctl.busy') }}</template>
          <template v-else>{{ x.label || t('canvas.undo') }}</template>
        </Button>
        <Button
          class="toast-x"
          variant="outlined"
          severity="secondary"
          size="small"
          data-a="close"
          :aria-label="t('canvas.toastClose')"
          @click="toasts.clear(x.n)"
        >
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
        </Button>
      </div>
    </template>
  </Toast>
</template>

<style>
/* PrimeVue's stack, in <body>: one column, centred, the gaps between toasts let clicks through */
.p-toast.pl-toasts {
  display: flex;
  flex-direction: column;
  align-items: center;
  white-space: normal;
}
.p-toast.pl-toasts > div {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  max-width: 100%;
}
/* each toast is the demo's card, not PrimeVue's tinted message */
.p-toast.pl-toasts .p-toast-message {
  pointer-events: auto;
  display: block;
  max-width: 100%;
  margin: 0;
  border: 1px solid var(--border-strong);
  border-radius: 8px;
  background: var(--card);
  backdrop-filter: none;
  box-shadow: 0 4px 14px rgb(0 0 0 / 0.18);
  color: var(--fg);
  font-size: 12.5px;
}
.p-toast.pl-toasts .toast-enter-active,
.p-toast.pl-toasts .toast-leave-active {
  transition:
    opacity var(--motion) var(--ease),
    transform var(--motion) var(--ease);
}
.p-toast.pl-toasts .toast-enter-from,
.p-toast.pl-toasts .toast-leave-to {
  opacity: 0;
  transform: translateY(12px);
}
@media (prefers-reduced-motion: reduce) {
  .p-toast.pl-toasts .toast-enter-active,
  .p-toast.pl-toasts .toast-leave-active {
    transition: none;
  }
}
</style>

<style scoped>
.toast-spot {
  height: 0;
}
.toast-row {
  display: flex;
  align-items: center;
  gap: 10px;
  max-width: 100%;
  box-sizing: border-box;
  padding: 6px 6px 6px 12px;
}
.toast-tx {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.toast-row :deep(.p-button.toast-act) {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 26px;
  padding: 0 10px;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  background: var(--card);
  color: var(--fg);
  font-size: 12px;
  font-weight: 400;
  white-space: nowrap;
}
.toast-row :deep(.p-button.toast-act:not(:disabled):hover),
.toast-row :deep(.p-button.toast-x:not(:disabled):hover) {
  background: color-mix(in srgb, var(--fg) 7%, var(--card));
  border-color: var(--border-strong);
  color: var(--fg);
}
.toast-row :deep(.p-button.toast-x) {
  flex: none;
  width: 28px;
  height: 26px;
  padding: 0;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  background: var(--card);
  color: var(--fg);
}
.toast-x svg {
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
  stroke-linecap: round;
}
.toast-spin {
  width: 10px;
  height: 10px;
  border: 2px solid color-mix(in srgb, var(--fg) 25%, transparent);
  border-top-color: var(--fg);
  border-radius: 50%;
  animation: toast-spin 0.8s linear infinite;
}
@keyframes toast-spin {
  to {
    transform: rotate(360deg);
  }
}
@media (prefers-reduced-motion: reduce) {
  .toast-spin {
    animation: none;
  }
}
</style>
