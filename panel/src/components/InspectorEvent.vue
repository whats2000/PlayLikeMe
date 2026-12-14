<script setup lang="ts">
// An event (a level-2 group, or an any-time lane): its verdict at the step, the step's frame with
// its evidence, its conditions (each opens its evidence), its actions and what it expects next.
import { computed, watchEffect } from 'vue'
import { useI18n } from 'vue-i18n'
import { boxesOf } from '../domain/inspect'
import { formatDuration } from '../domain/timelineBands'
import { verdictWords } from '../domain/verdict'
import { useEventStep } from '../composables/useInspect'
import { useInspector } from '../stores/inspector'
import { useRun } from '../stores/run'
import FrameViewer from './FrameViewer.vue'
import InspectorScroll from './InspectorScroll.vue'
import RuleConditions from './RuleConditions.vue'

const props = defineProps<{ state: string; id: string }>()
const { t } = useI18n()
const run = useRun()
const ins = useInspector()
const ev = useEventStep(
  () => props.state,
  () => props.id,
)
const { steps, def, k, pending, rule, verdict, shown } = ev

const boxes = computed(() => (shown.value.own ? boxesOf(rule.value).filter((b) => ins.evidence === null || b.index === ins.evidence) : []))
const focus = computed(() => (ins.evidence !== null ? (boxes.value[0]?.rect ?? null) : null))
const note = computed(() => (shown.value.state === 'kept' && !shown.value.own && shown.value.seq !== null ? t('fv.from', { n: shown.value.seq }) : null))
const short = (n: string) => n.replace(/^[\w-]+\./, '')
const params = (p: Record<string, unknown>) =>
  Object.entries(p)
    .filter(([key]) => key !== 'region')
    .map(([key, v]) => `${key}=${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
    .join(' ')

watchEffect(() => {
  const [w, a] = pending.value ? ['l2.pending', {}] : verdictWords(verdict.value)
  const j = k.value
  ins.head = { sub: `${j >= 0 ? `#${steps.value[j].seq} · ` : ''}${t(w, a)}` }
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
      :viewport="run.doc?.scenario.viewport"
      :faint="!shown.own"
      :note="note"
      :note-tip="note ? t('fv.fromTip') : null"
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
        <div v-for="(a, j) in def.actions" :key="j" class="row static">
          <span class="dot" :class="verdict?.kind === 'fired' ? 'v-fired' : 'v-none'" aria-hidden="true" />
          <span class="row-nm">{{ short(a.node) }}</span>
          <span class="row-v q">{{ params(a.params) }}</span>
        </div>
        <div v-if="def.expect" class="row static">
          <span class="row-nm">{{ t('insp.expect', { s: def.expect.state, t: formatDuration(def.expect.timeout_ms) }) }}</span>
        </div>
      </template>
    </InspectorScroll>
  </div>
</template>
