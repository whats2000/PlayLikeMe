<script setup lang="ts">
// The panel's one confirm: going live with a stale draft (made from an older version than live)
// also undoes what the newer versions changed. A toast's undo could not show that work, so it asks
// first, beside the 上線 that was pressed (in the version list, the draft card's; else the review
// bar's): PrimeVue's ConfirmPopup, anchored to that 上線. 取消 has the keyboard; Tab stays inside
// (the popup's focus trap); Esc and 取消 answer no and hand the keyboard back to 上線. Whatever else
// closes it (a scroll or resize under it, a click outside) also answers no.
import Button from 'primevue/button'
import ConfirmPopup from 'primevue/confirmpopup'
import OverlayEventBus from 'primevue/overlayeventbus'
import { useConfirm } from 'primevue/useconfirm'
import { computed, onBeforeUnmount, watch, type VNode } from 'vue'
import { useI18n } from 'vue-i18n'
import { register } from '../domain/escStack'
import { useVersions, type StaleAsk } from '../stores/versions'

const props = defineProps<{
  /** the 上線 it answers for: it opens under it, and focus goes back to it on no */
  anchor: () => HTMLElement | null
  /** which 上線 asks here: the version list's or the review bar's */
  where: StaleAsk['where']
}>()

const { t } = useI18n()
const versions = useVersions()
const confirm = useConfirm()
const group = `stale-${props.where}`
/** the question, when it is asked here */
const ask = computed(() => (versions.ask && versions.ask.where === props.where ? versions.ask : null))

function no(): void {
  if (!ask.value) return
  const a = props.anchor()
  versions.answer(false)
  a?.focus({ preventScroll: true })
}
function yes(): void {
  versions.answer(true)
}

watch(
  ask,
  (a, was) => {
    if (a && a !== was) {
      confirm.require({
        group,
        target: props.anchor() ?? undefined,
        message: t('ver.staleAsk', { b: a.base, n: a.count }),
        defaultFocus: 'reject',
        accept: yes,
        reject: no,
        onHide: no,
      })
    } else if (!a && was) confirm.close()
  },
  { immediate: true, flush: 'post' },
)
/** the popup went away by itself (Esc in it, a scroll or resize under it): that is a no */
function gone(): void {
  no()
}
/** opened: 取消 has the keyboard (the popup's own autofocus waits for its transition) */
function opened(v: VNode): void {
  (v.el as HTMLElement | null)?.querySelector<HTMLElement>('[data-c="no"]')?.focus({ preventScroll: true })
}
/** A click on 取消 or 上線 is the list's own: told so before the popup closes, as its own clicks are
 * (once it has closed it no longer knows its 上線, and the list would take the click for one
 * outside it and close) */
function press(e: MouseEvent, answer: () => void): void {
  OverlayEventBus.emit('overlay-click', { originalEvent: e, target: props.anchor() })
  answer()
}
function onKey(e: KeyboardEvent, reject: () => void): void {
  if (e.key !== 'Escape') return
  // answered here: neither the popup's own Esc (which closes without an answer) nor the panel's
  e.preventDefault()
  e.stopPropagation()
  reject()
}

// when the keyboard is elsewhere, Esc still answers it before anything else floating
const offEsc = register('popover', () => !!ask.value, no)
onBeforeUnmount(() => {
  offEsc()
  if (ask.value) {
    confirm.close()
    versions.answer(false)
  }
})
</script>

<template>
  <ConfirmPopup :group="group" class="vsc-pop" :aria-label="ask ? t('ver.staleAsk', { b: ask.base, n: ask.count }) : undefined">
    <template #container="{ message, acceptCallback, rejectCallback }">
      <div
        class="vsc"
        @keydown="onKey($event, rejectCallback)"
        @vue:mounted="opened"
        @vue:unmounted="gone"
      >
        <div class="vsc-t">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m21.7 18-8-14a2 2 0 0 0-3.4 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3" /><path d="M12 9v4M12 17h.01" /></svg>
          <span>{{ message.message }}</span>
        </div>
        <div class="vsc-a">
          <Button class="vsc-no" variant="outlined" severity="secondary" size="small" data-c="no" autofocus @click="press($event, rejectCallback)">{{ t('ver.cancel') }}</Button>
          <Button class="vsc-yes" size="small" data-c="yes" @click="press($event, acceptCallback)">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6" /></svg>
            <span>{{ t('ver.staleGo') }}</span>
          </Button>
        </div>
      </div>
    </template>
  </ConfirmPopup>
</template>

<style>
/* the popup is only the frame: the question's own box draws it, with no arrow, as the demo */
.p-confirmpopup.vsc-pop {
  width: min(320px, calc(100vw - 12px));
  margin-top: 6px;
  border: 0;
  background: transparent;
  box-shadow: 0 6px 18px rgb(0 0 0 / 0.2);
  border-radius: 6px;
}
.p-confirmpopup.vsc-pop::before,
.p-confirmpopup.vsc-pop::after {
  display: none;
}
.p-confirmpopup-flipped.vsc-pop {
  margin-top: -6px;
}
</style>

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
</style>
