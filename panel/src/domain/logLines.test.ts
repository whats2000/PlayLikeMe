import { describe, expect, it } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import type { UiRun, UiStep } from '../api/contract'
import { appendStep, buildLines, endLine, sectionize, type LogLine } from './logLines'

const doc = () => structuredClone(toy) as unknown as UiRun

function step(seq: number, state: string | null, extra: Partial<UiStep> = {}): UiStep {
  return {
    seq,
    t_ms: seq * 100,
    at: seq * 100,
    state,
    fired: [],
    refused: [],
    status: 'running',
    pause: null,
    frame: null,
    swapped: false,
    version: null,
    rules: null,
    memory: {},
    reads: null,
    identify: null,
    lookalikes: null,
    ...extra,
  }
}

function linesOf(steps: UiStep[]): LogLine[] {
  const out: LogLine[] = []
  steps.forEach((s, i) => appendStep(out, s, i))
  return out
}

const all = () => true

describe('buildLines', () => {
  it('the toy run: entries, the unknown screen, the pause and the end', () => {
    const lines = buildLines(doc())
    expect(lines.map((l) => [l.kind, l.key, l.level, l.i])).toEqual([
      ['enter', 'log.enter', 'info', 0],
      ['enter', 'log.enter', 'info', 1],
      ['enter', 'log.enter', 'info', 2],
      ['enter', 'log.enter', 'info', 3],
      ['unknown', 'log.unknown', 'warn', 4],
      ['pause', 'log.pause', 'error', 6],
      ['stop', 'log.end', 'info', 7],
    ])
    expect(lines[1].args).toEqual({ s: 'list' })
  })

  it('a running run writes no end line', () => {
    const d = doc()
    d.run!.status = 'running'
    expect(endLine(d.run)).toBeNull()
    expect(buildLines(d).at(-1)!.kind).toBe('pause')
  })

  it('fired, refused and swapped steps write their lines; a wait names the expected screen', () => {
    const lines: LogLine[] = []
    const steps = [
      step(1, 'menu', { fired: ['start'] }),
      step(2, null, { status: 'expecting' }),
      step(3, null, { status: 'expecting' }),
      step(4, 'list', { refused: [['pick', 'cooling']], swapped: true, version: 3 }),
    ]
    steps.forEach((s, i) => appendStep(lines, s, i, (e) => (e === 'start' ? { state: 'list', timeoutMs: 6000 } : null)))
    expect(lines.map((l) => [l.kind, l.key, l.args])).toEqual([
      ['enter', 'log.enter', { s: 'menu' }],
      ['fire', 'log.fire', { e: 'start' }],
      // waiting since the event fired (step 1 at 100 ms, step 2 at 200 ms), against its limit
      ['wait', 'log.waitFor', { s: 'list', e: 100, l: 6000 }],
      ['enter', 'log.enter', { s: 'list' }],
      ['refuse', 'log.refuse', { e: 'pick', why: 'cooling' }],
      ['swap', 'log.swap', { n: 3 }],
    ])
  })

  it('an unknown screen that turns into a wait writes the wait; a wait that ends unknown writes the unknown', () => {
    const lines: LogLine[] = []
    const steps = [
      step(1, 'menu', { fired: ['go'] }),
      step(2, null),
      step(3, null, { status: 'expecting' }),
      step(4, null, { status: 'expecting', fired: ['tap'] }),
      step(5, null, { status: 'expecting' }),
      step(6, null),
    ]
    steps.forEach((s, i) => appendStep(lines, s, i))
    // with no event naming where it leads, a step between screens is an unknown screen
    expect(lines.map((l) => [l.kind, l.key, l.i])).toEqual([
      ['enter', 'log.enter', 0],
      ['fire', 'log.fire', 0],
      ['unknown', 'log.unknown', 1],
      ['fire', 'log.fire', 3],
    ])
  })

  it('a held, paused or yielded step on no screen writes no unknown line; coming back writes the entry again', () => {
    const lines = linesOf([step(1, 'menu'), step(2, null, { status: 'held' }), step(3, null, { status: 'paused' }), step(4, 'menu')])
    expect(lines.map((l) => [l.kind, l.key, l.i])).toEqual([
      ['enter', 'log.enter', 0],
      ['enter', 'log.enter', 3],
    ])
  })

  it('the end line says a known reason in words, an English one as "in the tip" with the raw text kept', () => {
    const d = doc()
    d.run!.status = 'stopped'
    d.run!.reason = 'stopped by the user'
    expect(endLine(d.run)).toMatchObject({ key: 'log.end', args: { s: 'stopped', w: 'status.reasonUser' } })
    d.run!.reason = 'restart'
    expect(endLine(d.run)).toMatchObject({ key: 'log.end', args: { s: 'stopped', w: 'status.reasonRestart' } })
    d.run!.reason = 'the frame source closed'
    expect(endLine(d.run)).toMatchObject({ key: 'log.end', args: { s: 'stopped', w: 'status.whyMore' }, raw: 'the frame source closed' })
  })

  it('appendStep grows the list without touching earlier lines', () => {
    const lines = linesOf([step(1, 'menu'), step(2, 'list')])
    const before = [...lines]
    appendStep(lines, step(3, 'list', { fired: ['go'] }), 2)
    expect(lines.slice(0, before.length)).toEqual(before)
    lines.slice(0, before.length).forEach((l, k) => expect(l).toBe(before[k]))
    expect(lines.at(-1)).toMatchObject({ kind: 'fire', i: 2, seq: 3 })
  })
})

