<script setup lang="ts">
// The rules of one step, in the order the engine checks them, one open at a time. The one that
// decided opens by default (what fired, else the one nearest to firing) and comes into view; a
// click on another folds the open one and unfolds the clicked one from under its own row, the row
// staying where it was. A blocked rule is grey and says "blocked at N", not red; a rule that fired says
// where it led. A state's rules sit under a label for each lane they come from (Any time, then the
// state). A rule with several conditions says whether all must hold or any one. A rule that can
// leave the screen and declares no destination says 去向未宣告. Actions read as words; the full
// parameters are on hover.
import { vTooltip } from '../directives/tooltip'
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { MemoryName, UiEvent, UiRule } from '../api/contract'
import { motionMs } from '../canvas/motion'
import { noDestEvents } from '../canvas/noDest'
import type { Op } from '../domain/ops'
import { featured, ruleWords } from '../domain/inspect'
import { paramLine, paramWords } from '../domain/params'
import { eventPath } from '../domain/markTarget'
import { verdictOf, type Verdict } from '../domain/verdict'
import { useConnection } from '../stores/connection'
import { useInspector } from '../stores/inspector'
import { useRun } from '../stores/run'
import OpChips from './OpChips.vue'
import RuleConditions from './RuleConditions.vue'

const props = withDefaults(
  defineProps<{
    /** the events, in priority order (an id with no definition is shown from its record only);
     * `group`: the lane's label, said once before its first rule */
    events: { id: string; def: UiEvent | null; group?: string }[]
    rules: UiRule[] | null
    /** what the step did: under the rule that did it */
    ops?: readonly Op[]
    /** the step's record should be here but is not (being fetched, or offline) */
    pending?: boolean
    /** the step is not in this state: nothing was evaluated */
    never?: boolean
    memory?: Record<string, number>
    names?: readonly MemoryName[]
    /** the frame is the step's own: conditions can open their evidence on it */
    evidence?: boolean
    /** the step these rules are of, and its state: a row is marked by its path and this step */
    seq?: number | null
    state?: string | null
  }>(),
  { ops: () => [], pending: false, never: false, memory: () => ({}), names: () => [], evidence: false, seq: null, state: null },
)
const { t } = useI18n()
const opsFor = (event: string) => props.ops.filter((o) => o.event === event)
const ins = useInspector()
const run = useRun()
const list = ref<HTMLDivElement | null>(null)

const openId = computed(() => (props.never ? null : (featured(props.rules, ins.pick)?.event_id ?? null)))

interface Row {
  id: string
  /** the lane label to say before this rule, when it starts one */
  heading: string | null
  /** whether all its conditions must hold or any one (with several conditions only) */
  op: string | null
  def: UiEvent | null
  rule: UiRule | null
  kind: string
  words: string
  open: boolean
  canOpen: boolean
  actions: string
  /** the actions in full, key=value */
  actionsTip: string
  /** it can leave the screen and declares no destination */
  noDest: boolean
  /** feedback marks: its path and step (null: no step to say) */
  mark: { path: string; seq: number; name: string } | null
}
const short = (n: string) => n.replace(/^[\w-]+\./, '')
const actionLine = (e: UiEvent | null, say: (a: UiEvent['actions'][number]) => string): string =>
  (e?.actions ?? []).map((a) => `${short(a.node)} ${say(a)}`.trim()).join(' · ')
const noDest = computed(() => {
  const doc = run.doc
  return doc ? noDestEvents(doc.scenario, doc.run?.steps ?? [], doc.run?.landed) : new Set<string>()
})
const conn = useConnection()
/** offline, a record still to come is read once the daemon is back: said once, above the rows */
const offlineWait = computed(() => props.pending && !props.rules && !props.never && conn.offline && props.events.length > 0)
/** where a fired rule led: what it declares, else the state the run went on in */
function leadsTo(def: UiEvent | null): string | null {
  if (def?.expect?.state) return def.expect.state
  const steps = run.doc?.run?.steps ?? []
  const at = props.seq === null ? -1 : steps.findIndex((x) => x.seq === props.seq)
  const next = at >= 0 ? steps[at + 1]?.state : null
  return next && next !== props.state ? next : null
}
const rows = computed<Row[]>(() =>
  props.events.map(({ id, def, group }, i) => {
    const rule = props.never ? null : (props.rules?.find((r) => r.event_id === id) ?? null)
    const v: Verdict | null = props.never
      ? { kind: 'not_reached' }
      : props.rules
        ? verdictOf(rule ?? undefined, def ?? ({ enabled: true } as UiEvent))
        : props.pending
          ? null
          : { kind: 'not_reached' }
    const [k, a] = ruleWords(v)
    const dest = v?.kind === 'fired' ? leadsTo(def) : null
    return {
      id,
      heading: group && group !== props.events[i - 1]?.group ? group : null,
      op: def && def.conditions.length > 1 ? t(def.operator === 'or' ? 'insp.opOr' : 'insp.opAnd') : null,
      def,
      rule,
      kind: v ? v.kind : 'pending',
      words: dest ? `${t(k, a)} → ${dest}` : t(k, a),
      open: !!rule && openId.value === id,
      canOpen: !!rule,
      actions: actionLine(def, (a) => paramWords(a.params, t)),
      actionsTip: actionLine(def, (a) => paramLine(a.params)),
      noDest: noDest.value.has(id),
      mark: props.seq === null ? null : { path: eventPath(run.doc?.scenario, id, props.state), seq: props.seq, name: id },
    }
  }),
)

