import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import type { UiRun } from '../api/contract'
import { useRun } from '../stores/run'
import { useSelection } from '../stores/selection'
import { useOpenIncident } from './useOpenIncident'

beforeEach(() => setActivePinia(createPinia()))

function load(index: number) {
  const run = useRun()
  run.doc = JSON.parse(JSON.stringify(toy)) as UiRun
  run.index = index
  return run
}

describe('going to an incident', () => {
  it("puts the timeline on the incident's step and selects nothing, so the inspector shows that step", () => {
    const run = load(0)
    const sel = useSelection()
    sel.set([{ kind: 'state', id: 'menu' }])
    const inc = run.doc!.run!.incidents[0]
    useOpenIncident()(inc.seq)
    // the step the incident is on (its first: the pause step repeats the seq when the run was stopped)
    expect(run.index).toBe(run.doc!.run!.steps.findIndex((x) => x.seq === inc.seq))
    expect(run.follow).toBe(false)
    expect(sel.items).toEqual([])
    // the next step move is the jump's own: it must not select the step's state again
    expect(sel.bare).toBe(true)
  })

  it('opens nothing else: the incident details stay shut until the alert toggles them', async () => {
    const { useInspector } = await import('../stores/inspector')
    const run = load(0)
    useOpenIncident()(run.doc!.run!.incidents[0].seq)
    expect(useInspector().flyOpen).toBe(false)
  })

  it('on the step already shown it moves nothing, and waits for no move', () => {
    const run = load(0)
    const inc = run.doc!.run!.incidents[0]
    run.index = run.doc!.run!.steps.findIndex((x) => x.seq === inc.seq)
    useOpenIncident()(inc.seq)
    expect(run.index).toBe(run.doc!.run!.steps.findIndex((x) => x.seq === inc.seq))
    expect(useSelection().bare).toBe(false)
  })

  it('leaves the timeline alone when no step has that seq', () => {
    const run = load(2)
    useOpenIncident()(999)
    expect(run.index).toBe(2)
    expect(useSelection().bare).toBe(false)
  })
})
