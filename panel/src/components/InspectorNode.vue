<script setup lang="ts">
// A level-2 node: named in the header (its verdict beside it), its large preview (the frame framed
// on its evidence, with what the step did there drawn on it), its score against
// the bar, and its parameters with the locked pen beside them.
import Button from 'primevue/button'
import { computed, watchEffect } from 'vue'
import { useI18n } from 'vue-i18n'
import type { UiNode } from '../api/contract'
import { boxesOf, type FrameBox, frameNote } from '../domain/inspect'
import { formatDuration } from '../domain/timelineBands'
import { marksOn, type Op, opRects, opsOf, standingOps, withStanding } from '../domain/ops'
import { verdictWords } from '../domain/verdict'
import { vTooltip } from '../directives/tooltip'
import { useEventStep } from '../composables/useInspect'
import { barOf, markTemplateOf, useMarkShown } from '../composables/useMarkShown'
import { baseName } from '../domain/codeRef'
import { ownNodes, shortNode } from '../domain/ownNodes'
import { useCode } from '../stores/code'
import { useInspector } from '../stores/inspector'
import { useRun } from '../stores/run'
import FrameViewer from './FrameViewer.vue'
import InspectorScroll from './InspectorScroll.vue'
import LockedPen from './LockedPen.vue'
import RuleConditions from './RuleConditions.vue'
import TemplateMarks from './TemplateMarks.vue'

const props = defineProps<{ state: string; event: string; list: string; index: number }>()
const { t } = useI18n()
const run = useRun()
const ins = useInspector()
const { steps, sid, def, k, rules, pending, rule, verdict, shown } = useEventStep(
  () => props.state,
  () => props.event,
)

const short = (n: string) => n.replace(/^[\w-]+\./, '')
/** a reader of the values the state reads every step (no event) */
const reads = computed(() => props.list === 'perceive')
const spec = computed<UiNode | null>(() => {
  if (reads.value) return run.doc?.scenario.states.find((x) => x.id === props.state)?.perceive[props.index] ?? null
  const d = def.value
  if (!d) return null
  if (props.list === 'conditions') return d.conditions[props.index] ?? null
  if (props.list === 'actions') return d.actions[props.index] ?? null
  return null
})
/** the scenario's own nodes in it, each by the file it is in (and by its name, where two share one) */
const code = useCode()
const own = computed(() => {
  const all = (code.marked ? ownNodes(spec.value) : []).map((node) => ({ node, name: shortNode(node), file: baseName(code.where(node)?.file ?? '') }))
  return all.map((x) => ({ node: x.node, text: !x.file ? x.name : all.some((y) => y !== x && y.file === x.file) ? `${x.name} · ${x.file}` : x.file }))
})
const cond = computed(() => (props.list === 'conditions' ? (rule.value?.conditions.find((c) => c.index === props.index) ?? null) : null))

/** the evidence on the frame: a condition's own box; the frame node shows all; an action that
 * aims at a condition's result shows that box and, when it did not act, a dot at the point it would
 * act on (its centre and offset) */
const mine = (all: Op[]) => (props.list === 'frame' ? all : all.filter((o) => o.index === props.index).map((o) => ({ ...o, n: 0 })))
const stand = computed(() => (run.live && (props.list === 'actions' || props.list === 'frame') ? mine(standingOps(run.doc, k.value, rules.value, props.event)) : []))
const ops = computed(() => {
  if (props.list !== 'actions' && props.list !== 'frame') return []
  if (stand.value.length) return stand.value
  const all = opsOf(run.doc, steps.value[k.value], rule.value ? [rule.value] : null, props.event)
  return mine(all)
})
const marks = computed(() =>
  props.list === 'actions' || props.list === 'frame'
    ? withStanding(marksOn(run.doc, shown.value, k.value, sid.value, rule.value ? [rule.value] : null, props.event, props.list === 'actions' ? props.index : undefined), shown.value, stand.value)
    : {},
)
const boxes = computed<FrameBox[]>(() => {
  if (!shown.value.own) return []
  const all = boxesOf(rule.value, t, 3)
  if (props.list === 'frame') return all
  if (props.list === 'conditions') return all.filter((b) => b.index === props.index)
  const at = spec.value?.params.at
  if (props.list === 'actions' && typeof at === 'string' && at.startsWith('result.')) {
    const src = rule.value?.conditions.find((c) => c.as === at.slice(7))
    const box = all.find((b) => b.index === src?.index)
    if (!box) return []
    if (ops.value.length) return [box]
    const o = (spec.value?.params.offset ?? {}) as { x?: number; y?: number }
    const [x, y, w, h] = box.rect
    const px = x + w / 2 + (o.x ?? 0)
    const py = y + h / 2 + (o.y ?? 0)
    return [box, { rect: [px - 5, py - 5, 10, 10], label: short(spec.value!.node), tone: 'unk', index: -1 }]
  }
  return []
})
/** framed on the evidence: every box of it together */
const focus = computed<FrameBox['rect'] | null>(() => {
  if (props.list === 'frame' || !boxes.value.length) return null
  const rs = [...boxes.value.map((b) => b.rect), ...opRects(ops.value)]
  const x0 = Math.min(...rs.map((r) => r[0]))
  const y0 = Math.min(...rs.map((r) => r[1]))
  return [x0, y0, Math.max(...rs.map((r) => r[0] + r[2])) - x0, Math.max(...rs.map((r) => r[1] + r[3])) - y0]
})
const note = computed(() => frameNote(shown.value, t))

