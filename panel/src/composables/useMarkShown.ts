// The mark picked in a details view (components/TemplateMarks.vue), as the view's frame viewer shows
// it: the mark's own frame and box in place of the step's, until it is picked again or Esc.
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { UiNode } from '../api/contract'
import type { FrameBox } from '../domain/inspect'
import { holds, useTemplateMarks } from '../stores/templateMarks'

/** the template whose marks a node shows (a match node's), else null */
export const markTemplateOf = (n: UiNode | null | undefined): string | null => (n?.node === 'core.match' && n.template ? n.template : null)
/** the node's own bar, null when it leaves it to the engine */
export const barOf = (n: UiNode | null | undefined): number | null => (typeof n?.params.threshold === 'number' ? n.params.threshold : null)

/** `nodes`: the nodes whose marks the view lists */
export function useMarkShown(nodes: () => readonly (UiNode | null | undefined)[]) {
  const { t } = useI18n()
  const tm = useTemplateMarks()
  const node = computed(() => (tm.picked ? (nodes().find((n) => markTemplateOf(n) === tm.picked!.template) ?? null) : null))
  const picked = computed(() => (node.value && tm.picked ? tm.find(tm.picked.template, tm.picked.id) : null))
  const markBoxes = computed<FrameBox[]>(() => {
    const m = picked.value
    if (!m) return []
    const h = holds(m, barOf(node.value) ?? m.bar)
    return [{ rect: m.box, label: t(`tm.label_${m.label}`), tone: h === null ? 'unk' : h ? 'ok' : 'no', index: -1 }]
  })
  return { picked, markBoxes }
}
