<script setup lang="ts">
// How a state is recognised: its conditions, in the rows of the rules list above (InspectorRules).
// A match condition says how many marks its template has, with a dot for whether the live version
// gets them all right, and unfolds the list of marks its template has everywhere (TemplateMarks).
// One is open at a time. Once the marks are read, the first with a mark that comes out wrong opens
// by itself, or the only condition there is. The full parameters are on hover.
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { UiNode } from '../api/contract'
import { barOf, markTemplateOf } from '../composables/useMarkShown'
import { vTooltip } from '../directives/tooltip'
import { paramLine, paramWords } from '../domain/params'
import { holds, useTemplateMarks } from '../stores/templateMarks'
import TemplateMarks from './TemplateMarks.vue'

const props = defineProps<{ nodes: UiNode[] }>()
const { t } = useI18n()
const store = useTemplateMarks()

const short = (n: string) => n.replace(/^[\w-]+\./, '')
const rows = computed(() =>
  props.nodes.map((n, i) => {
    const template = markTemplateOf(n)
    const bar = barOf(n)
    // null until read (TemplateMarks, mounted in every row, reads it)
    const marks = template ? (store.list(template)?.filter((m) => !m.archived) ?? null) : null
    return {
      i,
      name: short(n.node),
      words: paramWords(n.params, t) || paramLine(n.params),
      full: paramLine(n.params),
      template,
      bar,
      count: marks?.length ?? null,
      wrong: marks?.filter((m) => holds(m, bar ?? m.bar) === false).length ?? 0,
      // a mark with no score is not told right
      right: !!marks?.length && marks.every((m) => holds(m, bar ?? m.bar) === true),
    }
  }),
)
type Row = (typeof rows.value)[number]
function dotTip(r: Row): string | null {
  if (r.count === null) return null
  if (r.wrong) return t('idm.wrong', { n: r.wrong }, r.wrong)
  return t(!r.count ? 'idm.none' : r.right ? 'idm.right' : 'tm.scoreNone')
}

const open = ref<number | null>(null)
// the one that opens by itself is decided once, and not after a click; it shows open at once, with
// no motion (as the first reading of the marks does): only a click folds and unfolds
let settled = false
const still = ref(true)
watch(rows, (rs) => {
  if (settled || rs.some((r) => r.template && r.count === null)) return
  settled = true
  open.value = rs.find((r) => r.wrong)?.i ?? (rs.length === 1 && rs[0]!.template ? 0 : null)
}, { immediate: true })

function toggle(r: Row): void {
  settled = true
  still.value = false
  // the mark on show is of the row that folds
  if (store.picked) store.pick(store.picked.template, null)
  open.value = open.value === r.i ? null : r.i
}
</script>

<template>
  <div class="idm" :class="{ still }" role="list">
    <div v-for="r in rows" :key="r.i" class="ru" :class="{ open: open === r.i }" role="listitem">
      <button v-if="r.template" type="button" class="rh" :aria-expanded="open === r.i" :data-a="`identify-${r.i}`" @click="toggle(r)">
        <span class="chv" aria-hidden="true"><svg viewBox="0 0 16 16"><path d="M6 4l4 4-4 4" /></svg></span>
        <span v-tooltip.top="dotTip(r)" class="dot" :class="{ 'idm-bad': r.wrong, 'c-true': r.right }" />
        <span v-tooltip.left="{ value: r.full, showDelay: 300 }" class="ru-name">{{ r.name }} · {{ r.words }}</span>
        <span class="ru-verdict">{{ r.count === null ? '' : t('idm.count', { n: r.count }, r.count) }}</span>
      </button>
      <div v-else class="rh static">
        <span class="chv" aria-hidden="true" />
        <span class="dot" aria-hidden="true" />
        <span v-tooltip.left="{ value: r.full, showDelay: 300 }" class="ru-name">{{ r.name }} · {{ r.words }}</span>
      </div>
      <div v-if="r.template" class="rbw" :inert="open !== r.i || undefined">
        <div class="rb">
          <TemplateMarks class="idm-marks" :template="r.template" :bar="r.bar" bare />
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* under the row's dot, as a rule's conditions are */
.idm-marks {
  padding: 4px 0 6px 18px;
}
/* a mark comes out wrong: the colour of its own dot in the list */
.dot.idm-bad {
  background: var(--warn);
}
.rb {
  opacity: 0;
  transition: opacity var(--motion) var(--ease);
}
.ru.open .rb {
  opacity: 1;
}
/* .ib .rbw and .ib .chv have the motion (inspector.css) */
.idm.still :is(.chv, .rbw, .rb) {
  transition: none;
}
@media (prefers-reduced-motion: reduce) {
  .rb {
    transition: none;
  }
}
</style>
