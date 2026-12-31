import { describe, expect, it } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import type { UiAct, UiRun } from '../api/contract'
import { frameOf } from './inspect'
import { alike, idleOf, lostOf, marksOn, opRects, opsOf, opTip, opWords, STAND_MS, standingOps, withStanding } from './ops'

const doc = (mode = 'live') => {
  const d = JSON.parse(JSON.stringify(toy)) as UiRun
  d.run!.mode = mode as never
  return d
}
const withActs = (acts: UiAct[]) => {
  const d = doc()
  d.run!.steps[1].acts = acts
  return d
}
const at = (d: UiRun, i: number, event?: string) => opsOf(d, d.run!.steps[i], d.run!.steps[i].rules, event)
const say = (k: string) => k
const ALL: UiAct[] = [
  { event: 'pick_row_1', index: 0, kind: 'click', at: [497, 171] },
  { event: 'pick_row_1', index: 1, kind: 'key', key: 'Enter' },
  { event: 'other', index: 0, kind: 'wheel', at: [250, 250], notches: -3 },
  { event: 'other', index: 1, kind: 'drag', at: [10, 20], to: [110, 25] },
]

describe('what a step did', () => {
  it('a run that recorded its inputs: each where it landed, in order, numbered', () => {
    const ops = at(withActs(ALL), 1)
    expect(ops.map((o) => [o.n, o.kind, o.at, o.to, o.how])).toEqual([
      [1, 'click', [497, 171], null, 'done'],
      [2, 'key', null, null, 'done'],
      [3, 'wheel', [250, 250], null, 'done'],
      [4, 'drag', [10, 20], [110, 25], 'done'],
    ])
    expect(opRects(ops)).toHaveLength(4)
  })

  it('it needs no rules: what was sent shows before they are fetched, and when the event then failed', () => {
    const d = withActs(ALL.slice(0, 1))
    expect(opsOf(d, d.run!.steps[1], null)).toHaveLength(1)
    d.run!.steps[1].rules!.forEach((r) => (r.outcome = 'blocked'))
    expect(at(d, 1)).toHaveLength(1)
  })

  it("one event's only, numbered on its own; one alone has no number", () => {
    expect(at(withActs(ALL), 1, 'other').map((o) => o.n)).toEqual([1, 2])
    expect(at(withActs(ALL.slice(0, 1)), 1)[0].n).toBe(0)
  })

  it('a node that sends two inputs gives two ops with their own keys', () => {
    const keys = at(withActs([ALL[0], ALL[0]]), 1).map((o) => o.key)
    expect(new Set(keys).size).toBe(2)
  })

  it('Observe: what the fired rule would do, at the middle of what it found, moved by the offset', () => {
    const d = doc('observe')
    expect(at(d, 1)).toMatchObject([{ kind: 'click', at: [490, 175], how: 'would', n: 0 }])
    d.scenario.states.find((s) => s.id === 'list')!.events.find((e) => e.id === 'pick_row_1')!.actions[0].params = { at: 'result.go', offset: { x: 12, y: -5 } }
    expect(at(d, 1)[0].at).toEqual([502, 170])
    d.run!.steps[1].acts = []      // it recorded that it sent nothing: still a suggestion
    expect(at(d, 1)[0].how).toBe('would')
  })

  it('a run from before inputs were recorded: worked out, and said so', () => {
    expect(at(doc(), 1)[0].how).toBe('guess')
  })

  it('a run whose mode is not known: only suggested when nothing in it ever acted', () => {
    const d = doc()
    d.run!.mode = null
    d.run!.steps.forEach((s) => Object.assign(s, { fired: [], refused: [], acts: [] }))
    expect(at(d, 1)[0].how).toBe('would')
    expect(idleOf(d, d.run!.steps[1], d.run!.steps[1].rules)).toBe(false)
    d.run!.steps[2].fired = ['ok']
    d.run!.steps[1].acts = null
    expect(at(d, 1)[0].how).toBe('guess')
  })

  it('Observe: the suggestions it recorded, placed or not by the rule', () => {
    const d = doc('observe')
    const s = d.run!.steps[1]
    s.acts = []
    s.would = ALL.slice(0, 2)
    expect(at(d, 1).map((o) => [o.kind, o.at, o.how])).toEqual([['click', [497, 171], 'would'], ['key', null, 'would']])
    expect(opsOf(d, s, null)).toHaveLength(2)               // no rules needed
    expect(idleOf(d, s, null)).toBe(false)
    s.would = []
    expect(idleOf(d, s, null)).toBe(true)
  })

  it('it acted, where is not known: said, only when an event that sends input really fired', () => {
    const lost = (d: UiRun, event?: string, index?: number) => lostOf(d, d.run!.steps[1], d.run!.steps[1].rules, event, index)
    const d = doc()
    d.run!.steps[1].fired = ['pick_row_1']
    expect(lost(d)).toBe(false)                              // its place can be worked out
    const ev = d.scenario.states.find((s) => s.id === 'list')!.events.find((e) => e.id === 'pick_row_1')!
    ev.actions[0].params = { at: 'result.hero' }             // read when the screen opened: not in the log
    ev.actions.push({ ...ev.actions[0], node: 'core.counter', params: {} })
    expect(lost(d)).toBe(true)
    expect([lost(d, 'pick_row_1'), lost(d, 'other')]).toEqual([true, false])
    expect([lost(d, 'pick_row_1', 0), lost(d, 'pick_row_1', 1)]).toEqual([true, false])
    expect(lostOf(d, d.run!.steps[1], null)).toBe(false)     // no rules yet: not known
    d.run!.steps[1].acts = []
    expect(lost(d)).toBe(false)                              // recorded
    d.run!.steps[1].acts = null
    d.run!.steps[1].fired = []
    d.run!.steps[1].refused = [['pick_row_1', 'safe mode']]
    expect(lost(d)).toBe(false)
  })

  it("a step waiting on the picture of the one that acted: that one's marks", () => {
    const d = withActs(ALL.slice(0, 2))
    const s = d.run!.steps[1]
    d.run!.steps.splice(2, 0, { ...s, seq: s.seq + 0.5, frame: null, rules: null, fired: [], acts: [] })
    const f = frameOf(d.run!.steps, [[0, d.run!.steps.length - 1, true]], 2, {})
    expect(marksOn(d, f, 2, 'list', null)).toMatchObject({ ops: [{ kind: 'click' }, { kind: 'key' }], idle: false, step: 1, pictured: true })
    expect(marksOn(d, f, 2, 'list', null, 'pick_row_1', 1).ops.map((o) => [o.kind, o.n])).toEqual([['key', 0]])
    expect(marksOn(d, f, 2, 'list', null, 'other').ops).toEqual([])
    s.state = 'menu'
    expect(marksOn(d, f, 2, 'list', null)).toMatchObject({ ops: [], pictured: false })
  })

  it('a target that was not found, or an action that sends nothing, has no mark', () => {
    const d = doc()
    const ev = d.scenario.states.find((s) => s.id === 'list')!.events.find((e) => e.id === 'pick_row_1')!
    ev.actions[0].params = { at: 'result.nope' }
    ev.actions.push({ ...ev.actions[0], node: 'core.counter', params: {} })
    expect(at(d, 1)).toEqual([])
  })

  it('nothing done is said only when it is known', () => {
    const idle = (d: UiRun, i: number, rules = d.run!.steps[i].rules) => idleOf(d, d.run!.steps[i], rules)
    expect(idle(doc(), 4)).toBe(true)
    expect(idle(doc(), 1)).toBe(false)
    expect(idle(doc(), 5, null)).toBe(false)                // no rules yet: not known
    expect(idle(withActs([]), 1, null)).toBe(true)          // recorded: it sent nothing
    const lost = doc()                                      // sent, its place not known
    lost.scenario.states.find((s) => s.id === 'list')!.events.find((e) => e.id === 'pick_row_1')!.actions[0].params = { at: 'result.nope' }
    expect(at(lost, 1)).toEqual([])
    expect(idle(lost, 1)).toBe(false)
  })

  it('in words: the action, its place, and whether it was only suggested', () => {
    const [click, key, wheel, drag] = at(withActs(ALL), 1)
    expect(opWords(key, say)).toBe('op.key Enter')
    expect(opWords(wheel, say)).toBe('op.wheel ↑3')
    expect(opTip(click, say)).toBe('op.click (497, 171)')
    expect(opTip(drag, say)).toBe('op.drag (10, 20) → (110, 25)')
    expect(opTip(at(doc('observe'), 1)[0], say)).toContain('op.wouldTip')
  })
})

