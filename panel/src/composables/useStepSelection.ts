// Scrubbing the timeline moves the selection to the state of the step reached, so the canvas ring
// moves with the green "current" frame and the inspector shows that step with no further click.
// A step on an unknown screen clears it (the inspector then shows the step itself). It is left
// alone when it is a change, and after an incident's jump (nothing is selected then: the inspector
// shows the step with its alert). Inside a state (level 2) the selection stays, keeping
// its ring, and the inspector shows the step until it is clicked again. Going to the step a picture is
// of leaves the selection shown. With nothing selected before, or cleared
// meanwhile, back to live selects nothing.
//
// A run followed live takes the selection along while it is on the current state. Another state the
// author picked stays, so the run never pulls away what is being read; picking the current state
// goes along with the run again. A new run hosted here takes along the state selected before it.
import { watch } from 'vue'
import { useCanvas } from '../stores/canvas'
import { HOSTED, useRun } from '../stores/run'
import { useSelection, type Ref } from '../stores/selection'

export function useStepSelection(): void {
  const run = useRun()
  const sel = useSelection()
  const canvas = useCanvas()
  /** what was selected when the live run had no known state to show: until one comes, if the
   * author touches nothing meanwhile */
  let waiting: readonly Ref[] | null = null
  /** what a scrub selected when nothing was: back to live, nothing is again (what the run sees now) */
  let lent: readonly Ref[] | null = null
  /** the selection as a scrub left it: an empty one that is not this was cleared by the author */
  let left: readonly Ref[] | null = null

  function show(s: string | null | undefined): boolean {
    const p = sel.primary
    if (s && run.doc?.scenario.states.some((x) => x.id === s)) {
      if (!(sel.items.length === 1 && p?.kind === 'state' && p.id === s)) sel.set([{ kind: 'state', id: s }], { kind: 'state', id: s })
      return true
    }
    if (sel.items.length) sel.clear()
    return false
  }

  watch(
    () => [run.index, run.steps.length, run.doc?.run?.id, run.still !== null ? null : run.steps[run.index]?.state, run.steps[0]?.seq, run.still !== null] as const,
    ([i, n, id, state, from, still], [pi, pn, pid, pstate, pfrom, pstill]) => {
      const p = sel.primary
      const held = waiting
      waiting = null
      const bare = sel.bare
      sel.bare = false
      const stay = sel.stay
      sel.stay = false
      const jumped = id === pid && from !== pfrom && !run.follow
      if (!jumped && (n !== pn || id !== pid || from !== pfrom)) {
        // a run loaded, or live steps appended (the oldest may have left): not a scrub
        if (!run.follow || run.elsewhere || canvas.level.kind !== 'states') return
        const lone = sel.items.length === 1 && p?.kind === 'state' ? p.id : null
        const along = held === sel.items || (lone !== null && (id !== pid ? HOSTED.includes(run.doc?.run?.status ?? '') : lone === pstate))
        if (!along) return
        if (n === 0 || !show(state)) waiting = sel.items
        return
      }
      if (i === pi && !jumped && still === pstill) return
      if (p?.kind === 'change' || bare || stay) return
      if (canvas.level.kind !== 'states') {
        if (p) sel.showStep = true
        return
      }
      if (run.follow && (lent === sel.items || (!sel.items.length && left !== sel.items))) {
        lent = null
        sel.clear()
        return
      }
      const mine = !run.follow && (!sel.items.length || lent === sel.items)
      show(state)
      lent = mine ? sel.items : null
      left = sel.items
    },
  )
}
