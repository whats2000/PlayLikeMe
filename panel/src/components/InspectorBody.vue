<script setup lang="ts">
// The inspector's content: what the selection is decides the view (the spec's Inspector table);
// with nothing selected it shows the run at its step. When the selection swaps the body
// cross-fades in. (A new step or a new selection opening the deciding rule again is
// InspectorPane's: this body is not mounted while the inspector is closed.)
import { computed, onBeforeUnmount, onMounted, provide, ref, watch } from 'vue'
import { motionMs } from '../canvas/motion'
import { useI18n } from 'vue-i18n'
import { useReview } from '../stores/review'
import { refKey, useSelection } from '../stores/selection'
import InspectorChange from './InspectorChange.vue'
import InspectorEvent from './InspectorEvent.vue'
import InspectorGroup from './InspectorGroup.vue'
import InspectorIncident from './InspectorIncident.vue'
import InspectorNode from './InspectorNode.vue'
import InspectorRun from './InspectorRun.vue'
import InspectorState from './InspectorState.vue'
import './inspector.css'

const { t } = useI18n()
const sel = useSelection()
// while a draft is reviewed the inspector shows the review, not the selection's step
const review = useReview()

// a scrub inside a state shows the step while the selection keeps its ring
const p = computed(() => (sel.showStep ? null : sel.primary))

// the body's height: the frame viewer keeps a header, a rule row and its first line in view
const el = ref<HTMLDivElement | null>(null)
const height = ref(Infinity)
provide('inspectorBodyHeight', height)
let ro: ResizeObserver | undefined
onMounted(() => {
  if (typeof ResizeObserver === 'undefined' || !el.value) return
  ro = new ResizeObserver(() => (height.value = el.value?.clientHeight || Infinity))
  ro.observe(el.value)
})
onBeforeUnmount(() => ro?.disconnect())

// another thing selected: the new view fades in (the class is taken off and put back, so a quick
// second swap starts the fade again); with reduced motion it just appears
watch(
  () => (p.value ? refKey(p.value) : ''),
  () => {
    const e = el.value
    if (!e || motionMs() === 0) return
    e.classList.remove('swap')
    void e.offsetWidth
    e.classList.add('swap')
  },
)
</script>

<template>
  <div ref="el" class="ib">
    <InspectorChange v-if="review.active" />
    <InspectorState v-else-if="p?.kind === 'state'" :sid="p.id" />
    <InspectorEvent v-else-if="p?.kind === 'event'" :state="p.state" :id="p.id" />
    <InspectorNode v-else-if="p?.kind === 'node'" :state="p.state" :event="p.event" :list="p.list" :index="p.index" />
    <InspectorIncident v-else-if="p?.kind === 'incident'" :id="p.id" />
    <InspectorGroup v-else-if="p?.kind === 'group' && p.id !== '@maybe'" :state="p.state" :id="p.id" />
    <div v-else-if="p?.kind === 'change'" class="iv"><p class="note">{{ t('insp.changeLater') }}</p></div>
    <InspectorRun v-else />
  </div>
</template>