describe('sectionize', () => {
  it('sections open on each state entry', () => {
    const lines = linesOf([
      step(1, 'menu', { fired: ['a'] }),
      step(2, 'menu', { fired: ['b'] }),
      step(3, 'list', { refused: [['c', 'why']] }),
      step(4, null),
      step(5, null, { fired: ['d'] }),
    ])
    // an unknown screen is a warning row inside the section it came from
    const rows = sectionize(lines, all)
    expect(rows.map((r) => (r.type === 'head' ? `H:${r.line.key}:${r.line.args.s ?? ''}` : `L:${r.line.args.e}`))).toEqual([
      'H:log.enter:menu',
      'L:a',
      'L:b',
      'H:log.enter:list',
      'L:c',
      'L:undefined',
      'L:d',
    ])
    const heads = rows.filter((r) => r.type === 'head')
    // the header counts its own line; dwell runs to the next section, the last one to the last line
    expect(heads.map((h) => [h.section, h.count, h.matched, h.dwellMs, h.warns])).toEqual([
      [0, 3, 3, 200, 0],
      [1, 4, 4, 200, 2],
    ])
  })

  it('consecutive equal lines merge with a count', () => {
    const lines = linesOf([
      step(1, 'menu', { fired: ['scan'] }),
      step(2, 'menu', { fired: ['scan'] }),
      step(3, 'menu', { fired: ['scan', 'tap'] }),
      step(4, 'menu', { fired: ['scan'] }),
      step(5, 'list', { fired: ['scan'] }),
    ])
    const rows = sectionize(lines, all)
    expect(rows.map((r) => (r.type === 'head' ? 'H' : `${r.line.args.e}x${r.times}`))).toEqual(['H', 'scanx3', 'tapx1', 'scanx1', 'H', 'scanx1'])
    // the merged row stands on its first line
    const first = rows[1]
    expect(first.type === 'line' && first.line.i).toBe(0)
  })

  it('while filtering only visible lines show, under their headers, and only matching runs merge', () => {
    const lines = linesOf([
      step(1, 'menu', { fired: ['scan'] }),
      step(2, 'menu', { fired: ['tap'] }),
      step(3, 'menu', { fired: ['scan'] }),
      step(4, 'list', { fired: ['tap'] }),
    ])
    const rows = sectionize(lines, (l) => l.args.e === 'scan')
    expect(rows.map((r) => (r.type === 'head' ? `H${r.matched}/${r.count}` : `${r.line.args.e}x${r.times}`))).toEqual([
      'H2/4',
      'scanx1',
      'scanx1',
    ])
  })
})
