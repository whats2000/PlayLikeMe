import { describe, expect, it } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import type { FrameRange, UiRule, UiRun, UiStep } from '../api/contract'
import { boxesOf, condNeed, featured, frameOf, lastIn, pictureStep, ruleWords, waitingAt } from './inspect'

const doc = toy as unknown as UiRun
const steps = doc.run!.steps
const rulesAt = (i: number) => steps[i].rules as UiRule[]
const listEvents = Object.fromEntries(doc.scenario.states.flatMap((s) => s.events.map((e) => [e.id, e])))

const step = (seq: number, state: string | null, frame: string | null): UiStep => ({
  seq, t_ms: seq * 100, at: seq * 100, state, fired: [], refused: [], status: 'running', pause: null, frame,
  swapped: false, version: 1, rules: null, memory: {}, reads: null, identify: null, lookalikes: null,
})

describe('inspect', () => {
  it('featured opens what fired', () => {
    expect(featured(rulesAt(0), undefined)?.event_id).toBe('start')
    expect(featured(rulesAt(1), undefined)?.event_id).toBe('pick_row_1')
  })

  it('featured opens the rule nearest to firing when none fired', () => {
    const rules: UiRule[] = [
      { event_id: 'a', kind: 'screen', outcome: 'blocked', blocker: 0, conditions: [] },
      { event_id: 'b', kind: 'screen', outcome: 'blocked', blocker: 2, conditions: [] },
      { event_id: 'c', kind: 'screen', outcome: 'not_reached', blocker: null, conditions: [] },
    ]
    expect(featured(rules, undefined)?.event_id).toBe('b')
    expect(featured(rules.slice(2), undefined)).toBeNull()
  })

  it("featured follows the author's pick; null closes them all", () => {
    expect(featured(rulesAt(1), 'pick_row_0')?.event_id).toBe('pick_row_0')
    expect(featured(rulesAt(1), null)).toBeNull()
    // a pick the step does not have falls back to what fired
    expect(featured(rulesAt(1), 'start')?.event_id).toBe('pick_row_1')
    expect(featured(null, undefined)).toBeNull()
  })

  it('boxesOf takes the evidence from conditions[].region, score and bar', () => {
    const r = rulesAt(1).find((x) => x.event_id === 'pick_row_1')!
    expect(boxesOf(r)).toEqual([
      { rect: [96, 156, 32, 48], label: '1.00 / 0.85', tone: 'ok', index: 0 },
      { rect: [450, 155, 80, 40], label: '1.00 / 0.9', tone: 'ok', index: 2 },
    ])
    const blocked = rulesAt(1).find((x) => x.event_id === 'close_popup')!
    expect(boxesOf(blocked)[0].tone).toBe('unk')
    expect(boxesOf(null)).toEqual([])
  })

  it('boxesOf: four tones, a box with no score says its check in words, a node reads 3 decimals', () => {
    const c = (check: string, score: number | null) => ({ index: 0, node: 'core.x', as: null, check, value: null, score, bar: score === null ? null : 0.9, region: [0, 0, 10, 10] })
    const rule = (check: string, score: number | null = null) => ({ event_id: 'e', outcome: 'blocked', blocker: 0, conditions: [c(check, score)] }) as unknown as UiRule
    const say = (k: string) => `<${k}>`
    expect(boxesOf(rule('true'), say)[0]).toMatchObject({ tone: 'ok', label: '<check.true>' })
    expect(boxesOf(rule('false'), say)[0]).toMatchObject({ tone: 'no', label: '<check.false>' })
    expect(boxesOf(rule('not_reached'), say)[0]).toMatchObject({ tone: 'no', label: '<check.not_reached>' })
    expect(boxesOf(rule('unknown'), say)[0]).toMatchObject({ tone: 'unk', label: '<check.unknown>' })
    expect(boxesOf(rule('error'), say)[0]).toMatchObject({ tone: 'bad' })
    expect(boxesOf(rule('true', 0.91234), say, 3)[0].label).toBe('0.912 / 0.9')
  })

  it('condNeed says the value and what the condition needs', () => {
    const r = rulesAt(1).find((x) => x.event_id === 'pick_row_0')!
    const ev = listEvents.pick_row_0
    // compare reads the value the glyph read produced (as "v")
    expect(condNeed(r.conditions[1], ev.conditions[1], r, {}, [])).toEqual({ v: '12', n: '>= 50' })
    // a timer says how often it fires
    const timer = { index: 0, node: 'core.timer', as: null, check: 'false', value: 'False', score: null, bar: null, region: null } as const
    const tspec = { node: 'core.timer', params: { every_ms: 5000 }, template: null, as: null, irreversible: false }
    expect(condNeed(timer, tspec, null, {}, [])).toEqual({ v: { key: 'check.false' }, n: { key: 'cond.every', args: { t: '5.0s' } } })
    // a node it cannot say more about: nothing
    expect(condNeed(r.conditions[0], ev.conditions[0], r, {}, [])).toBeNull()
    // a flag from memory
    const flag = { index: 0, node: 'core.flag_is', as: null, check: 'false', value: 'False', score: null, bar: null, region: null } as const
    const spec = { node: 'core.flag_is', params: { name: 'done', is_set: true }, template: null, as: null, irreversible: false }
    const names = [{ key: 'f.done', name: 'done', kind: 'flag' as const, default: 0, display: null }]
    expect(condNeed(flag, spec, null, { 'f.done': 0 }, names)).toEqual({ v: { key: 'cond.unset' }, n: { key: 'cond.set' } })
  })

  it('condNeed: compare resolves its right-hand name too, verdict_is names the result and the verdict', () => {
    const cmp = { index: 0, node: 'core.compare', as: null, check: 'false', value: 'False', score: null, bar: null, region: null } as const
    const spec = { node: 'core.compare', params: { left: 'count', op: '>=', right: 'limit' }, template: null, as: null, irreversible: false }
    const names = [
      { key: 'c.count', name: 'count', kind: 'counter' as const, default: 0, display: null },
      { key: 'c.limit', name: 'limit', kind: 'counter' as const, default: 0, display: null },
    ]
    expect(condNeed(cmp, spec, null, { 'c.count': 5, 'c.limit': 3 }, names)).toEqual({ v: '5', n: '>= 3' })
    const vi = { ...cmp, node: 'core.verdict_is' }
    const vspec = { node: 'core.verdict_is', params: { result: 'result.pick', verdict: 'match' }, template: null, as: null, irreversible: false }
    expect(condNeed(vi, vspec, null, {}, [])).toEqual({ v: 'pick', n: 'match' })
  })

  it('ruleWords: blocked reads short, a missing record is pending', () => {
    expect(ruleWords({ kind: 'blocked', at: 1 })).toEqual(['verdict.blockedAt', { i: 2 }])
    expect(ruleWords({ kind: 'fired' })).toEqual(['verdict.fired', {}])
    expect(ruleWords(null)).toEqual(['l2.pending', {}])
  })

  it('lastIn finds the latest step of a state at or before i', () => {
    expect(lastIn(steps, 'menu', 7)).toBe(3)
    expect(lastIn(steps, 'list', 0)).toBe(-1)
    expect(lastIn(steps, 'list', 5)).toBe(1)
  })

  it('frameOf: kept own, earlier, cleared with the recorded frame, none', () => {
    const ss = [step(0, 'a', 'run/r/0'), step(1, 'b', 'run/r/1'), step(2, 'b', null), step(3, 'c', 'run/r/3'), step(4, 'a', null)]
    const ranges: FrameRange[] = [[0, 0, null], [1, 2, true], [3, 3, false], [4, 4, true]]
    const rec = { b: { frame: 'run/old/b', run: 'old', seq: 9 }, c: { frame: 'run/old/c', run: 'old', seq: 5 } }
    expect(frameOf(ss, ranges, 1, rec)).toEqual({ ref: 'run/r/1', state: 'kept', own: true, seq: 1, recorded: null })
    // a step without its own frame shows the nearest earlier one: not its own, so no boxes
    expect(frameOf(ss, ranges, 2, rec)).toEqual({ ref: 'run/r/1', state: 'kept', own: false, seq: 1, recorded: null })
    // cleared: the state's recorded frame stands in; the deleted file is never asked for
    expect(frameOf(ss, ranges, 3, rec)).toEqual({ ref: 'run/old/c', state: 'cleared', own: false, seq: null, recorded: rec.c })
    // never had one: no frame at all
    expect(frameOf(ss, ranges, 0, rec)).toEqual({ ref: null, state: 'none', own: false, seq: null, recorded: null })
    // no step in this state yet: the recorded frame, if any
    expect(frameOf(ss, ranges, -1, rec, 'b')).toEqual({ ref: 'run/old/b', state: 'kept', own: false, seq: null, recorded: rec.b })
    expect(frameOf(ss, ranges, -1, rec, 'z')).toEqual({ ref: null, state: 'none', own: false, seq: null, recorded: null })
  })
  it('pictureStep: the step a picture is from, within the same visit only', () => {
    const ss = [step(0, 'a', 'run/r/0'), step(1, 'b', 'run/r/1'), step(2, 'a', null), step(3, 'a', 'run/r/3'), step(4, 'a', null)]
    const ranges: FrameRange[] = [[0, 4, true]]
    const at = (k: number, sid: string | null) => pictureStep(ss, frameOf(ss, ranges, k, {}), k, sid)
    expect([at(3, 'a'), at(4, 'a'), at(2, 'a'), at(4, null)]).toEqual([3, 3, -1, -1])
    const rec = { a: { frame: 'run/old/a', run: 'old', seq: 9 } }
    expect(pictureStep(ss, frameOf(ss, ranges, -1, rec, 'a'), -1, 'a')).toBe(-1)
  })
  it('waitingAt: while steps expect, the screen the last fired event expects, its limit and the time so far', () => {
    const ss = [step(0, 'a', null), step(1, 'a', null), step(2, null, null), step(3, null, null), step(4, 'b', null)]
    ss[1].fired = ['go']
    ss[1].status = 'expecting'
    ss[2].status = 'expecting'
    ss[3].status = 'expecting'
    const expectOf = (e: string) => (e === 'go' ? { state: 'b', timeoutMs: 2000 } : null)
    expect(waitingAt(ss, 3, expectOf)).toEqual({ event: 'go', target: 'b', limit: 2000, elapsed: 200 })
    expect(waitingAt(ss, 1, expectOf)).toEqual({ event: 'go', target: 'b', limit: 2000, elapsed: 0 })
    // not expecting: no wait
    expect(waitingAt(ss, 4, expectOf)).toBeNull()
    // expecting, but nothing fired with an expectation since the wait began
    ss[1].fired = []
    expect(waitingAt(ss, 3, expectOf)).toBeNull()
  })
})

