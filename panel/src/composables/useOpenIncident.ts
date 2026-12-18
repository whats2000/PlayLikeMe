// Go to an incident: the timeline to its step and the inspector to its own view. The inspector's
// list of incidents and the state graph's nodes lead here, so both land the same way.
import { useRun } from '../stores/run'
import { useSelection } from '../stores/selection'

export function useOpenIncident(): (id: string, seq: number) => void {
  const run = useRun()
  const sel = useSelection()
  return (id, seq) => {
    sel.set([{ kind: 'incident', id }], { kind: 'incident', id })
    const j = run.steps.findIndex((x) => x.seq === seq)
    if (j >= 0) run.select(j)
  }
}
