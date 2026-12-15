<script setup lang="ts">
// A state: its latest step at or before the current one. That step's frame with the deciding
// rule's boxes, where it goes next and how long it waits, every rule in priority order (global
// events first) with its verdict, and how the state is recognised.
import { vTooltip } from '../directives/tooltip'
import { computed, watchEffect } from 'vue'
import { useI18n } from 'vue-i18n'
import { boxesOf, dwellUpTo, featured, frameOf, lastIn } from '../domain/inspect'
import { formatDuration } from '../domain/timelineBands'
import { useRecordedFrames, useStepRules } from '../composables/useInspect'
import { useInspector } from '../stores/inspector'
import { useRun } from '../stores/run'
import FrameViewer from './FrameViewer.vue'
import InspectorRules from './InspectorRules.vue'
import InspectorScroll from './InspectorScroll.vue'
import LockedPen from './LockedPen.vue'

const props = defineProps<{ sid: string }>()
const { t } = useI18n()
const run = useRun()
const ins = useInspector()
const recorded = useRecordedFrames()

const steps = computed(() => run.doc?.run?.steps ?? [])
const st = computed(() => run.doc?.scenario.states.find((x) => x.id === props.sid) ?? null)
const k = computed(() => lastIn(steps.value, props.sid, run.index))
const { rules, pending } = useStepRules(k)

const events = computed(() => [...(run.doc?.scenario.global_events ?? []), ...(st.value?.events ?? [])].map((e) => ({ id: e.id, def: e })))
const shown = computed(() => frameOf(steps.value, run.doc?.run?.frame_ranges ?? [], k.value, recorded.value, props.sid))
const open = computed(() => featured(rules.value, ins.pick))
const boxes = computed(() => (shown.value.own ? boxesOf(open.value).filter((b) => ins.evidence === null || b.index === ins.evidence) : []))
const focus = computed(() => (ins.evidence !== null ? (boxes.value[0]?.rect ?? null) : null))
const note = computed(() => {
  const f = shown.value
  if (f.recorded && f.state === 'kept') return { text: t('fv.recorded'), tip: t('fv.recordedTip', { r: f.recorded.run, n: f.recorded.seq }) }
  if (f.state === 'kept' && !f.own && f.seq !== null) return { text: t('fv.from', { n: f.seq }), tip: t('fv.fromTip') }
  return null
})

/** where each event with an expectation leads, and how long it waits */
const next = computed(() => {
  const out = new Map<string, { id: string; to: string; t: string }>()
  for (const e of st.value?.events ?? []) {
    if (!e.expect) continue
    const t = formatDuration(e.expect.timeout_ms)
    const key = `${e.expect.state}\n${t}`
    const had = out.get(key)
    // several events that lead to the same state with the same wait are one line; the tip names them
    if (had) had.id += `, ${e.id}`
    else out.set(key, { id: e.id, to: e.expect.state, t })
  }
  return [...out.values()]
})
const short = (n: string) => n.replace(/^[\w-]+\./, '')
const params = (p: Record<string, unknown>) =>
  Object.entries(p)
    .map(([key, v]) => `${key}=${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
    .join(' ')

watchEffect(() => {
  const j = k.value
  // as in the demo: how long it stayed, not the step (the timeline says which step)
  ins.head = {
    icon: 'state',
    sub: j >= 0 ? t('insp.dwell', { d: formatDuration(dwellUpTo(steps.value, props.sid, run.index)) }) : t('insp.never'),
  }
})
</script>

<template>
  <div class="iv">
    <FrameViewer
      :frame-ref="shown.ref"
      :frame-state="shown.state"
      :boxes="boxes"
      :viewport="run.doc?.scenario.viewport"
      :faint="!shown.own"
      :note="note?.text"
      :note-tip="note?.tip"
      :focus="focus"
      :empty-tip="t('fv.notMet')"
    />
    <InspectorScroll>
      <template v-if="next.length">
        <div class="sec">{{ t('insp.next') }}</div>
        <div v-for="x in next" :key="x.id" v-tooltip.left="{ value: x.id, showDelay: 400 }" class="row static">
          <span class="row-nm">→ {{ x.to }}</span>
          <span class="row-v">{{ t('insp.timeout', { t: x.t }) }}</span>
        </div>
      </template>
      <div class="sec">{{ t('insp.rules') }} <span class="n">{{ events.length }}</span></div>
      <InspectorRules
        :events="events"
        :rules="rules"
        :pending="pending"
        :never="k < 0"
        :memory="k >= 0 ? steps[k].memory : undefined"
        :names="run.doc?.memory_names"
        :evidence="shown.own"
        :seq="k >= 0 ? steps[k].seq : null"
        :state="sid"
      />
      <template v-if="st?.identify.length">
        <div class="sec">{{ t('insp.identify') }} <span class="n">{{ st.identify.length }}</span><LockedPen /></div>
        <div class="kv">
          <template v-for="(n, j) in st.identify" :key="j">
            <span>{{ short(n.node) }}</span><span>{{ params(n.params) }}</span>
          </template>
        </div>
      </template>
    </InspectorScroll>
  </div>
</template>
