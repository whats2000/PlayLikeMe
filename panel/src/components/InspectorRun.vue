<script setup lang="ts">
// Nothing selected: the run at its current step. Where it is and when, why it stopped there (a
// pause or an incident), the step's frame with the deciding rule's boxes, the rules, the memory
// (counters and flags) and the run's incidents. A step with an incident says so above the rules: the
// reason is the alert's heading, and under it 報告 toggles the incident's report (IncidentFlyout,
// which has its own pictures: this viewer keeps the step's frame) beside 除錯; the alert's room is
// taken off what the frame may have, so the rules keep theirs.
import { useResizeObserver } from '@vueuse/core'
import { vTooltip } from '../directives/tooltip'
import { computed, inject, provide, ref, watchEffect, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { UiEvent } from '../api/contract'
import { boxesOf, featured, frameNote, runFrameOf, waitingAt } from '../domain/inspect'
import { dayClock } from '../domain/clock'
import { expectsIn } from '../domain/logLines'
import { idleOf, lostOf, opsOf, standingOps } from '../domain/ops'
import { incidentAt, recoveredIndex } from '../domain/keyFrames'
import { pauseWords } from '../domain/statusWords'
import { formatDuration, stepKind } from '../domain/timelineBands'
import { useRecordedFrames, useStepRules } from '../composables/useInspect'
import { useOpenIncident } from '../composables/useOpenIncident'
import { useConnection } from '../stores/connection'
import { useInspector } from '../stores/inspector'
import { useRun } from '../stores/run'
import { useVersions } from '../stores/versions'
import AgentDebugButton from './AgentDebugButton.vue'
import FrameViewer from './FrameViewer.vue'
import InspectorRules from './InspectorRules.vue'
import InspectorScroll from './InspectorScroll.vue'
import LoadingSpin from './LoadingSpin.vue'

const { t, locale } = useI18n()
const run = useRun()
const conn = useConnection()
const ins = useInspector()
const versions = useVersions()
const recorded = useRecordedFrames()

// the body's height less the alert's: the frame takes its share of what is left
const bodyH = inject<Ref<number>>('inspectorBodyHeight', ref(Infinity))
const alertEl = ref<HTMLElement | null>(null)
const alertH = ref(0)
useResizeObserver(alertEl, () => (alertH.value = alertEl.value ? alertEl.value.offsetHeight + 6 : 0))
provide('inspectorBodyHeight', computed(() => bodyH.value - (alertEl.value ? alertH.value : 0)))

const steps = computed(() => run.steps)
const now = computed(() => (steps.value.length ? Math.min(run.index, steps.value.length - 1) : -1))
/** the step shown: the current one once its record is here */
const { at: i, rules, pending } = useStepRules(now)
const s = computed(() => (i.value >= 0 ? steps.value[i.value] : null))

const defs = computed(() => {
  const sc = run.doc?.scenario
  const m = new Map<string, UiEvent>()
  if (sc) for (const e of [...sc.global_events, ...sc.on_unknown, ...sc.states.flatMap((x) => x.events)]) if (!m.has(e.id)) m.set(e.id, e)
  return m
})
const events = computed(() => (rules.value ?? []).map((r) => ({ id: r.event_id, def: defs.value.get(r.event_id) ?? null })))

const shown = computed(() => runFrameOf(steps.value, run.doc?.run?.frame_ranges ?? [], i.value, recorded.value, s.value?.state))
const open = computed(() => featured(rules.value, ins.pick))
const boxes = computed(() => (shown.value.own ? boxesOf(open.value, t).filter((b) => ins.evidence === null || b.index === ins.evidence) : []))
/** what the step did, drawn on its frame and listed under the rule that did it; followed in Observe,
 * the suggestion that still stands */
const stand = computed(() => (run.live ? standingOps(run.doc, i.value, rules.value) : []))
const ops = computed(() => (stand.value.length ? stand.value : opsOf(run.doc, s.value, rules.value)))
const idle = computed(() => !stand.value.length && idleOf(run.doc, s.value, rules.value))
const lost = computed(() => lostOf(run.doc, s.value, rules.value))
const focus = computed(() => (ins.evidence !== null ? (boxes.value[0]?.rect ?? null) : null))
const note = computed(() => frameNote(shown.value, t))
/** following, at the newest step: the picture is what the run sees now, not the step's */
const atNow = computed(() => run.follow && !run.past && now.value >= 0 && now.value === run.last)

/** the pause or incident that stopped the run at this step (the incident goes to the agent with it).
 * `reason` is the daemon's English sentence, which the agent gets; `text` is what the panel says in
 * its language, and `raw` the English sentence for the tooltip when the text is panel words */
const alert = computed(() => {
  const x = s.value
  if (!x) return null
  const inc = incidentAt(run.doc?.run?.incidents, x.seq)
  const reason = x.pause?.reason || inc?.reason || null
  if (!reason) return null
  const said = pauseWords({ kind: x.pause?.kind ?? inc?.kind, reason, reasons: x.pause?.reasons }, t, locale.value)
  return { reason, text: said.t, raw: said.raw, incident: inc?.id ?? null, back: inc ? recoveredIndex(steps.value, inc) : -1, seq: x.seq }
})
const memory = computed(() => {
  const names = run.doc?.memory_names ?? []
  const m = s.value?.memory ?? {}
  return names.map((n) => ({ name: n.name, value: m[n.key] === undefined ? '—' : n.kind === 'flag' ? (m[n.key] ? '✓' : '—') : String(m[n.key]) }))
})
const incidents = computed(() => run.doc?.run?.incidents ?? [])

const expectOf = computed(() => (run.doc ? expectsIn(run.doc) : () => null))
watchEffect(() => {
  const x = s.value
  if (!run.doc) {
    // no scenario: loading says so; none at all says that; one that cannot load leaves the
    // inspector empty (the canvas and the title say why, once)
    ins.head = run.none ? { title: t('runs.none') } : run.error ? { title: '' } : { icon: 'alert', title: t('status.loading') }
    return
  }
  if (!run.doc.run || !x) {
    // nothing run yet: the run, its scenario beside it (the step's icon, as in the demo)
    ins.head = { icon: 'step', title: t('insp.run'), sub: run.doc.scenario.id }
    return
  }
  if (run.still !== null) {
    ins.head = { icon: 'clock', title: t('timeline.still'), time: dayClock(run.still, true) }
    return
  }
  const at = formatDuration(x.t_ms - (run.doc.run.start_ms ?? 0))
  // between screens: what it waits for and for how long, not an unknown screen
  const w = x.state == null ? waitingAt(steps.value, i.value, expectOf.value) : null
  ins.head = {
    icon: 'clock',
    title: t('insp.stepAt', { n: x.seq }),
    // the time keeps its place at the end; the state word gives way first (a shorter one, then cut)
    ...(x.state || !w
      ? { sub: x.state ?? t('insp.unknown'), short: x.state ?? t('insp.unknownShort'), time: at, tip: t('insp.stepSub', { s: x.state ?? t('insp.unknown'), t: at }) }
      : { sub: t('insp.transit', { s: w.target, e: formatDuration(w.elapsed), l: formatDuration(w.limit) }) }),
    // only a screen the run does not know is a warning; waiting (between screens, held, paused,
    // handed over) is not
    warn: !x.state && !w && stepKind(x) !== 'wait',
  }
})

const openIncident = useOpenIncident()
</script>

<template>
  <div class="iv">
    <template v-if="!run.doc" />
    <template v-else-if="!run.doc.run">
      <p class="note">{{ run.doc.versions.unrun ? t('insp.unrun', { v: versions.live }) : t('insp.noRun') }}</p>
      <FrameViewer :frame-ref="null" frame-state="kept" :viewport="run.viewport" />
    </template>
    <!-- a time the run stood still at: no screen, no rules; the step it stopped at is a press away -->
    <template v-else-if="run.still !== null && s">
      <p class="note">{{ t('timeline.stillSince', { a: dayClock(s.at) }) }}</p>
      <button type="button" class="row" @click="run.select(run.index)"><span class="row-nm">{{ t('insp.stillGo', { n: s.seq }) }}</span></button>
    </template>
    <template v-else>
      <div v-if="alert" ref="alertEl" class="alert" role="status">
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.5l6 11H2z M8 6.5v3.2 M8 11.6v.1" /></svg>
        <span v-tooltip.bottom="alert.raw || null" class="alert-t">{{ alert.text }}</span>
        <!-- at this step it was still open: where the run went on, and the way there -->
        <button v-if="alert.back >= 0" type="button" class="alert-back" @click="run.select(alert.back)">{{ t('insp.recoveredAt', { n: steps[alert.back]?.seq }) }}</button>
        <!-- the incident's report: pressed while it is out -->
        <button
          v-if="alert.incident"
          v-tooltip.bottom="t('insp.viewIncident')"
          type="button"
          class="inc-rep"
          :aria-pressed="ins.flyOpen"
          aria-controls="incident-flyout"
          :aria-description="t('insp.viewIncident')"
          @click="ins.flyOpen = !ins.flyOpen"
        >
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 1.75h5.25l2.75 2.75v9.75H4z M9.25 1.75v2.75H12 M6 7.5h4 M6 9.75h4 M6 12h2.5" /></svg>
          <span>{{ t('insp.report') }}</span>
        </button>
        <AgentDebugButton :incident="alert.incident" :reason="alert.reason" :words="alert.text" />
      </div>
      <FrameViewer
        :frame-ref="shown.ref"
        :frame-state="shown.state"
        :boxes="boxes"
        :ops="ops"
        :idle="idle"
        :lost="lost"
        :viewport="run.viewport"
        :faint="!shown.own"
        :live="run.live"
        :live-stay="atNow && !shown.own"
        :note="note?.text"
        :note-tip="note?.tip"
        :note-seq="note?.seq ?? null"
        :focus="focus"
      />
      <InspectorScroll>
        <template v-if="events.length || pending">
          <div class="sec">{{ t('insp.rules') }} <span class="n">{{ events.length || '' }}</span></div>
          <p v-if="pending && !events.length" class="note">
            <template v-if="conn.offline">{{ t('insp.offlineWait') }}</template>
            <LoadingSpin v-else :word="t('status.loading')" />
          </p>
          <InspectorRules
            :events="events"
            :rules="rules"
            :ops="ops"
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
            @click="openIncident(x.seq)"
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
