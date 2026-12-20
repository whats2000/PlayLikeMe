import { describe, expect, it, vi } from 'vitest'
import type { UiStep } from '../api/contract'
import { matches, parseFilter } from './logFilter'
import { LogIndex } from './logIndex'
import { appendStep, sectionize, type LogLine } from './logLines'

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

/** a run: a state every `every` steps (one in five unknown), each step firing one of `kinds` events,
 * every seventh refusing one */
function lines(n: number, every = 10, kinds = 3): LogLine[] {
  const out: LogLine[] = []
  for (let k = 0; k < n; k++) {
    const b = Math.floor(k / every)
    const state = b % 5 === 4 ? null : ['menu', 'list', 'result'][b % 3]
    appendStep(out, step(k, state, { fired: [`e${k % kinds}`], refused: k % 7 ? [] : [['pick', 'cooling']] }), k)
  }
  return out
}

const words = (l: LogLine): [string, string, string] => [`${l.tMs / 1000}s`, `#${l.seq}`, `${l.key} ${Object.values(l.args).join(' ')}`]

function grown(all: LogLine[], cols = words, chunks = [1, 3, 50]) {
  const idx = new LogIndex(cols)
  let k = 0
  for (let c = 0; k < all.length; c++) {
    const size = chunks[c % chunks.length]
    idx.push(all.slice(k, k + size))
    k += size
  }
  return idx
}

describe('LogIndex', () => {
  it('grown line by line, its rows are the sections of the whole log', () => {
    const all = lines(400)
    expect(grown(all).rows).toEqual(sectionize(all, () => true))
  })

  it('while filtering, its rows are the sections of the visible lines, grown the same way', () => {
    const all = lines(400, 6, 2)
    const f = parseFilter('e1,pick')
    const idx = new LogIndex(words)
    idx.filter(f, [])
    for (let k = 0; k < all.length; k += 7) idx.push(all.slice(k, k + 7))
    expect(idx.rows).toEqual(sectionize(all, (l) => matches(words(l).join(' '), f)))
    expect(idx.rows.length).toBeGreaterThan(0)
    // and filtering after the fact gives the same
    const late = grown(all)
    late.filter(f, [])
    expect(late.rows).toEqual(idx.rows)
  })

  it('levels switched off drop their lines', () => {
    const all = lines(100)
    const idx = grown(all)
    idx.filter(parseFilter(''), ['info'])
    expect(idx.rows).toEqual(sectionize(all, (l) => l.level !== 'info'))
    expect(idx.active).toBe(true)
    idx.filter(parseFilter(''), [])
    expect(idx.active).toBe(false)
    expect(idx.rows).toEqual(sectionize(all, () => true))
  })

  it('appending one step to a 5000-line log formats only the new lines', () => {
    const all = lines(5200)
    const cols = vi.fn(words)
    const idx = new LogIndex(cols)
    const head = all.filter((l) => l.i < 4999)
    idx.push(head)
    idx.filter(parseFilter('e2,!pick'), ['warn'])
    expect(idx.lines.length).toBeGreaterThanOrEqual(5000)
    cols.mockClear()
    const next = all.filter((l) => l.i === 4999)
    idx.push(next)
    expect(cols).toHaveBeenCalledTimes(next.length)
    // re-filtering reads the cached words: nothing is formatted again
    cols.mockClear()
    idx.filter(parseFilter('menu'), [])
    expect(cols).not.toHaveBeenCalled()
  })

  it('keeps the counts, the gutter widths and the matching steps as it grows', () => {
    const all = lines(300)
    const idx = grown(all)
    expect(idx.count).toEqual({
      error: all.filter((l) => l.level === 'error').length,
      warn: all.filter((l) => l.level === 'warn').length,
      info: all.filter((l) => l.level === 'info').length,
    })
    expect(idx.widths).toEqual({ time: Math.max(...all.map((l) => words(l)[0].length)), step: Math.max(...all.map((l) => words(l)[1].length)) })
    idx.filter(parseFilter('e1'), [])
    const want = [...new Set(all.filter((l) => words(l).join(' ').includes('e1')).map((l) => l.i))]
    expect(idx.steps).toEqual(want)
    idx.push(lines(310).filter((l) => l.i >= 300))
    expect(idx.steps.slice(-3)).toEqual([301, 304, 307])
    expect(idx.has(301)).toBe(true)
    expect(idx.has(302)).toBe(false)
  })

  it('places each row in the tree: headers among headers, lines among their section', () => {
    const out: LogLine[] = []
    ;[step(1, 'menu', { fired: ['a'] }), step(2, 'menu', { fired: ['b'] }), step(3, 'list', { fired: ['c'] })].forEach((s, i) => appendStep(out, s, i))
    const idx = grown(out)
    expect(idx.rows.map((r) => r.type)).toEqual(['head', 'line', 'line', 'head', 'line'])
    // heads: the headers up to and including the row (where a row starts follows from it)
    expect([0, 1, 2, 3, 4].map((p) => idx.place(p))).toEqual([
      { level: 1, pos: 1, size: 2, heads: 1 },
      { level: 2, pos: 1, size: 2, heads: 1 },
      { level: 2, pos: 2, size: 2, heads: 1 },
      { level: 1, pos: 2, size: 2, heads: 2 },
      { level: 2, pos: 1, size: 1, heads: 2 },
    ])
  })

  it('finds the row of a step: its own, else the last one before it; and the row of a line', () => {
    const out: LogLine[] = []
    ;[step(1, 'menu', { fired: ['a'] }), step(2, 'menu'), step(3, 'menu', { fired: ['a'] }), step(4, 'list', { fired: ['b'] })].forEach((s, i) => appendStep(out, s, i))
    const idx = grown(out)
    // rows: head menu (0), a x2 (steps 0 and 2), head list (3), b (3)
    expect(idx.rows.map((r) => r.line.i)).toEqual([0, 0, 3, 3])
    expect([0, 1, 2, 3, 9].map((v) => idx.rowOf(v))).toEqual([0, 1, 1, 2, 3])
    expect(idx.rowOf(-1)).toBe(-1)
    // a line merged into a row is found in it
    expect(idx.rowOfLine(out[2])).toBe(1)
    expect(idx.rowOfLine(out[3])).toBe(2)
    expect(idx.rowOfLine(out[4])).toBe(3)
  })
})
