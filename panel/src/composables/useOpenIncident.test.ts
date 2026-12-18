import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import type { UiRun } from '../api/contract'
import { useRun } from '../stores/run'
import { refKey, useSelection } from '../stores/selection'
import { useOpenIncident } from './useOpenIncident'

beforeEach(() => setActivePinia(createPinia()))

describe('opening an incident', () => {
  it('selects the incident and puts the timeline on its step', () => {
    const run = useRun()
    run.doc = JSON.parse(JSON.stringify(toy)) as UiRun
    run.index = 0
    const inc = run.doc.run!.incidents[0]
    useOpenIncident()(inc.id, inc.seq)
    const sel = useSelection()
    expect(sel.items.map(refKey)).toEqual([`incident:${inc.id}`])
    expect(sel.primary).toEqual({ kind: 'incident', id: inc.id })
    // the step the incident is on (its first: the pause step repeats the seq when the run was stopped)
    expect(run.index).toBe(run.doc.run!.steps.findIndex((x) => x.seq === inc.seq))
    expect(run.follow).toBe(false)
  })

  it('leaves the timeline alone when the incident has no step here', () => {
    const run = useRun()
    run.doc = JSON.parse(JSON.stringify(toy)) as UiRun
    run.index = 2
    useOpenIncident()('gone', 999)
    expect(run.index).toBe(2)
    expect(useSelection().primary).toEqual({ kind: 'incident', id: 'gone' })
  })
})