/** a click: this one opens (the open one folds), or it closes; the clicked row stays put */
function toggle(r: Row, e: MouseEvent): void {
  if (!r.canOpen) return
  const head = e.currentTarget as HTMLElement
  const sc = head.closest('.ib-sc') as HTMLElement | null
  const y0 = head.getBoundingClientRect().top
  ins.pick = r.open ? null : r.id
  ins.evidence = null
  // while the row above folds, scroll with it so this row stays under the pointer
  const ms = motionMs()
  const t0 = performance.now()
  const hold = () => {
    if (sc) {
      const dy = head.getBoundingClientRect().top - y0
      if (Math.abs(dy) > 0.5) sc.scrollTop += dy
    }
    if (performance.now() - t0 < ms + 50) requestAnimationFrame(hold)
    else if (!r.open) reveal(true)
  }
  if (ms > 0) requestAnimationFrame(hold)
  else void nextTick(() => reveal(true))
}

/** Bring the open rule and its first lines into view, landing on a row edge. */
function reveal(keepTop = false): void {
  const box = list.value
  const sc = box?.closest('.ib-sc') as HTMLElement | null
  const ru = box?.querySelector('.ru.open') as HTMLElement | null
  if (!sc || !ru) return
  const base = sc.getBoundingClientRect().top - sc.scrollTop
  const top = ru.getBoundingClientRect().top - base
  const lines = Math.min(3, ru.querySelectorAll('.cd').length + 1)
  const bottom = top + (ru.querySelector('.rh') as HTMLElement).offsetHeight + 22 * lines
  let to = sc.scrollTop
  if (bottom > to + sc.clientHeight) to = bottom - sc.clientHeight
  if (top < to) to = top
  if (keepTop && to === sc.scrollTop) return
  sc.scrollTop = to
}
// a new step or a new selection opens the deciding rule again: bring it into view once the
// body has unfolded
watch(
  () => [openId.value, props.rules] as const,
  () => {
    if (ins.pick !== undefined) return
    void nextTick(() => setTimeout(() => reveal(), motionMs() + 20))
  },
  { immediate: true },
)

function onEvidence(i: number): void {
  ins.evidence = ins.evidence === i ? null : i
  ins.view = null
}
</script>

<template>
  <div ref="list" class="rules" role="list">
    <p v-if="offlineWait" class="note" role="listitem">{{ t('insp.offlineWait') }}</p>
    <template v-for="r in rows" :key="r.id">
    <div v-if="r.heading" class="rg" role="presentation">{{ r.heading }}</div>
    <div class="ru" :class="[`v-${r.kind}`, { open: r.open }]" role="listitem">
      <button
        v-if="r.canOpen"
        type="button"
        class="rh"
        :aria-expanded="r.open"
        :data-mark="r.mark ? `rule:${r.mark.path}@${r.mark.seq}` : undefined"
        :data-mark-name="r.mark?.name"
        @click="toggle(r, $event)"
      >
        <span class="chv" aria-hidden="true"><svg viewBox="0 0 16 16"><path d="M6 4l4 4-4 4" /></svg></span>
        <span class="dot" :class="`v-${r.kind}`" aria-hidden="true" />
        <span class="ru-name">{{ r.id }}</span>
        <span v-if="r.noDest" v-tooltip.bottom="t('insp.noDestTip')" class="nodest">{{ t('insp.noDest') }}</span>
        <span class="ru-verdict">{{ r.words }}</span>
      </button>
      <div v-else class="rh static" :data-mark="r.mark ? `rule:${r.mark.path}@${r.mark.seq}` : undefined" :data-mark-name="r.mark?.name">
        <span class="chv" aria-hidden="true" />
        <span class="dot" :class="`v-${r.kind}`" aria-hidden="true" />
        <span class="ru-name">{{ r.id }}</span>
        <span v-if="r.noDest" v-tooltip.bottom="t('insp.noDestTip')" class="nodest">{{ t('insp.noDest') }}</span>
        <span class="ru-verdict">{{ r.words }}</span>
      </div>
      <div v-if="r.canOpen" class="rbw">
        <div class="rb">
          <div v-if="r.op" class="op">{{ r.op }}</div>
          <RuleConditions
            :defs="r.def?.conditions ?? null"
            :rule="r.rule"
            :memory="memory"
            :names="names"
            :evidence="evidence && r.open"
            :open="r.open ? ins.evidence : null"
            :mark="r.mark"
            @evidence="onEvidence"
          />
          <OpChips v-if="opsFor(r.id).length" :ops="opsFor(r.id)" :tip="r.actionsTip" />
          <div v-else-if="r.actions" class="act">
            <span class="q">{{ t('insp.acts') }}</span>
            <span v-tooltip.left="{ value: r.actionsTip, showDelay: 300 }" class="act-t">{{ r.actions }}</span>
          </div>
        </div>
      </div>
    </div>
    </template>
  </div>
</template>
