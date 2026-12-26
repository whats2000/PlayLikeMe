// What happened to an event at one step, from the engine's decision record (`rules[]`).
import type { Outcome, UiEvent, UiRule } from '../api/contract'

export interface Verdict {
  kind: Outcome
  /** the index of the condition that stopped a blocked event */
  at?: number
}

/** The verdict of `event` from its rule at a step. An event with no rule there was not reached,
 * or is switched off. */
export function verdictOf(rule: UiRule | undefined, event: UiEvent): Verdict {
  if (!rule) return { kind: event.enabled ? 'not_reached' : 'disabled' }
  if (rule.outcome === 'blocked' && rule.blocker !== null && rule.blocker !== undefined) return { kind: 'blocked', at: rule.blocker }
  return { kind: rule.outcome }
}

/** The i18n key and arguments that name a verdict (`verdict.blocked`: "blocked at condition N",
 * counted from 1). */
export function verdictWords(v: Verdict | null): [string, Record<string, unknown>] {
  if (!v) return ['verdict.none', {}]
  if (v.kind === 'blocked') return v.at !== undefined ? ['verdict.blocked', { i: v.at + 1 }] : ['verdict.blockedAny', {}]
  return [`verdict.${v.kind}`, {}]
}
