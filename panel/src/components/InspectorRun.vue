<script setup lang="ts">
// Nothing selected: the run at its current step. Where it is and when, why it stopped there (a
// pause or an incident), the step's frame with the deciding rule's boxes, the rules, the memory
// (counters and flags) and the run's incidents.
import { vTooltip } from '../directives/tooltip'
import { computed, watchEffect } from 'vue'
import { useI18n } from 'vue-i18n'
import type { UiEvent } from '../api/contract'
import { boxesOf, featured, frameOf, frameNote } from '../domain/inspect'
import { formatDuration } from '../domain/timelineBands'
import { useRecordedFrames, useStepRules } from '../composables/useInspect'
import { useConnection } from '../stores/connection'
import { useInspector } from '../stores/inspector'
import { useRun } from '../stores/run'
import { useSelection } from '../stores/selection'
import FrameViewer from './FrameViewer.vue'
import InspectorRules from './InspectorRules.vue'
import InspectorScroll from './InspectorScroll.vue'

const { t } = useI18n()
const run = useRun()
const conn = useConnection()
const ins = useInspector()
const sel = useSelection()
const recorded = useRecordedFrames()

const steps = computed(() => run.doc?.run?.steps ?? [])
const i = computed(() => (steps.value.length ? Math.min(run.index, steps.value.length - 1) : -1))
const s = computed(() => (i.value >= 0 ? steps.value[i.value] : null))
const { rules, pending } = useStepRules(i)

const defs = computed(() => {
  const sc = run.doc?.scenario
  const m = new Map<string, UiEvent>()
  if (sc) for (const e of [...sc.global_events, ...sc.on_unknown, ...sc.states.flatMap((x) => x.events)]) if (!m.has(e.id)) m.set(e.id, e)
  return m
})
const events = computed(() => (rules.value ?? []).map((r) => ({ id: r.event_id, def: defs.value.get(r.event_id) ?? null })))

const shown = computed(() => frameOf(steps.value, run.doc?.run?.frame_ranges ?? [], i.value, recorded.value, s.value?.state))
const open = computed(() => featured(rules.value, ins.pick))
const boxes = computed(() => (shown.value.own ? boxesOf(open.value).filter((b) => ins.evidence === null || b.index === ins.evidence) : []))
const focus = computed(() => (ins.evidence !== null ? (boxes.value[0]?.rect ?? null) : null))
const note = computed(() => frameNote(shown.value, t))

/** the pause or incident that stopped the run at this step */
const alert = computed(() => {
  const x = s.value
  if (!x) return null
  const inc = run.doc?.run?.incidents.find((y) => y.seq === x.seq)
  return x.pause?.reason || inc?.reason || null
})
const memory = computed(() => {
  const names = run.doc?.memory_names ?? []
  const m = s.value?.memory ?? {}
  return names.map((n) => ({ name: n.name, value: m[n.key] === undefined ? '—' : n.kind === 'flag' ? (m[n.key] ? '✓' : '—') : String(m[n.key]) }))
})
const incidents = computed(() => run.doc?.run?.incidents ?? [])

watchEffect(() => {
  const x = s.value
  if (!run.doc?.run || !x) {
    // nothing run yet: still the step's icon, as in the demo
    ins.head = { icon: 'step' }
    return
  }
  const at = formatDuration(x.t_ms - (steps.value[0]?.t_ms ?? 0))
  ins.head = {
    icon: 'clock',
    title: t('insp.stepAt', { n: x.seq }),
    sub: t('insp.stepSub', { s: x.state ?? t('insp.unknown'), t: at }),
    warn: !x.state,
  }
})

function openIncident(id: string, seq: number): void {
  sel.set([{ kind: 'incident', id }], { kind: 'incident', id })
  const j = steps.value.findIndex((x) => x.seq === seq)
  if (j >= 0) run.select(j)
}
</script>

<template>
  <div class="iv">
    <p v-if="!run.doc?.run" class="note">{{ t('insp.noRun') }}</p>
    <template v-else>
      <div v-if="alert" class="alert" role="status">
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.5l6 11H2z M8 6.5v3.2 M8 11.6v.1" /></svg>
        <span>{{ alert }}</span>
      </div>
      <FrameViewer
        :frame-ref="shown.ref"
        :frame-state="shown.state"
        :boxes="boxes"
        :viewport="run.doc.scenario.viewport"
        :faint="!shown.own"
        :note="note?.text"
        :note-tip="note?.tip"
        :focus="focus"
      />
      <InspectorScroll>
        <template v-if="events.length || pending">
          <div class="sec">{{ t('insp.rules') }} <span class="n">{{ events.length || '' }}</span></div>
          <p v-if="pending && !events.length" class="note">{{ conn.offline ? t('insp.offlineWait') : t('insp.loading') }}</p>
          <InspectorRules
            :events="events"
            :rules="rules"
            :pending="pending"
            :memory="s?.memory"
            :names="run.doc.memory_names"
            :evidence="shown.own"
            :seq="s?.seq ?? null"
            :state="s?.state ?? null"
          />
        </template>
        <p v-if="run.doc.run.mode === 'observe'" class="note">{{ t('insp.observe') }}</p>
        <template v-if="memory.length">
          <div class="sec">{{ t('insp.memory') }}</div>
          <div class="kv">
            <template v-for="m in memory" :key="m.name"><span>{{ m.name }}</span><span>{{ m.value }}</span></template>
          </div>
        </template>
        <template v-if="incidents.length">
          <div class="sec">{{ t('insp.incidents') }} <span class="n">{{ incidents.length }}</span></div>
          <button
            v-for="x in incidents"
            :key="x.id"
            v-tooltip.left="{ value: x.reason, showDelay: 300 }"
            type="button"
            class="row"
            @click="openIncident(x.id, x.seq)"
          >
            <span class="dot" :class="x.recovered ? 'v-fired' : 'v-blocked'" aria-hidden="true" />
            <span class="row-nm">#{{ x.seq }} · {{ x.kind }}</span>
            <span class="row-v">{{ x.recovered ? t('insp.recovered') : t('insp.stuck') }}</span>
          </button>
        </template>
      </InspectorScroll>
    </template>
  </div>
</template>
