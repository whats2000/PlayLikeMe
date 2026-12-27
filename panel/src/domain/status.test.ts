import { describe, expect, it } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import type { UiRun, UiRunInfo, UiStep } from '../api/contract'
import { statusOf, statusOfEntry, waitBegan, type StatusInput } from './status'
import { statusWords } from './statusWords'

const doc = structuredClone(toy) as unknown as UiRun
const scenario = doc.scenario
const baseRun = doc.run as UiRunInfo

const step = (over: Partial<UiStep> = {}): UiStep => ({ ...baseRun.steps[0]!, ...over })
const run = (over: Partial<UiRunInfo> = {}): UiRunInfo => ({ ...baseRun, ...over })
const input = (over: Partial<StatusInput> = {}): StatusInput => ({
  entry: null,
  run: run({ status: 'running', reason: null, kind: 'live' }),
  lastStep: step({ status: 'running', state: 'menu' }),
  scenario,
  now: 0,
  stepAt: 0,
  ...over,
})

describe('statusOf', () => {
  it('expecting step is waiting with target and limit', () => {
    const s = statusOf(input({ lastStep: step({ status: 'expecting', state: 'menu', fired: ['start'] }), now: 500, stepAt: 0 }))
    expect(s.kind).toBe('waiting')
    expect(s.wait).toEqual({ state: 'list', elapsedMs: 500, limitMs: 2000 })
  })

  it('past the limit is failed with reason', () => {
    const s = statusOf(input({ lastStep: step({ status: 'expecting', fired: ['start'] }), now: 2600, stepAt: 0 }))
    expect(s.kind).toBe('failed')
    expect(s.reason).toBeTruthy()
    expect(s.wait).toEqual({ state: 'list', elapsedMs: 2000, limitMs: 2000 })
  })

  it('a past-limit wait with on_timeout continue is running: the daemon carries on', () => {
    const sc = structuredClone(scenario)
    sc.states[0]!.events.find((e) => e.id === 'start')!.expect!.on_timeout = 'continue'
    const s = statusOf(input({ scenario: sc, lastStep: step({ status: 'expecting', state: 'menu', fired: ['start'] }), now: 2600, stepAt: 0 }))
    expect(s).toMatchObject({ kind: 'running', reason: 'menu' })
    expect(statusOf(input({ scenario: sc, lastStep: step({ status: 'expecting', fired: ['start'] }), now: 1500, stepAt: 0 })).kind).toBe('waiting')
  })

  it('a past-limit wait with on_timeout pause is failed', () => {
    const s = statusOf(input({ lastStep: step({ status: 'expecting', fired: ['start'] }), now: 2600, stepAt: 0 }))
    expect(scenario.states.flatMap((x) => x.events).find((e) => e.id === 'start')!.expect!.on_timeout).toBe('pause')
    expect(s.kind).toBe('failed')
  })

  it('the last fired event with an expect wins, as in the daemon', () => {
    const s = statusOf(input({ lastStep: step({ status: 'expecting', fired: ['start', 'ok'] }), now: 100, stepAt: 0 }))
    expect(s.wait?.state).toBe('menu')
  })

  it('stopped carries the logged reason', () => {
    const s = statusOf(input({ run: run({ status: 'stopped', reason: 'stopped by the author' }) }))
    expect(s).toMatchObject({ kind: 'stopped', reason: 'stopped by the author' })
  })

  it('no run is idle', () => {
    expect(statusOf(input({ run: null, lastStep: null })).kind).toBe('idle')
  })

  it('error is failed with the run reason', () => {
    expect(statusOf(input({ run: run({ status: 'error', reason: 'boom' }) }))).toMatchObject({ kind: 'failed', reason: 'boom' })
  })

  it('held and yielded are held; paused takes the step pause reason', () => {
    expect(statusOf(input({ run: run({ status: 'held', reason: 'by the author' }) }))).toMatchObject({ kind: 'held', reason: 'by the author' })
    expect(statusOf(input({ run: run({ status: 'yielded' }) })).kind).toBe('held')
    const p = statusOf(input({
      run: run({ status: 'paused', reason: 'run reason' }),
      lastStep: step({ status: 'paused', pause: { kind: 'unknown_state', reason: 'no state matched' } }),
    }))
    expect(p).toMatchObject({ kind: 'paused', reason: 'no state matched' })
  })

  it('a waiting run keeps the reasons the daemon sent in every language', () => {
    const reasons = { en: 'a', 'zh-TW': 'b', 'zh-CN': 'c', ja: 'd' }
    expect(statusOf(input({ run: run({ status: 'yielded', reason: 'a', reasons }) }))).toMatchObject({ kind: 'held', reason: 'a', reasons })
    const p = statusOf(input({
      run: run({ status: 'paused', reason: 'a', reasons }),
      lastStep: step({ status: 'paused', pause: { kind: 'unknown_state', reason: 'a' } }),
    }))
    expect(p).toMatchObject({ kind: 'paused', reason: 'a', reasons })
    expect(statusOf(input({ run: run({ status: 'held', reason: null }) }))).not.toHaveProperty('reasons')
    const entry = { id: 'toy', run: 'r', run_status: 'yielded', reason: 'a', reasons } as never
    expect(statusOfEntry(entry)).toMatchObject({ kind: 'held', yielded: true, reasons })
  })

  it('Observe with the game out of view still runs, and says why', () => {
    const said = { reason: 'The game is out of sight.', reasons: { 'zh-TW': '最小化了' } }
    const s = statusOf(input({ run: run({ status: 'running', kind: 'live', mode: 'observe', ...said }) }))
    expect(s).toMatchObject({ kind: 'running', outOfView: true, ...said })
    expect(statusWords(s, (k) => k, 'zh-TW')).toEqual({ tx: 'status.running', why: 'status.outOfView', raw: '最小化了' })
    expect(statusWords(s, (k) => k).raw).toBe(said.reason)
  })

  it('running names the state; a run with no step yet is starting', () => {
    expect(statusOf(input())).toMatchObject({ kind: 'running', reason: 'menu' })
    expect(statusOf(input({ lastStep: null })).kind).toBe('starting')
    expect(statusOf(input({ run: null, lastStep: null, entry: { run: 'toy-0003', run_status: 'running' } as never })).kind).toBe('starting')
  })

  it('an expecting step whose event has no expect is just running', () => {
    expect(statusOf(input({ lastStep: step({ status: 'expecting', fired: [] }) })).kind).toBe('running')
  })
})

describe('waitBegan', () => {
  const at = (seq: number, status: UiStep['status'], fired: string[] = []) => step({ seq, t_ms: seq * 100, status, fired })
  it('finds the step that fired the event, behind later expecting steps', () => {
    const steps = [at(0, 'running'), at(1, 'expecting', ['start']), at(2, 'expecting'), at(3, 'expecting')]
    expect(waitBegan(steps)?.seq).toBe(1)
  })
  it('is null when the newest step is not expecting, or none fired', () => {
    expect(waitBegan([at(0, 'expecting', ['start']), at(1, 'running')])).toBeNull()
    expect(waitBegan([at(0, 'running'), at(1, 'expecting')])).toBeNull()
    expect(waitBegan([])).toBeNull()
  })
})
