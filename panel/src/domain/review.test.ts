import { describe, expect, it } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import type { DraftChange, UiScenario } from '../api/contract'
import { beforeAfter, changesOn, cornerIsSettings, ghostsIn, markOf, offCanvas, stepFrom, targetOf, tipLines } from './review'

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
  it('a new event is drawn in place on level 2 of the state that gets it (a ghost group)', () => {
    expect(targetOf(newEvt, scn)).toEqual({ level: { kind: 'state', id: 'menu' }, ref: { kind: 'event', state: 'menu', id: 'later' } })
  })
  it('an any-time event is its lane on level 1', () => {
    expect(targetOf(glob, scn)).toEqual({ level: { kind: 'states' }, ref: { kind: 'event', state: '', id: 'close_popup' } })
  })
  it('a reader of the values a state reads every step is that node, inside its state (the demo\'s perceive:<i>)', () => {
    const s2 = structuredClone(scn)
    s2.states.find((x) => x.id === 'menu')!.perceive = [{ node: 'core.read_glyphs', params: {}, template: null, as: 'hp', irreversible: false }]
    const p = ch({ scope: 'node', state: 'menu', node: { list: 'perceive', index: 0, type: 'core.read_glyphs', as: 'hp' } })
    const ref = { kind: 'node', state: 'menu', event: '', list: 'perceive', index: 0 } as const
    expect(targetOf(p, s2)).toEqual({ level: { kind: 'state', id: 'menu' }, ref })
    expect(changesOn(ref, [identify, p])).toEqual([1])
    // one the scenario does not have (yet): the state
    expect(targetOf(ch({ ...p, node: { ...p.node!, index: 3 } }), s2)).toEqual({ level: { kind: 'states' }, ref: { kind: 'state', id: 'menu' } })
  })
  it('a scenario setting has no node: the level stays and nothing is selected', () => {
    expect(targetOf(setting, scn)).toEqual({ level: null, ref: null })
    expect(offCanvas([identify, setting, ch({ scope: 'template', lane: null })])).toEqual([1, 2])
    // a file of the scenario's own code is on no node: the corner's other changes, not its settings
    const file = ch({ scope: 'code', kind: 'new', lane: null, path: 'nodes/next_move.py' })
    expect(offCanvas([identify, file])).toEqual([1])
    expect(cornerIsSettings([1], [identify, file])).toBe(false)
    expect(targetOf(file, scn)).toEqual({ level: null, ref: null })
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
  it('on level 2 an event carries only its own changes: its nodes carry theirs, drawn once', () => {
    expect(changesOn({ kind: 'event', state: 'menu', id: 'start' }, all, true)).toEqual([2])
    expect(changesOn({ kind: 'event', state: 'menu', id: 'close_popup' }, all, true)).toEqual([4])
    expect(changesOn({ kind: 'node', state: 'menu', event: 'start', list: 'conditions', index: 0 }, all, true)).toEqual([1])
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

describe('template changes and removals', () => {
  const tpl = ch({
    scope: 'template', lane: null, path: 'templates/start.png',
    uses: [
      { path: 'states.menu.events.start.conditions[0]', lane: 'state', state: 'menu', event: 'start', node: { list: 'conditions', index: 0, type: 'core.match', as: 'b' } },
      { path: 'states.menu.identify[0]', lane: 'state', state: 'menu', event: null, node: { list: 'identify', index: 0, type: 'core.match', as: null } },
    ],
  })
  const unused = ch({ scope: 'template', lane: null, path: 'templates/none.png', uses: [] })
  it('a template change is found through the nodes that read it: it goes to the first, and each carries it', () => {
    expect(targetOf(tpl, scn)).toEqual({
      level: { kind: 'state', id: 'menu' },
      ref: { kind: 'node', state: 'menu', event: 'start', list: 'conditions', index: 0 },
    })
    const cs = [tpl, unused]
    expect(changesOn({ kind: 'node', state: 'menu', event: 'start', list: 'conditions', index: 0 }, cs, true)).toEqual([0])
    expect(changesOn({ kind: 'state', id: 'menu' }, cs)).toEqual([0])
    expect(changesOn({ kind: 'event', state: 'menu', id: 'start' }, cs)).toEqual([0])
    // only a template nothing reads is left to the corner mark
    expect(offCanvas(cs)).toEqual([1])
    // and so is a file of the scenario's own code, through the nodes it makes
    const file = ch({ ...tpl, scope: 'code', path: 'nodes/next_move.py' })
    expect(targetOf(file, scn)).toEqual(targetOf(tpl, scn))
    expect(changesOn({ kind: 'state', id: 'menu' }, [file])).toEqual([0])
    expect(offCanvas([file])).toEqual([])
  })
  it('what has no place on the live canvas goes to the corner: a new state, a new any-time event', () => {
    const newState = ch({ scope: 'state', kind: 'new', state: 'fresh' })
    const newGlobal = ch({ scope: 'event', kind: 'new', lane: 'global', event: 'fresh' })
    expect(offCanvas([identify, newState, newGlobal, setting])).toEqual([1, 2, 3])
  })
  it('a mark whose changes all remove something says so', () => {
    const gone = ch({ scope: 'event', kind: 'removed', state: 'menu', event: 'start' })
    expect(markOf([0], [gone])).toBe('removed')
    expect(markOf([0, 1], [gone, evt])).toBe('changed')
  })
})

describe('ghosts of new events on level 2', () => {
  it('a state gets one ghost per event the draft adds to it, in order', () => {
    const more = ch({ scope: 'event', kind: 'new', state: 'menu', event: 'later2' })
    const cs = [identify, newEvt, glob, more, ch({ scope: 'event', kind: 'new', state: 'list', event: 'x' })]
    expect(ghostsIn('menu', cs)).toEqual([1, 3])
    expect(ghostsIn('result', cs)).toEqual([])
  })
})

describe('stepping through the changes', () => {
  it('before the first change, next starts at the first and previous at the last', () => {
    expect(stepFrom(-1, 3, 1)).toEqual({ to: 0, past: null })
    expect(stepFrom(-1, 3, -1)).toEqual({ to: 2, past: null })
  })
  it('inside the list it moves by one', () => {
    expect(stepFrom(0, 3, 1)).toEqual({ to: 1, past: null })
    expect(stepFrom(2, 3, -1)).toEqual({ to: 1, past: null })
  })
  it('past either end it comes round and says which end it passed', () => {
    expect(stepFrom(2, 3, 1)).toEqual({ to: 0, past: 'end' })
    expect(stepFrom(0, 3, -1)).toEqual({ to: 2, past: 'start' })
  })
  it('a single change has nowhere to go once shown; no changes, nothing', () => {
    expect(stepFrom(0, 1, 1)).toEqual({ to: 0, past: 'only' })
    expect(stepFrom(-1, 1, 1)).toEqual({ to: 0, past: null })
    expect(stepFrom(-1, 0, 1)).toBeNull()
  })
})

describe('a change in words, before and after', () => {
  const bar = ch({ fields: [{ name: 'threshold', label: 'Bar', before: 0.8, after: 0.9 }], summary: { key: '', args: {}, text: 'Bar raised', consequence: null } })
  const both = ch({ fields: [{ name: 'a', label: 'A', before: null, after: { x: 1 } }, { name: 'b', label: 'B', before: 'p', after: 'q' }] })
  const said = ch({ kind: 'new', summary: { key: '', args: {}, text: 'A new event', consequence: null } })
  it('each changed field: its label, what it was and what it becomes (nothing: the word given)', () => {
    expect(beforeAfter([bar], '(none)')).toEqual([{ label: 'Bar', before: '0.8', after: '0.9' }])
    expect(beforeAfter([both], '(none)')).toEqual([
      { label: 'A', before: '(none)', after: '{"x":1}' },
      { label: 'B', before: 'p', after: 'q' },
    ])
    expect(beforeAfter([said], '(none)')).toEqual([])
  })
  it('the lines of a mark tip: a field as before → after, a change with no fields as its sentence', () => {
    expect(tipLines([bar, said], '(none)')).toEqual(['· Bar: 0.8 → 0.9', '· A new event'])
  })
})
