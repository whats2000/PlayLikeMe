<script setup lang="ts">
// An incident: why the run stopped, and the frames before and after it (a strip; the one picked
// is in the viewer). Debug with agent hands it to the agent: the composer opens with the incident
// attached and its reason in a first sentence; the author still sends it.
import { vTooltip } from '../directives/tooltip'
import { computed, onBeforeUnmount, ref, watch, watchEffect } from 'vue'
import { useI18n } from 'vue-i18n'
import { api, frameUrl } from '../api/client'
import type { Incident } from '../api/contract'
import { useAgent } from '../stores/agent'
import { useConnection } from '../stores/connection'
import { useInspector } from '../stores/inspector'
import { useRun } from '../stores/run'
import FrameViewer from './FrameViewer.vue'
import InspectorScroll from './InspectorScroll.vue'

const props = defineProps<{ id: string }>()
const { t } = useI18n()
const run = useRun()
const ins = useInspector()
const conn = useConnection()
const agent = useAgent()

const x = ref<Incident | null>(null)
const error = ref<string | null>(null)
const picked = ref<string | null>(null)
let ask = 0
async function load(): Promise<void> {
  const n = ++ask
  x.value = null
  error.value = null
  try {
    const got = await api.incident(props.id)
    if (n !== ask) return
    x.value = got
    picked.value = got.frames.at(-1) ?? got.frames_after[0] ?? null
  } catch (e) {
    if (n === ask) error.value = e instanceof Error ? e.message : String(e)
  }
}
watch(() => props.id, load, { immediate: true })
// back online: an incident that could not load is asked again
const off = conn.on('snapshot', () => {
  if (error.value) void load()
})
onBeforeUnmount(() => off?.())

const strip = computed(() => [
  ...(x.value?.frames ?? []).map((ref) => ({ ref, after: false })),
  ...(x.value?.frames_after ?? []).map((ref) => ({ ref, after: true })),
])
const info = computed(() => {
  const v = x.value
  if (!v) return []
  return [
    ['kind', v.kind],
    ['state', v.state ?? '—'],
    ['expected', v.expected ?? '—'],
    ['mode', v.mode ?? '—'],
    ['version', v.version === null ? '—' : String(v.version)],
  ]
})
watchEffect(() => {
  ins.head = { icon: 'alert', sub: props.id }
})
</script>

<template>
  <div class="iv">
    <div v-if="x?.reason" class="alert" role="status">
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.5l6 11H2z M8 6.5v3.2 M8 11.6v.1" /></svg>
      <span>{{ x.reason }}</span>
    </div>
    <div v-if="x" class="inc-acts">
      <button
        v-tooltip.bottom="t('ag.debugTip')"
        type="button"
        class="inc-debug"
        data-a="debug"
        :aria-description="t('ag.debugTip')"
        @click="agent.debug(x.id, x.reason)"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 8V4H8" /><rect width="16" height="12" x="4" y="8" rx="2" /><path d="M2 14h2M20 14h2M15 13v2M9 13v2" />
        </svg>
        <span>{{ t('ag.debug') }}</span>
      </button>
    </div>
    <p v-else-if="error" class="note">{{ conn.offline ? t('insp.offline') : t('insp.loadErr', { e: error }) }}</p>
    <p v-else-if="!x" class="note">{{ t('insp.loading') }}</p>
    <FrameViewer v-if="x" :frame-ref="picked" frame-state="kept" :viewport="run.doc?.scenario.viewport" :empty-tip="t('fv.noFrame')" />
    <InspectorScroll>
      <template v-if="strip.length">
        <div class="sec">{{ t('insp.before') }} / {{ t('insp.after') }} <span class="n">{{ strip.length }}</span></div>
        <div class="strip">
          <button
            v-for="f in strip"
            :key="f.ref"
            v-tooltip.top="{ value: f.after ? t('insp.after') : t('insp.before'), showDelay: 300 }"
            type="button"
            class="thumb"
            :class="{ on: f.ref === picked, after: f.after }"
            :aria-pressed="f.ref === picked"
            :aria-label="f.after ? t('insp.after') : t('insp.before')"
            @click="picked = f.ref"
          >
            <img :src="frameUrl(f.ref, 160)" alt="" loading="lazy" />
          </button>
        </div>
      </template>
      <template v-if="info.length">
        <div class="sec">{{ t('insp.incident') }}</div>
        <div class="kv">
          <template v-for="[k, v] in info" :key="k"><span>{{ k }}</span><span>{{ v }}</span></template>
        </div>
      </template>
    </InspectorScroll>
  </div>
</template>

<style scoped>
/* the inspector's outlined button (as 進入): icon and word, 26 px */
.inc-acts {
  flex: none;
  display: flex;
}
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
