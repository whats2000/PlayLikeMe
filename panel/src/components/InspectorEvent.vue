<script setup lang="ts">
// An event (a level-2 group, or an any-time lane): its verdict at the step, the step's frame with
// its evidence, its conditions (each opens its evidence), its actions and what it expects next.
import { vTooltip } from '../directives/tooltip'
import { computed, watchEffect } from 'vue'
import { useI18n } from 'vue-i18n'
import { boxesOf, frameNote } from '../domain/inspect'
import { paramLine, paramWords } from '../domain/params'
import { formatDuration } from '../domain/timelineBands'
import { marksOn, opsOf, standingOps, withStanding } from '../domain/ops'
import { verdictWords } from '../domain/verdict'
import { useEventStep } from '../composables/useInspect'
import { useInspector } from '../stores/inspector'
import { useRun } from '../stores/run'
import FrameViewer from './FrameViewer.vue'
import InspectorScroll from './InspectorScroll.vue'
import OpChips from './OpChips.vue'
import RuleConditions from './RuleConditions.vue'

const props = defineProps<{ state: string; id: string }>()
const { t } = useI18n()
const run = useRun()
const ins = useInspector()
const ev = useEventStep(
  () => props.state,
  () => props.id,
)
const { steps, sid, def, k, rules, pending, rule, verdict, shown } = ev

const boxes = computed(() => (shown.value.own ? boxesOf(rule.value, t).filter((b) => ins.evidence === null || b.index === ins.evidence) : []))
const stand = computed(() => (run.live ? standingOps(run.doc, k.value, rules.value, props.id) : []))
const ops = computed(() => (stand.value.length ? stand.value : opsOf(run.doc, steps.value[k.value], rule.value ? [rule.value] : null, props.id)))
const marks = computed(() => withStanding(marksOn(run.doc, shown.value, k.value, sid.value, rule.value ? [rule.value] : null, props.id), shown.value, stand.value))
const focus = computed(() => (ins.evidence !== null ? (boxes.value[0]?.rect ?? null) : null))
const note = computed(() => frameNote(shown.value, t))
const unmarked = computed(() => (def.value?.actions ?? []).filter((_, j) => !ops.value.some((o) => o.index === j)))
const actionsTip = computed(() => (def.value?.actions ?? []).map((a) => `${short(a.node)} ${paramLine(a.params)}`.trim()).join('\n'))
const short = (n: string) => n.replace(/^[\w-]+\./, '')

watchEffect(() => {
  const [w, a] = pending.value ? ['l2.pending', {}] : verdictWords(verdict.value)
  ins.head = { icon: 'event', sub: t(w, a) }
})
function onEvidence(i: number): void {
  ins.evidence = ins.evidence === i ? null : i
  ins.view = null
}
</script>

<template>
  <div class="iv">
    <FrameViewer
      :frame-ref="shown.ref"
      :frame-state="shown.state"
      :boxes="boxes"
      v-bind="marks"
      :viewport="run.viewport"
      :faint="!shown.own"
      :note="note?.text"
      :note-tip="note?.tip"
      :note-seq="note?.seq ?? null"
      :focus="focus"
      :empty-tip="t('fv.notMet')"
    />
    <InspectorScroll>
      <template v-if="def">
        <div class="sec">{{ t('insp.conds') }} <span class="n">{{ t(def.operator === 'or' ? 'insp.opOr' : 'insp.opAnd') }}</span></div>
        <RuleConditions
          :defs="def.conditions"
          :rule="rule"
          :pending="pending"
          :memory="k >= 0 ? steps[k].memory : undefined"
          :names="run.doc?.memory_names"
          :evidence="shown.own"
          :open="ins.evidence"
          @evidence="onEvidence"
        />
        <div class="sec">{{ t('insp.acts') }} <span class="n">{{ def.actions.length }}</span></div>
        <OpChips v-if="ops.length" :ops="ops" :tip="actionsTip" />
        <!-- what has no mark: a counter, or an action that was not done -->
        <div v-for="(a, j) in unmarked" :key="j" class="row static">
          <span class="dot" :class="verdict?.kind === 'fired' ? 'v-fired' : 'v-none'" aria-hidden="true" />
          <span class="row-nm">{{ short(a.node) }}</span>
          <span v-tooltip.left="{ value: paramLine(a.params), showDelay: 300 }" class="row-v q">{{ paramWords(a.params, t) }}</span>
        </div>
        <div v-if="def.expect" class="row static">
          <span class="row-nm">{{ t('insp.expect', { s: def.expect.state, t: formatDuration(def.expect.timeout_ms) }) }}</span>
        </div>
      </template>
    </InspectorScroll>
  </div>
</template>