describe('the name the inspector heads a selection with', () => {
  const t = (k: string) => `<${k}>`
  it('a state or event by its id, a node by its event, a change by its number', async () => {
    const { selName } = await import('./inspect')
    expect(selName({ kind: 'state', id: 'menu' }, t)).toBe('menu')
    expect(selName({ kind: 'event', state: 'menu', id: 'start' }, t)).toBe('start')
    expect(selName({ kind: 'node', state: 'list', event: 'pick_row_1', list: 'conditions', index: 0 }, t)).toBe('pick_row_1')
    expect(selName({ kind: 'change', n: 3 }, t)).toBe('3')
  })
  it('a node of the values read every step (no event) by that group\'s name', async () => {
    const { selName } = await import('./inspect')
    expect(selName({ kind: 'node', state: 'list', event: '', list: 'perceive', index: 0 }, t)).toBe('<canvas.perceive>')
  })
})

describe('the note on the inspector\'s frame', () => {
  const t = (k: string, a?: Record<string, unknown>) => (a ? `<${k} ${JSON.stringify(a)}>` : `<${k}>`)
  it('a recorded frame says it is from the last run, which run and which step (the demo\'s src_rec)', async () => {
    const { frameNote } = await import('./inspect')
    const rec = { frame: 'run/old/f', run: 'old', seq: 4 }
    expect(frameNote({ ref: 'run/old/f', state: 'kept', own: false, seq: null, recorded: rec }, t)).toEqual({
      text: '<fv.srcRec {"r":"old","n":4}>',
      tip: '<fv.srcRecTip>',
    })
  })
  it('an earlier step\'s frame names that step; the step\'s own frame needs no note', async () => {
    const { frameNote } = await import('./inspect')
    expect(frameNote({ ref: 'a', state: 'kept', own: false, seq: 7, recorded: null }, t)).toEqual({ text: '<fv.from {"n":7}>', tip: '<fv.fromTip {"n":7}>', seq: 7 })
    expect(frameNote({ ref: 'a', state: 'kept', own: true, seq: 7, recorded: null }, t)).toBeNull()
  })
})

describe("the run's own view", () => {
  const step = (seq: number, frame: string | null, held?: string) => ({ seq, state: 'a', frame, held }) as unknown as UiStep
  it('shows what a hold saw last; a node\'s view of the same step does not', async () => {
    const { frameOf, runFrameOf } = await import('./inspect')
    // step 2 saved nothing; the hold's own line comes after it with the same number
    const steps = [step(1, 'f1'), step(2, null), step(2, null, 'h2')]
    const ranges = [[0, 2, true]] as unknown as Parameters<typeof frameOf>[1]
    for (const k of [1, 2]) {
      expect(frameOf(steps, ranges, k, {})).toMatchObject({ ref: 'f1', own: false, seq: 1 })
      expect(runFrameOf(steps, ranges, k, {})).toMatchObject({ ref: 'h2', own: true, seq: 2, state: 'kept' })
    }
    // a step with a frame of its own, and one with nothing kept, are as ever
    expect(runFrameOf(steps, ranges, 0, {})).toEqual(frameOf(steps, ranges, 0, {}))
    expect(runFrameOf(steps.slice(0, 2), ranges, 1, {})).toEqual(frameOf(steps.slice(0, 2), ranges, 1, {}))
  })
})
