// A hand-written runtime check of the UI data contract (docs/ui-data-contract.md): it walks the
// fields the contract's table lists and names the first one that is missing or mistyped.
import type { OddAnswer, Overview, StepsAnswer, UiRun } from './contract'

export class ContractError extends Error {
  readonly path: string
  constructor(path: string, expected: string) {
    super(`${path || 'document'}: expected ${expected}`)
    this.name = 'ContractError'
    this.path = path
  }
}

type Check = (v: unknown, path: string) => void

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const str: Check = (v, p) => { if (typeof v !== 'string') throw new ContractError(p, 'a string') }
const bool: Check = (v, p) => { if (typeof v !== 'boolean') throw new ContractError(p, 'a boolean') }
const num: Check = (v, p) => { if (typeof v !== 'number' || !Number.isFinite(v)) throw new ContractError(p, 'a number') }
const int: Check = (v, p) => { if (!Number.isInteger(v)) throw new ContractError(p, 'an integer') }
const nul: Check = (v, p) => { if (v !== null) throw new ContractError(p, 'null (a documented gap)') }
const any: Check = () => {}
const oneOf = (...values: string[]): Check => (v, p) => {
  if (typeof v !== 'string' || !values.includes(v)) throw new ContractError(p, `one of ${values.join(', ')}`)
}
const orNull = (c: Check): Check => (v, p) => { if (v !== null) c(v, p) }

const obj = (shape: Record<string, Check>): Check => (v, p) => {
  if (!isObj(v)) throw new ContractError(p, 'an object')
  for (const [k, check] of Object.entries(shape)) {
    const path = p ? `${p}.${k}` : k
    if (!(k in v)) throw new ContractError(path, 'a field that is present')
    check(v[k], path)
  }
}
const list = (item: Check): Check => (v, p) => {
  if (!Array.isArray(v)) throw new ContractError(p, 'a list')
  v.forEach((x, i) => item(x, `${p}[${i}]`))
}
const map = (value: Check): Check => (v, p) => {
  if (!isObj(v)) throw new ContractError(p, 'a map')
  for (const [k, x] of Object.entries(v)) value(x, p ? `${p}.${k}` : k)
}
const tuple = (...items: Check[]): Check => (v, p) => {
  if (!Array.isArray(v) || v.length !== items.length) throw new ContractError(p, `a list of ${items.length}`)
  items.forEach((c, i) => c(v[i], `${p}[${i}]`))
}

const node = obj({ node: str, params: map(any), template: orNull(str), as: orNull(str), irreversible: bool })
const event = obj({
  id: str, title: nul, type: oneOf('screen', 'trigger'), operator: oneOf('and', 'or'),
  enabled: bool, cooldown_ms: int, conditions: list(node), actions: list(node),
  expect: orNull(obj({ state: str, timeout_ms: int, on_timeout: oneOf('pause', 'continue') })),
})
const state = obj({ id: str, title: nul, sketch: nul, identify: list(node), perceive: list(node), events: list(event) })

const scenario = obj({
  id: str, name: str, ref: str, version: orNull(int), viewport: tuple(int, int),
  states: list(state), global_events: list(event), on_unknown: list(event),
  edges: list(obj({ from: str, event: str, to: str })),
  counters: list(obj({ name: str, default: num })),
  flags: list(obj({ name: str, default: bool })),
  collections: list(obj({ name: str })),
})

const status = oneOf('running', 'expecting', 'paused', 'yielded', 'held', 'stopped')
const condition = obj({
  index: int, node: str, as: orNull(str), check: oneOf('true', 'false', 'unknown', 'not_reached'),
  value: orNull(str), score: orNull(num), bar: orNull(num), region: orNull(tuple(num, num, num, num)),
})
const rule = obj({
  event_id: str, kind: oneOf('screen', 'trigger'),
  outcome: oneOf('fired', 'blocked', 'not_reached', 'cooling', 'disabled', 'error'),
  blocker: orNull(int), conditions: list(condition),
})
const step = obj({
  seq: int, t_ms: num, at: num, state: orNull(str), fired: list(str), refused: list(tuple(str, str)),
  status, pause: orNull(obj({ kind: str, reason: str })), frame: orNull(str), swapped: bool,
  version: orNull(int), rules: orNull(list(rule)), memory: map(num), reads: nul, identify: nul, lookalikes: nul,
})

const stretch = obj({ from: orNull(num), to: orNull(num), whole: bool })
const before = obj({ dwell_ms: map(num), unknown_ms: num, waiting_ms: num, fired: map(map(num)) })
const ranges = list(tuple(int, int, orNull(bool)))

const run = obj({
  id: str, scenario: str, kind: orNull(oneOf('replay', 'live')), mode: orNull(oneOf('observe', 'safe', 'live')),
  clock: orNull(oneOf('synthetic', 'engine')), wall_start: orNull(num), wall_end: orNull(num), wall_estimated: bool,
  steps_total: int, stretch, before, moves: map(map(num)), landed: map(list(str)), start_ms: orNull(num), end_ms: orNull(num),
  duration_ms: num, status: orNull(oneOf('running', 'held', 'yielded', 'paused', 'stopped', 'error')),
  reason: orNull(str),
  frame_ranges: ranges,
  steps: list(step), dwell_ms: map(num), unknown_ms: num, waiting_ms: num,
  incidents: list(obj({ id: str, seq: int, at: orNull(num), near: orNull(str), back: orNull(int), kind: str, reason: str, mode: orNull(str), recovered: bool })),
})

const versions = obj({
  live: int, going_live: orNull(int), pinned: orNull(int), pending: int,
  history: list(obj({
    n: int, author: obj({ kind: oneOf('author', 'agent'), name: str }),
    reason: str, draft: orNull(int), at: orNull(str),
  })),
})

const uiRun = obj({
  scenario, run: orNull(run), runs: list(str), versions,
  memory_names: list(obj({ key: str, name: str, kind: oneOf('counter', 'flag', 'collection'), default: num, display: nul })),
})

/** `x` as a `UiRun`, or a `ContractError` naming the first bad path (`run.frame_ranges`, `run.steps[3].seq`). */
export function parseUiRun(x: unknown): UiRun {
  uiRun(x, '')
  return x as UiRun
}

const stepsAnswer = obj({
  stretch: orNull(stretch), before: orNull(before), steps: list(step), frame_ranges: ranges,
  more: bool, steps_total: int, wall_end: num,
})
export function parseSteps(x: unknown): StepsAnswer {
  stepsAnswer(x, '')
  return x as StepsAnswer
}

const oddAnswer = obj({ steps: list(step), next: orNull(int) })
export function parseOdd(x: unknown): OddAnswer {
  oddAnswer(x, '')
  return x as OddAnswer
}

const overview = obj({
  buckets: list(obj({ t: num, steps: int, acts: int, refused: int, warns: int, errors: int, shed: int })),
  events: list(obj({ seq: int, at: num, level: oneOf('warn', 'error'), kind: str, back: orNull(int) })),
})
export function parseOverview(x: unknown): Overview {
  overview(x, '')
  return x as Overview
}
