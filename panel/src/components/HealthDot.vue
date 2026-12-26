<script setup lang="ts">
// The connection at rest: a dot and how long ago the last frame came, at the far right of the
// timeline row. The versions are in its tip (hover or keyboard focus). While the author has folded
// the yellow row away it is a button that opens the row again, and its tip holds the row's words.
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useHealth } from '../composables/useHealth'
import { useOneTip } from '../directives/tooltip'

const { t } = useI18n()
const { offline, age, tip, tone, folded, unfold } = useHealth()
const tipId = 'health-tip'
const tipShown = ref(false)
// one tip on screen at a time
useOneTip('health', () => tipShown.value, () => (tipShown.value = false))
const focusVisible = (el: EventTarget | null) => {
  try { return (el as Element).matches(':focus-visible') } catch { return true }
}
const onFocus = (e: FocusEvent) => { if (focusVisible(e.currentTarget)) tipShown.value = true }
/** Enter and Space press the folded dot as any button */
const onKey = (e: KeyboardEvent) => {
  if (!folded.value || e.target !== e.currentTarget) return
  e.preventDefault()
  unfold()
}
</script>

<template>
  <div
    class="hs"
    data-a="health-dot"
    :data-tone="tone"
    :role="folded ? 'button' : undefined"
    :aria-expanded="folded ? 'false' : undefined"
    tabindex="0"
    :aria-label="t('region.health')"
    :aria-describedby="tipShown ? tipId : undefined"
    @mouseenter="tipShown = true"
    @mouseleave="tipShown = false"
    @focus="onFocus"
    @blur="tipShown = false"
    @keydown.esc="tipShown = false"
    @click="folded && unfold()"
    @keydown.enter="onKey"
    @keydown.space="onKey"
  >
    <Transition name="plm-tip">
      <div v-if="tipShown" :id="tipId" class="hs-tip plm-tip above" role="tooltip">{{ tip }}</div>
    </Transition>
    <span class="hs-dot" aria-hidden="true" />
    <span v-if="offline" class="hs-tx">{{ t('health.offline') }}</span>
    <span v-else-if="age != null" class="hs-tx">{{ t('health.age', { a: age }) }}</span>
  </div>
</template>

<style scoped>
.hs {
  position: relative;
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 28px;
  min-width: 28px;
  box-sizing: border-box;
  padding: 0 6px;
  border-radius: 6px;
  font-size: 11.5px;
  color: var(--muted);
  white-space: nowrap;
}
.hs:hover {
  color: var(--fg);
  background: color-mix(in srgb, var(--muted) 14%, transparent);
}
.hs[role='button'] {
  cursor: pointer;
}
.hs:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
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
/* the look is the shared tip's (tip.css) */
.hs-tip {
  position: absolute;
  right: 0;
  bottom: calc(100% + 6px);
  z-index: 10;
  width: max-content;
}
</style>
