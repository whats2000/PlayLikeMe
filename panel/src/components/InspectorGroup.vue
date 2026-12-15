<script setup lang="ts">
// A group of level 2 that is no event: the values a state reads every step (the Frame and each
// reader), or the Any time section (its events, each with its verdict at the step). One row per
// member; a click selects that member, and the canvas follows.
import { computed, watchEffect } from 'vue'
import { useI18n } from 'vue-i18n'
import { useStepRules } from '../composables/useInspect'
import { lastIn, ruleWords } from '../domain/inspect'
import { verdictOf } from '../domain/verdict'
import { useInspector } from '../stores/inspector'
import { useRun } from '../stores/run'
import { useSelection, type Ref } from '../stores/selection'
import InspectorScroll from './InspectorScroll.vue'

const props = defineProps<{ state: string; id: '@perceive' | '@any' }>()
const { t } = useI18n()
const run = useRun()
const ins = useInspector()
const sel = useSelection()

const steps = computed(() => run.doc?.run?.steps ?? [])
const k = computed(() => lastIn(steps.value, props.state, run.index))
const { rules } = useStepRules(k)
const short = (n: string) => n.replace(/^[\w-]+\./, '')

interface Row {
  key: string
  name: string
  value: string
  dot: string
  ref: Ref
}
const rows = computed<Row[]>(() => {
  const sc = run.doc?.scenario
  if (!sc) return []
  if (props.id === '@perceive') {
    const st = sc.states.find((x) => x.id === props.state)
    const read = t(k.value < 0 ? 'verdict.not_reached' : 'canvas.notLogged')
    return [
      { key: 'frame', name: t('l2.frame'), value: '', dot: 'v-none', ref: { kind: 'node', state: props.state, event: '', list: 'frame', index: 0 } },
      ...(st?.perceive ?? []).map((p, i): Row => ({
        key: `p${i}`,
        name: `${short(p.node)}${p.template ? ` · ${p.template}` : ''}`,
        value: read,
        dot: 'v-none',
        ref: { kind: 'node', state: props.state, event: '', list: 'perceive', index: i },
      })),
    ]
  }
  return sc.global_events.map((e): Row => {
    const v = k.value < 0 ? { kind: 'not_reached' as const } : rules.value ? verdictOf(rules.value.find((r) => r.event_id === e.id), e) : null
    const [w, a] = ruleWords(v)
    return { key: e.id, name: e.id, value: t(w, a), dot: `v-${v?.kind ?? 'none'}`, ref: { kind: 'event', state: '', id: e.id } }
  })
})

watchEffect(() => {
  ins.head = { icon: 'node', sub: String(rows.value.length) }
})
</script>

<template>
  <div class="iv">
    <InspectorScroll>
      <button v-for="r in rows" :key="r.key" type="button" class="row" @click="sel.set([r.ref], r.ref)">
        <span class="dot" :class="r.dot" aria-hidden="true" />
        <span class="row-nm">{{ r.name }}</span>
        <span class="row-v">{{ r.value }}</span>
      </button>
    </InspectorScroll>
  </div>
</template>
