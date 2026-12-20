<script setup lang="ts">
// A state: its latest step at or before the current one. That step's frame with the deciding
// rule's boxes, where it goes next and how long it waits (while the run waits in it: where to and
// how long so far, live), every rule in priority order (global events first) with its verdict,
// and how the state is recognised (in words, the full parameters on hover).
import { vTooltip } from '../directives/tooltip'
import { computed, watchEffect } from 'vue'
import { useI18n } from 'vue-i18n'
import { dwellUpTo } from '../domain/edges'
import { boxesOf, featured, frameOf, lastIn, frameNote, waitingAt } from '../domain/inspect'
import { expectsIn } from '../domain/logLines'
import { marksOn, opsOf } from '../domain/ops'
import { paramLine, paramWords } from '../domain/params'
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
const now = computed(() => lastIn(steps.value, props.sid, run.index))
/** the step shown: the latest one once its record is here */
const { at: k, rules, pending } = useStepRules(now, () => props.sid)

/** the global events first (the Any time lane), then the state's own, each under its lane's label */
const events = computed(() => [
  ...(run.doc?.scenario.global_events ?? []).map((e) => ({ id: e.id, def: e, group: t('canvas.groupAny') })),
  ...(st.value?.events ?? []).map((e) => ({ id: e.id, def: e, group: props.sid })),
])
const shown = computed(() => frameOf(steps.value, run.doc?.run?.frame_ranges ?? [], k.value, recorded.value, props.sid))
const open = computed(() => featured(rules.value, ins.pick))
const boxes = computed(() => (shown.value.own ? boxesOf(open.value, t).filter((b) => ins.evidence === null || b.index === ins.evidence) : []))
/** what the step did, listed under the rule that did it */
const ops = computed(() => opsOf(run.doc, steps.value[k.value], rules.value))
/** drawn on the picture: what the step it is from did */
const marks = computed(() => marksOn(run.doc, shown.value, k.value, props.sid, rules.value))
const focus = computed(() => (ins.evidence !== null ? (boxes.value[0]?.rect ?? null) : null))
const note = computed(() => frameNote(shown.value, t))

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
/** the run is in this state now, waiting for the next screen: where to, and how long of its limit */
const waiting = computed(() => {
  const i = run.index
  const doc = run.doc
  if (!doc || steps.value[i]?.state !== props.sid) return null
  return waitingAt(steps.value, i, expectsIn(doc))
})
const short = (n: string) => n.replace(/^[\w-]+\./, '')

watchEffect(() => {
  const j = k.value
  // as in the demo: the step it shows and when it was; how long the run stayed is the tip
  const x = j >= 0 ? steps.value[j] : null
  const at = x ? formatDuration(x.t_ms - (steps.value[0]?.t_ms ?? x.t_ms)) : ''
  ins.head = {
    icon: 'state',
    sub: x ? t('insp.stepSince', { n: x.seq, t: at }) : t('insp.never'),
    ...(x ? { short: t('insp.stepSub', { s: t('insp.stepAt', { n: x.seq }), t: at }), tip: t('insp.dwell', { d: formatDuration(dwellUpTo(steps.value, run.index, run.doc?.run?.before).by[props.sid] ?? 0) }) } : {}),
  }
})
</script>

<template>
  <div class="iv">
    <FrameViewer
      :frame-ref="shown.ref"
      :frame-state="shown.state"
      :boxes="boxes"
      v-bind="marks"
      :viewport="run.doc?.scenario.viewport"
      :faint="!shown.own"
      :note="note?.text"
      :note-tip="note?.tip"
      :focus="focus"
      :empty-tip="t('fv.notMet')"
    />
    <InspectorScroll>
      <template v-if="waiting">
        <div class="sec">{{ t('insp.next') }}</div>
        <div class="row static">
          <span class="dot c-unknown" aria-hidden="true" />
          <span class="row-nm">→ {{ waiting.target }}</span>
          <span class="row-v">{{ formatDuration(waiting.elapsed) }} / {{ formatDuration(waiting.limit) }}</span>
        </div>
      </template>
      <template v-else-if="next.length">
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
        :ops="ops"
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
            <span>{{ short(n.node) }}</span>
            <span v-tooltip.left="{ value: paramLine(n.params), showDelay: 300 }">{{ paramWords(n.params, t) || paramLine(n.params) }}</span>
          </template>
        </div>
      </template>
    </InspectorScroll>
  </div>
</template>
