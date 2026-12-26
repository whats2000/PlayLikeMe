<script setup lang="ts">
// The conditions of one event at one step: a dot for the check, the node, and what it saw: a score
// against its bar, else "value · need ...", else met / not met. A condition that looked at a
// region opens its evidence on the frame when clicked.
import { vTooltip } from '../directives/tooltip'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { MemoryName, UiCondition, UiNode, UiRule } from '../api/contract'
import { condNeed, type Word } from '../domain/inspect'
import LoadingSpin from './LoadingSpin.vue'

const props = withDefaults(
  defineProps<{
    /** the event's conditions (its definition); the record's own when the definition is gone */
    defs: UiNode[] | null
    rule: UiRule | null
    memory?: Record<string, number>
    names?: readonly MemoryName[]
    /** the conditions with a region can open their evidence */
    evidence?: boolean
    /** the condition whose evidence is open */
    open?: number | null
    /** the record of the step has not come: no check is claimed */
    pending?: boolean
    /** feedback marks: the rule's path and step and its name; each condition is marked by
     * `cond:<path>.conditions[i]@<seq>` */
    mark?: { path: string; seq: number; name: string } | null
  }>(),
  { memory: () => ({}), names: () => [], evidence: false, open: null, pending: false, mark: null },
)
const emit = defineEmits<{ evidence: [index: number] }>()
const { t } = useI18n()

const short = (n: string) => n.replace(/^[\w-]+\./, '')
const word = (w: Word) => (typeof w === 'string' ? w : t(w.key, w.args ?? {}))

interface Row {
  index: number
  name: string
  check: string
  meter: { score: number; bar: number | null; ok: boolean } | null
  text: string
  region: boolean
  /** the record has not come: the spinner stands where the verdict will be */
  loading: boolean
}
const rows = computed<Row[]>(() => {
  const list = props.defs ?? props.rule?.conditions.map((c) => ({ node: c.node, params: {}, template: null, as: c.as, irreversible: false }) as UiNode) ?? []
  return list.map((d, i) => {
    const c: UiCondition | undefined = props.rule?.conditions.find((x) => x.index === i)
    const check = c ? c.check : props.pending ? 'pending' : 'not_reached'
    let text = ''
    if (!c) text = props.pending ? '' : t('check.not_reached')
    else if (c.score === null) {
      const need = condNeed(c, d, props.rule, props.memory, props.names)
      text = need
        ? t('cond.need', { v: word(need.v), n: word(need.n) })
        : `${t(`check.${c.check}`)}${c.value !== null && !/^(True|False|None)$/.test(c.value) ? ` · ${c.value}` : ''}`
    }
    return {
      index: i,
      name: `${i + 1}. ${short(d.node)}${d.template ? ` · ${d.template}` : ''}${d.as ? ` → ${d.as}` : ''}`,
      check,
      meter: c && c.score !== null ? { score: c.score, bar: c.bar, ok: c.check === 'true' } : null,
      text,
      region: !!c?.region,
      loading: !c && props.pending,
    }
  })
})
function pick(r: Row): void {
  if (props.evidence && r.region) emit('evidence', r.index)
}
</script>

<template>
  <div class="cds">
    <div
      v-for="r in rows"
      :key="r.index"
      v-tooltip.left="evidence && r.region ? { value: t('insp.evidenceTip'), showDelay: 500 } : null"
      class="cd"
      :data-mark="mark ? `cond:${mark.path}.conditions[${r.index}]@${mark.seq}` : undefined"
      :data-mark-name="mark ? t('mk.cond', { x: mark.name, n: r.index + 1 }) : undefined"
      :class="{ ev: evidence && r.region, on: open === r.index }"
      :role="evidence && r.region ? 'button' : undefined"
      :tabindex="evidence && r.region ? 0 : undefined"
      :aria-pressed="evidence && r.region ? open === r.index : undefined"
      @click="pick(r)"
      @keydown.enter.prevent="pick(r)"
      @keydown.space.prevent="pick(r)"
    >
      <span class="dot" :class="`c-${r.check}`" aria-hidden="true" />
      <span class="cd-nm">{{ r.name }}</span>
      <span v-if="r.meter" class="meter">
        <span class="meter-bar" aria-hidden="true">
          <i :class="{ ok: r.meter.ok }" :style="{ width: `${Math.max(0, Math.min(1, r.meter.score)) * 100}%` }" />
          <b v-if="r.meter.bar !== null" :style="{ left: `${Math.min(1, r.meter.bar) * 100}%` }" />
        </span>
        <span>{{ r.meter.score.toFixed(3) }}{{ r.meter.bar !== null ? ` / ${r.meter.bar}` : '' }}</span>
      </span>
      <span v-else class="cd-v" :class="`c-${r.check}`"><LoadingSpin v-if="r.loading" :word="t('status.loading')" :size="10" /><template v-else>{{ r.text }}</template></span>
    </div>
  </div>
</template>
