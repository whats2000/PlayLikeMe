import { describe, expect, it } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import type { DraftChange, UiScenario } from '../api/contract'
import { changesOn, markOf, offCanvas, targetOf } from './review'

const scn = toy.scenario as unknown as UiScenario

/** a change with only the fields that place it */
function ch(p: Partial<DraftChange>): DraftChange {
  return {
    n: 1, kind: 'changed', scope: 'node', lane: 'state', state: null, event: null, node: null, path: '', place: '',
    fields: [], summary: { key: '', args: {}, text: '', consequence: null }, raw: { path: '', lines: [], truncated: false },
    files: [], uses: [], glyph: '', hits: null, ...p,
  }
}

const identify = ch({ scope: 'node', state: 'menu', node: { list: 'identify', index: 0, type: 'core.match', as: null } })
const cond = ch({ scope: 'node', state: 'menu', event: 'start', node: { list: 'conditions', index: 0, type: 'core.match', as: 'b' } })
const evt = ch({ scope: 'event', state: 'menu', event: 'start' })
const newEvt = ch({ scope: 'event', kind: 'new', state: 'menu', event: 'later' })
const glob = ch({ scope: 'event', lane: 'global', event: 'close_popup' })
const setting = ch({ scope: 'scenario', lane: null })

describe('where a change is shown', () => {
  it('a state setting (its recognition) is the state node on level 1', () => {
    expect(targetOf(identify, scn)).toEqual({ level: { kind: 'states' }, ref: { kind: 'state', id: 'menu' } })
  })
  it('a node of an event is that node, inside its state', () => {
    expect(targetOf(cond, scn)).toEqual({
      level: { kind: 'state', id: 'menu' },
      ref: { kind: 'node', state: 'menu', event: 'start', list: 'conditions', index: 0 },
    })
  })
  it('an event of a state is its group, inside the state', () => {
    expect(targetOf(evt, scn)).toEqual({ level: { kind: 'state', id: 'menu' }, ref: { kind: 'event', state: 'menu', id: 'start' } })
  })
  it('a new event is not on the canvas yet: the state that gets it', () => {
    expect(targetOf(newEvt, scn)).toEqual({ level: { kind: 'states' }, ref: { kind: 'state', id: 'menu' } })
  })
  it('an any-time event is its lane on level 1', () => {
    expect(targetOf(glob, scn)).toEqual({ level: { kind: 'states' }, ref: { kind: 'event', state: '', id: 'close_popup' } })
  })
  it('a scenario setting has no node: the level stays and nothing is selected', () => {
    expect(targetOf(setting, scn)).toEqual({ level: null, ref: null })
    expect(offCanvas([identify, setting, ch({ scope: 'template', lane: null })])).toEqual([1, 2])
  })
})

describe('the marks on the canvas', () => {
  const all = [identify, cond, evt, newEvt, glob, setting]
  it('a state node carries every change inside it', () => {
    expect(changesOn({ kind: 'state', id: 'menu' }, all)).toEqual([0, 1, 2, 3])
    expect(changesOn({ kind: 'state', id: 'list' }, all)).toEqual([])
  })
  it('an event carries its own changes and its nodes', () => {
    expect(changesOn({ kind: 'event', state: 'menu', id: 'start' }, all)).toEqual([1, 2])
    expect(changesOn({ kind: 'event', state: '', id: 'close_popup' }, all)).toEqual([4])
    // a global event drawn inside a state's level 2 is the same event
    expect(changesOn({ kind: 'event', state: 'menu', id: 'close_popup' }, all)).toEqual([4])
  })
  it('a node carries only its own', () => {
    expect(changesOn({ kind: 'node', state: 'menu', event: 'start', list: 'conditions', index: 0 }, all)).toEqual([1])
    expect(changesOn({ kind: 'node', state: 'menu', event: 'start', list: 'actions', index: 0 }, all)).toEqual([])
  })
  it('the mark says new only when every change there is new', () => {
    expect(markOf([3], all)).toBe('new')
    expect(markOf([0, 3], all)).toBe('changed')
    expect(markOf([], all)).toBeNull()
  })
})
