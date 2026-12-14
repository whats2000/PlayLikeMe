// Scrubbing the timeline moves the selection to the state of the step reached, so the canvas ring
// moves with the green "current" frame and the inspector shows that step with no further click.
// A step on an unknown screen clears it (the inspector then shows the step itself). It is left
// alone when it is an incident or a change, inside a state (level 2: its views follow the step
// themselves), and when a live step arrives.
import { watch } from 'vue'
import { useCanvas } from '../stores/canvas'
import { useRun } from '../stores/run'
import { useSelection } from '../stores/selection'

export function useStepSelection(): void {
  const run = useRun()
  const sel = useSelection()
  const canvas = useCanvas()
  watch(
    () => [run.index, run.steps.length] as const,
    ([i, n], [pi, pn]) => {
      // a run loaded or a live step appended: not a scrub
      if (n !== pn || i === pi) return
      if (canvas.level.kind !== 'states') return
      const p = sel.primary
      if (p && p.kind !== 'state' && p.kind !== 'event') return
      const s = run.steps[i]?.state
      if (s && run.doc?.scenario.states.some((x) => x.id === s)) {
        if (!(sel.items.length === 1 && p?.kind === 'state' && p.id === s)) sel.set([{ kind: 'state', id: s }], { kind: 'state', id: s })
      } else if (sel.items.length) sel.clear()
    },
  )
}
