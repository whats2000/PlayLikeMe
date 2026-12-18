<script setup lang="ts">
// Nothing selected: the run at its current step. Where it is and when, why it stopped there (a
// pause or an incident), the step's frame with the deciding rule's boxes, the rules, the memory
// (counters and flags) and the run's incidents. A step with an incident says so above the rules, the
// alert's left part a toggle for the incident's details (IncidentFlyout, beside the inspector); the
// alert's room is taken off what the frame may have, so the rules keep theirs. While the flyout shows
// one of its key frames, the viewer shows that step's frame (no rule boxes) and says whose it is.
import { useResizeObserver } from '@vueuse/core'
import { vTooltip } from '../directives/tooltip'
import { computed, inject, provide, ref, watchEffect, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { UiEvent } from '../api/contract'
import { boxesOf, pointsOf, featured, frameOf, frameNote, waitingAt } from '../domain/inspect'
import { expectsIn } from '../domain/logLines'
import { incidentAt } from '../domain/keyFrames'
import { pauseWords } from '../domain/statusWords'
import { formatDuration, stepKind } from '../domain/timelineBands'
import { useRecordedFrames, useStepRules } from '../composables/useInspect'
import { useOpenIncident } from '../composables/useOpenIncident'
import { useConnection } from '../stores/connection'
import { useInspector } from '../stores/inspector'
import { useRun } from '../stores/run'
import AgentDebugButton from './AgentDebugButton.vue'
import FrameViewer from './FrameViewer.vue'
import InspectorRules from './InspectorRules.vue'
import InspectorScroll from './InspectorScroll.vue'
import LoadingSpin from './LoadingSpin.vue'

const { t, locale } = useI18n()
const run = useRun()
const conn = useConnection()
const ins = useInspector()
const recorded = useRecordedFrames()

// the body's height less the alert's: the frame takes its share of what is left
const bodyH = inject<Ref<number>>('inspectorBodyHeight', ref(Infinity))
const alertEl = ref<HTMLElement | null>(null)
const alertH = ref(0)
useResizeObserver(alertEl, () => (alertH.value = alertEl.value ? alertEl.value.offsetHeight + 6 : 0))
provide('inspectorBodyHeight', computed(() => bodyH.value - (alertEl.value ? alertH.value : 0)))

const steps = computed(() => run.doc?.run?.steps ?? [])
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

/** the key frame the incident flyout has under view: that step's frame, the timeline staying where it is */
const peek = computed(() => (ins.peek && ins.peek.idx >= 0 && ins.peek.idx < steps.value.length ? ins.peek : null))
const shown = computed(() => {
  const k = peek.value ? peek.value.idx : i.value
  return frameOf(steps.value, run.doc?.run?.frame_ranges ?? [], k, recorded.value, peek.value ? steps.value[k].state : s.value?.state)
})
const open = computed(() => featured(rules.value, ins.pick))
// the rules decided at the step shown, not at the one a key frame is of
const boxes = computed(() => (shown.value.own && !peek.value ? boxesOf(open.value, t).filter((b) => ins.evidence === null || b.index === ins.evidence) : []))
/** where the open rule's actions land off the middle of what they aim at */
const points = computed(() => (peek.value ? [] : pointsOf(open.value, (open.value ? defs.value.get(open.value.event_id)?.actions : null) ?? [])))
const focus = computed(() => (!peek.value && ins.evidence !== null ? (boxes.value[0]?.rect ?? null) : null))
const note = computed(() => {
  const p = peek.value
  // a frame no longer kept says what it is as any frame does; a kept one says whose it is
  if (!p || shown.value.state !== 'kept') return frameNote(shown.value, t)
  return { text: t('insp.fly.peek', { n: steps.value[p.idx].seq, w: t(`insp.fly.${p.role}`) }), tip: '' }
})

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
  return { reason, text: said.t, raw: said.raw, incident: inc?.id ?? null, seq: x.seq }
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
    // no scenario: loading says so; one that cannot load leaves the inspector empty (the canvas
    // and the title say why, once)
    ins.head = run.error ? { title: '' } : { icon: 'alert', title: t('status.loading') }
    return
  }
  if (!run.doc.run || !x) {
    // nothing run yet: the run, its scenario beside it (the step's icon, as in the demo)
    ins.head = { icon: 'step', title: t('insp.run'), sub: run.doc.scenario.id }
    return
  }
  const at = formatDuration(x.t_ms - (steps.value[0]?.t_ms ?? 0))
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
      <p class="note">{{ t('insp.noRun') }}</p>
      <FrameViewer :frame-ref="null" frame-state="kept" :viewport="run.doc?.scenario.viewport" />
    </template>
    <template v-else>
      <div v-if="alert" ref="alertEl" class="alert" role="status">
        <!-- an incident's alert: its left part is one toggle for the details that slide out beside the inspector -->
        <button
          v-if="alert.incident"
          v-tooltip.bottom="alert.raw ? `${t('insp.viewIncident')}\n${alert.raw}` : t('insp.viewIncident')"
          type="button"
          class="inc-tg"
          :aria-expanded="ins.flyOpen"
          aria-controls="incident-flyout"
          :aria-description="t('insp.viewIncident')"
          @click="ins.flyOpen = !ins.flyOpen"
        >
          <svg class="chev" viewBox="0 0 16 16" aria-hidden="true"><path :d="ins.flyOpen ? 'm6 3 5 5-5 5' : 'm10 3-5 5 5 5'" /></svg>
          <svg class="warn" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.5l6 11H2z M8 6.5v3.2 M8 11.6v.1" /></svg>
          <span class="alert-t">{{ alert.text }}</span>
        </button>
        <template v-else>
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.5l6 11H2z M8 6.5v3.2 M8 11.6v.1" /></svg>
          <span v-tooltip.bottom="alert.raw || null" class="alert-t">{{ alert.text }}</span>
        </template>
        <AgentDebugButton :incident="alert.incident" :reason="alert.reason" :words="alert.text" />
      </div>
      <FrameViewer
        :frame-ref="shown.ref"
        :frame-state="shown.state"
        :boxes="boxes"
      :points="points"
        :viewport="run.doc.scenario.viewport"
        :faint="!shown.own && !peek"
        :note="note?.text"
        :note-tip="note?.tip"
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
