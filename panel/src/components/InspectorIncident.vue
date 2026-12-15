<script setup lang="ts">
// An incident: why the run stopped, and the frames before and after it (a strip; the first one
// opens in the viewer), then every plain field of it. Debug with agent hands it to the agent: the
// composer opens with the incident attached and its reason in a first sentence; the author still
// sends it.
import { vTooltip } from '../directives/tooltip'
import { computed, onBeforeUnmount, ref, watch, watchEffect } from 'vue'
import { useI18n } from 'vue-i18n'
import { api, frameUrl } from '../api/client'
import type { Incident } from '../api/contract'
import { useConnection } from '../stores/connection'
import { useInspector } from '../stores/inspector'
import { useRun } from '../stores/run'
import AgentDebugButton from './AgentDebugButton.vue'
import FrameViewer from './FrameViewer.vue'
import InspectorScroll from './InspectorScroll.vue'

const props = defineProps<{ id: string }>()
const { t } = useI18n()
const run = useRun()
const ins = useInspector()
const conn = useConnection()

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
    picked.value = got.frames[0] ?? got.frames_after[0] ?? null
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
/** every plain field, as the daemon sent it (lists, objects and nulls are not plain) */
const info = computed(() =>
  Object.entries(x.value ?? {})
    .filter(([, v]) => v !== null && typeof v !== 'object')
    .map(([k, v]) => [k, String(v)]),
)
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
      <AgentDebugButton :incident="x.id" :reason="x.reason" />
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
.inc-acts {
  flex: none;
  display: flex;
}
</style>
