import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import type { UiScenario } from '../api/contract'
import { useCanvas } from './canvas'

const scn = (): UiScenario => structuredClone(toy.scenario) as unknown as UiScenario

beforeEach(() => {
  localStorage.clear()
  setActivePinia(createPinia())
})

describe('canvas store', () => {
  it('starts on level 1 with no saved positions', () => {
    const c = useCanvas()
    expect(c.level).toEqual({ kind: 'states' })
    expect(c.positions(scn())).toEqual({})
  })

  it('positions persist per scenario across a reload', () => {
    useCanvas().savePosition('toy', 's:menu', [10, 20])
    useCanvas().savePosition('toy', 's:list', [30, 40], [200, 150])
    useCanvas().savePosition('other', 's:menu', [1, 2])
    setActivePinia(createPinia())
    const c = useCanvas()
    expect(c.positions(scn())).toEqual({ 's:menu': { pos: [10, 20] }, 's:list': { pos: [30, 40], size: [200, 150] } })
  })

  it('positions for removed states are dropped', () => {
    const c = useCanvas()
    c.savePosition('toy', 's:menu', [10, 20])
    c.savePosition('toy', 's:gone', [5, 5])
    c.savePosition('toy', 'e:close_popup', [7, 7])
    expect(Object.keys(c.positions(scn())).sort()).toEqual(['e:close_popup', 's:menu'])
    setActivePinia(createPinia())
    expect(JSON.parse(localStorage.getItem('plm.canvas.layout')!).toy['s:gone']).toBeUndefined()
  })

  it('a saved size smaller than the node can be is raised to its minimum', () => {
    localStorage.setItem(
      'plm.canvas.layout',
      JSON.stringify({ toy: { 's:menu': [0, 0, 40, 30], 's:list': [0, 0, 300, 90], 'e:close_popup': [0, 0, 60, 22] } }),
    )
    const p = useCanvas().positions(scn())
    expect(p['s:menu'].size).toEqual([150, 100])
    expect(p['s:list'].size).toEqual([300, 100])
    expect(p['e:close_popup'].size).toEqual([140, 30])
  })

  it('folds of groups the scenario no longer has are forgotten', () => {
    const c = useCanvas()
    c.setFold('toy', 'g:any', true)
    c.setFold('toy', 'g:maybe', false)
    c.setFold('other', 'g:maybe', true)
    c.keepFolds('toy', ['g:any'])
    expect(c.foldOf('toy', 'g:any')).toBe(true)
    expect(c.foldOf('toy', 'g:maybe')).toBeNull()
    expect(c.foldOf('other', 'g:maybe')).toBe(true)
    setActivePinia(createPinia())
    expect(useCanvas().foldOf('toy', 'g:maybe')).toBeNull()
  })

  it('a corrupt entry is ignored, the rest kept', () => {
    localStorage.setItem('plm.canvas.layout', JSON.stringify({ toy: { 's:menu': [1, 2], 's:list': ['x', 2], 's:result': [1, 2, -5, 3] } }))
    expect(useCanvas().positions(scn())).toEqual({ 's:menu': { pos: [1, 2] }, 's:result': { pos: [1, 2] } })
    localStorage.setItem('plm.canvas.layout', '{not json')
    setActivePinia(createPinia())
    expect(useCanvas().positions(scn())).toEqual({})
  })

  it('resetLayout forgets positions and sizes of one scenario and returns them for undo', () => {
    const c = useCanvas()
    c.savePosition('toy', 's:menu', [10, 20])
    c.savePosition('other', 's:menu', [1, 2])
    const old = c.resetLayout('toy')
    expect(old).toEqual({ 's:menu': { pos: [10, 20] } })
    expect(c.positions(scn())).toEqual({})
    c.restoreLayout('toy', old)
    expect(c.positions(scn())).toEqual({ 's:menu': { pos: [10, 20] } })
  })

  it('a fold the author chose persists; clearing it forgets it', () => {
    const c = useCanvas()
    c.setFold('toy', 'g:any', true)
    c.setFold('toy', 'g:maybe', false)
    expect(c.collapsed.has('toy:g:any')).toBe(true)
    setActivePinia(createPinia())
    const d = useCanvas()
    expect(d.foldOf('toy', 'g:any')).toBe(true)
    expect(d.foldOf('toy', 'g:maybe')).toBe(false)
    expect(d.foldOf('toy', 'g:none')).toBeNull()
    d.setFold('toy', 'g:any', null)
    expect(d.foldOf('toy', 'g:any')).toBeNull()
  })

  it('enterState opens a state from level 1 and leave goes back up', () => {
    const c = useCanvas()
    c.enterState('menu')
    expect(c.level).toEqual({ kind: 'state', id: 'menu' })
    // one level down at most: entering another state from inside is refused
    c.enterState('list')
    expect(c.level).toEqual({ kind: 'state', id: 'menu' })
    c.leave()
    expect(c.level).toEqual({ kind: 'states' })
    c.leave()
    expect(c.level).toEqual({ kind: 'states' })
  })

  it('each level keeps its own view', () => {
    const c = useCanvas()
    c.saveView({ kind: 'states' }, { offset: [1, 2], scale: 0.5 })
    c.saveView({ kind: 'state', id: 'menu' }, { offset: [3, 4], scale: 1.5 })
    expect(c.viewOf({ kind: 'states' })).toEqual({ offset: [1, 2], scale: 0.5 })
    expect(c.viewOf({ kind: 'state', id: 'menu' })).toEqual({ offset: [3, 4], scale: 1.5 })
    expect(c.viewOf({ kind: 'state', id: 'list' })).toBeNull()
  })

  it('a level keeps its view only when the author moved it: left fitted, it fits again (the demo\'s fitted flag)', () => {
    const c = useCanvas()
    c.saveView({ kind: 'states' }, { offset: [1, 2], scale: 0.5 }, true)
    c.saveView({ kind: 'state', id: 'menu' }, { offset: [3, 4], scale: 1.5 }, false)
    expect(c.viewOf({ kind: 'states' })).toEqual({ offset: [1, 2], scale: 0.5 })
    expect(c.viewOf({ kind: 'state', id: 'menu' })).toBeNull()
    // moved once and kept, then left fitted again: the old view goes
    c.saveView({ kind: 'states' }, { offset: [5, 6], scale: 1 }, false)
    expect(c.viewOf({ kind: 'states' })).toBeNull()
  })

  it('level-2 folds survive the level-1 prune of groups it no longer has', () => {
    const c = useCanvas()
    c.setFold('toy', 'l2:menu:start', true)
    c.setFold('toy', 'g:gone', true)
    c.keepFolds('toy', ['g:any'])
    expect(c.foldOf('toy', 'l2:menu:start')).toBe(true)
    expect(c.foldOf('toy', 'g:gone')).toBeNull()
  })

  it('level-2 folds of events and states the scenario no longer has are forgotten', () => {
    const c = useCanvas()
    c.setFold('toy', 'l2:menu:start', true)
    c.setFold('toy', 'l2:menu:gone', true)
    c.setFold('toy', 'l2:list:pick_row_0', false)
    c.setFold('toy', 'l2:old:x', true)
    c.keepFolds('toy', ['l2:menu:start'], 'l2:menu:')
    expect(c.foldOf('toy', 'l2:menu:start')).toBe(true)
    expect(c.foldOf('toy', 'l2:menu:gone')).toBeNull()
    expect(c.foldOf('toy', 'l2:list:pick_row_0')).toBe(false)
    c.keepStates('toy', ['menu', 'list'])
    expect(c.foldOf('toy', 'l2:old:x')).toBeNull()
    expect(c.foldOf('toy', 'l2:list:pick_row_0')).toBe(false)
  })

  it('keeps a view per level and remembers the minimap switch', () => {
    const c = useCanvas()
    c.views.states = { offset: [1, 2], scale: 0.5 }
    c.minimap = true
    setActivePinia(createPinia())
    expect(useCanvas().minimap).toBe(true)
  })

  it('level-2 offsets persist per scenario and state across a reload, and reset returns them for undo', () => {
    const c = useCanvas()
    c.saveL2Offsets('toy', 'list', { 'n:pick_row_1:actions:0': [12.4, -6], 'g:pick_row_2': [0, 0], 'g:pick_row_1': [40, 8] })
    c.saveL2Offsets('toy', 'menu', { 'g:start': [5, 5] })
    setActivePinia(createPinia())
    const d = useCanvas()
    // rounded; a zero offset is not kept
    expect(d.l2Offsets('toy', 'list')).toEqual({ 'n:pick_row_1:actions:0': [12, -6], 'g:pick_row_1': [40, 8] })
    expect(d.l2Offsets('toy', 'menu')).toEqual({ 'g:start': [5, 5] })
    expect(d.l2Offsets('other', 'list')).toEqual({})
    const old = d.resetL2Layout('toy', 'list')
    expect(old).toEqual({ 'n:pick_row_1:actions:0': [12, -6], 'g:pick_row_1': [40, 8] })
    expect(d.l2Offsets('toy', 'list')).toEqual({})
    expect(d.l2Offsets('toy', 'menu')).toEqual({ 'g:start': [5, 5] })
    d.saveL2Offsets('toy', 'list', old)
    setActivePinia(createPinia())
    expect(useCanvas().l2Offsets('toy', 'list')).toEqual(old)
  })

  it('a corrupt level-2 offset is ignored; states the scenario no longer has are forgotten', () => {
    localStorage.setItem('plm.canvas.l2layout', JSON.stringify({ toy: { list: { 'g:a': [1, 2], 'g:b': ['x', 1], 'g:c': [1e9, 0] }, gone: { 'g:a': [1, 1] } } }))
    const c = useCanvas()
    expect(c.l2Offsets('toy', 'list')).toEqual({ 'g:a': [1, 2] })
    c.keepStates('toy', ['list', 'menu'])
    setActivePinia(createPinia())
    expect(useCanvas().l2Offsets('toy', 'gone')).toEqual({})
    expect(JSON.parse(localStorage.getItem('plm.canvas.l2layout')!).toy.gone).toBeUndefined()
  })
})