describe('Observe, followed: a suggestion stays to be read', () => {
  /** three steps on one screen: the first suggests, then its rule rests */
  const resting = (outcome = 'cooling') => {
    const d = doc('observe')
    const s = d.run!.steps[1]
    const more = [0, 700, 1400].map((ms, i) => ({ ...s, seq: s.seq + i, t_ms: s.t_ms + ms, acts: [], would: i ? [] : ALL.slice(0, 2), rules: null }))
    d.run!.steps = more
    const rules = [{ ...toy.run.steps[1].rules!.find((r) => r.event_id === 'pick_row_1')!, outcome }] as never
    return { d, rules, stand: (k = 2, event?: string) => standingOps(d, k, rules, event) }
  }

  it('it stands while its rule rests, in order', () => {
    const { stand } = resting()
    expect(stand().map((o) => [o.n, o.kind, o.how])).toEqual([[1, 'click', 'would'], [2, 'key', 'would']])
    expect(stand(1)).toHaveLength(2)
    expect(stand(2, 'pick_row_1')).toHaveLength(2)
    expect(stand(2, 'other')).toEqual([])
    expect(stand(0)).toEqual([])                             // the step's own: opsOf gives it
  })

  it('it is gone once its rule is looked at again, or that is not known', () => {
    for (const o of ['blocked', 'not_reached', 'disabled', 'error']) expect(resting(o).stand()).toEqual([])
    expect(standingOps(resting().d, 2, null)).toEqual([])
  })

  it('it is gone on another screen, and after a while', () => {
    const left = resting()
    left.d.run!.steps[2].state = 'menu'
    expect(left.stand(2)).toEqual([])
    expect(left.stand(1)).toEqual([])                        // the state looked at, its screen left
    const long = resting()
    long.d.run!.steps[2].t_ms = long.d.run!.steps[0].t_ms + STAND_MS + 1
    expect(long.stand()).toEqual([])
  })

  it('a newer suggestion takes its place, and a run that acts has none', () => {
    const { d, stand } = resting()
    d.run!.steps[1].would = [{ ...ALL[0], at: [10, 10] }]
    expect(stand().map((o) => o.at)).toEqual([[10, 10]])
    d.run!.mode = 'live' as never
    expect(stand()).toEqual([])
  })

  it('on the picture: only where the step itself has none', () => {
    const { d, stand } = resting()
    const f = frameOf(d.run!.steps, [], 2, {})
    const bare = { ops: [], idle: true, lost: false, step: 2, pictured: true }
    expect(withStanding(bare, f, stand())).toMatchObject({ idle: false, ops: [{ kind: 'click' }, { kind: 'key' }] })
    const own = { ...bare, ops: stand().slice(0, 1) }
    expect(withStanding(own, f, stand())).toBe(own)
    expect(withStanding(bare, f, [])).toBe(bare)
  })

  it('the same one made again a few pixels off is the same', () => {
    const [a, b] = [resting().stand(), resting().stand()]
    b[0] = { ...b[0], at: [499, 170] }
    expect(alike(a, b)).toBe(true)
    b[0] = { ...b[0], at: [520, 170] }
    expect(alike(a, b)).toBe(false)
    expect(alike(a, a.slice(1))).toBe(false)
  })
})
