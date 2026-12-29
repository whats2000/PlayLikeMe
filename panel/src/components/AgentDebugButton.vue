<script setup lang="ts">
// Debug with agent: the composer opens with the incident (if any) attached, the stopped step's
// frame marked and a few words saying what it is; the author still sends it. In an incident's
// view and in a stopped step's alert. `reason` is the daemon's English sentence (the agent gets
// it as it is); `words` is what the alert says in the panel's language. `act` and `tip`: the same
// button on another failure (packages that would not install), with what it hands over there.
import { vTooltip } from '../directives/tooltip'
import { useI18n } from 'vue-i18n'
import { useAgent } from '../stores/agent'

const props = defineProps<{ incident?: string | null; reason?: string; words?: string; act?: () => void; tip?: string }>()
const { t } = useI18n()
const agent = useAgent()
const debug = () => (props.act ? props.act() : agent.debug(props.incident ?? null, props.reason ?? '', props.words))
</script>

<template>
  <button
    v-tooltip.bottom="tip ?? t('ag.debugTip')"
    type="button"
    class="inc-debug"
    data-a="debug"
    :aria-description="tip ?? t('ag.debugTip')"
    @click="debug"
  >
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 8V4H8" /><rect width="16" height="12" x="4" y="8" rx="2" /><path d="M2 14h2M20 14h2M15 13v2M9 13v2" />
    </svg>
    <span>{{ t('ag.debug') }}</span>
  </button>
</template>

<style scoped>
/* the inspector's outlined button (as 進入): icon and word, 26 px */
.inc-debug {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 26px;
  padding: 0 10px;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  background: var(--card);
  color: var(--fg);
  font: inherit;
  font-size: 12px;
  white-space: nowrap;
  cursor: pointer;
  box-sizing: border-box;
}
.inc-debug:hover {
  background: color-mix(in srgb, var(--fg) 7%, var(--card));
}
.inc-debug:active {
  background: color-mix(in srgb, var(--fg) 12%, var(--card));
}
.inc-debug:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
.inc-debug svg {
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
</style>
