// Go to an incident: the timeline to its step, and the inspector shows that step (its alert, frame
// and rules). The incident's own details stay shut until the alert's toggle opens them. The
// inspector's list of incidents and the state graph's ❗ lead here, so both land the same way.
import { useRun } from '../stores/run'
import { useSelection } from '../stores/selection'

export function useOpenIncident(): (seq: number) => void {
  const run = useRun()
  const sel = useSelection()
  return (seq) => {
    sel.clear()
    const j = run.steps.findIndex((x) => x.seq === seq)
    if (j < 0) {
      // not in the stretch held: that is read first
      sel.bare = run.full
      void run.goSeq(seq)
      return
    }
    // a move to the step it is on moves nothing, so there is no move for the flag to wait for
    sel.bare = j !== run.index
    run.select(j)
  }
}