// a match node lists its template's marks; a mark picked there shows its own frame and box in the
// viewer instead of the step's, until it is picked again (or Esc)
const markTemplate = computed(() => (props.list === 'conditions' ? markTemplateOf(spec.value) : null))
const { picked, markBoxes } = useMarkShown(() => (markTemplate.value ? [spec.value] : []))
const paramRows = computed(() => {
  const p: Record<string, unknown> = spec.value?.params ?? (props.list === 'expect' && def.value?.expect ? { ...def.value.expect } : {})
  return Object.entries(p).map(([key, v]) => ({ key, v: typeof v === 'object' ? JSON.stringify(v) : String(v) }))
})

watchEffect(() => {
  const name = spec.value
    ? `${short(spec.value.node)}${spec.value.template ? ` · ${spec.value.template}` : ''}`
    : t(props.list === 'frame' ? 'insp.frameNode' : props.list === 'decide' ? 'insp.decide' : 'insp.expectNode')
  let what: string
  // what a reader read is not in the record; the Frame they read is the step's
  if (reads.value) what = t(k.value < 0 ? 'verdict.not_reached' : 'canvas.notLogged')
  else if (!props.event) what = t(k.value < 0 ? 'verdict.not_reached' : 'canvas.perceive')
  else if (cond.value) what = t(`check.${cond.value.check}`)
  else if (pending.value) what = t('l2.pending')
  else if (props.list === 'conditions') what = t('check.not_reached')
  else {
    const [w, a] = verdictWords(verdict.value)
    what = t(w, a)
  }
  ins.head = { icon: 'node', title: name, sub: what }
})
</script>

<template>
  <div class="iv">
    <FrameViewer
      :frame-ref="picked ? picked.frame : shown.ref"
      :frame-state="picked ? 'kept' : shown.state"
      :boxes="picked ? markBoxes : boxes"
      v-bind="picked ? {} : marks"
      :viewport="run.viewport"
      :faint="picked ? false : !shown.own"
      :note="picked ? t('tm.frameNote') : note?.text"
      :note-tip="picked ? t('tm.frameNoteTip') : note?.tip"
      :note-seq="picked ? null : (note?.seq ?? null)"
      :focus="picked ? null : focus"
      :empty-tip="t('fv.notMet')"
    />
    <InspectorScroll>
      <div v-if="reads" class="note">{{ t('canvas.notLoggedTip') }}</div>
      <template v-if="props.list === 'conditions' && def">
        <RuleConditions
          :defs="spec ? [spec] : null"
          :rule="cond ? { ...rule!, conditions: [{ ...cond, index: 0 }] } : null"
          :pending="pending"
          :memory="k >= 0 ? steps[k].memory : undefined"
          :names="run.doc?.memory_names"
        />
      </template>
      <template v-if="props.list === 'decide' && def">
        <div class="sec">{{ t('insp.conds') }} <span class="n">{{ t(def.operator === 'or' ? 'insp.opOr' : 'insp.opAnd') }}</span></div>
      </template>
      <template v-if="props.list === 'expect' && def?.expect">
        <div class="row static">
          <span class="row-nm">{{ t('insp.expect', { s: def.expect.state, t: formatDuration(def.expect.timeout_ms) }) }}</span>
        </div>
      </template>
      <template v-if="paramRows.length">
        <div class="sec">{{ t('insp.params') }}<LockedPen /></div>
        <div class="kv">
          <template v-for="r in paramRows" :key="r.key"><span>{{ r.key }}</span><span>{{ r.v }}</span></template>
        </div>
      </template>
      <template v-if="own.length">
        <div class="sec">{{ t('trust.own') }}</div>
        <Button v-for="o in own" :key="o.node" v-tooltip.bottom="t('trust.see')" class="own-code" variant="link" size="small" data-a="code" @click="code.openNode(o.node)">{{ o.text }}</Button>
      </template>
      <TemplateMarks v-if="markTemplate" :template="markTemplate" :bar="barOf(spec)" />
    </InspectorScroll>
  </div>
</template>
