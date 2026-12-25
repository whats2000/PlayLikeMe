import { describe, expect, it } from 'vitest'
import type { UiEvent, UiRule } from '../api/contract'
import { verdictOf } from './verdict'

const ev = (over: Partial<UiEvent> = {}): UiEvent => ({
  id: 'go',
  title: null,
  type: 'screen',
  operator: 'and',
  enabled: true,
  cooldown_ms: 0,
  conditions: [],
  actions: [],
  expect: null,
  ...over,
})
const rule = (over: Partial<UiRule>): UiRule => ({ event_id: 'go', kind: 'screen', outcome: 'fired', blocker: null, conditions: [], ...over })

describe('verdictOf', () => {
  it('verdictOf blocked at condition index', () => {
    expect(verdictOf(rule({ outcome: 'blocked', blocker: 1 }), ev())).toEqual({ kind: 'blocked', at: 1 })
  })

  it('names every outcome the engine records', () => {
    for (const k of ['fired', 'not_reached', 'cooling', 'disabled', 'error'] as const)
      expect(verdictOf(rule({ outcome: k }), ev())).toEqual({ kind: k })
  })

  it('a blocked rule without a blocker index has no `at`', () => {
    expect(verdictOf(rule({ outcome: 'blocked', blocker: null }), ev())).toEqual({ kind: 'blocked' })
  })

  it('an event with no rule at the step was not reached, or is disabled', () => {
    expect(verdictOf(undefined, ev())).toEqual({ kind: 'not_reached' })
    expect(verdictOf(undefined, ev({ enabled: false }))).toEqual({ kind: 'disabled' })
  })
})
