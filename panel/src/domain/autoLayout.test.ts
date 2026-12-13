import { describe, expect, it } from 'vitest'
import { GAP_X, GAP_Y, layoutStates, stackColumn } from './autoLayout'
import type { PairEdge } from './edges'

const edge = (from: string, to: string): PairEdge => ({ a: from, b: to, count: 0, events: [{ id: `${from}>${to}`, from, to, count: 0 }] })
const size = { w: 160, h: 120 }

type Box = [number, number, number, number]
const overlap = (p: Box, q: Box) => p[0] < q[0] + q[2] && q[0] < p[0] + p[2] && p[1] < q[1] + q[3] && q[1] < p[1] + p[3]

describe('layoutStates', () => {
  const ids = ['s0', 's1', 's2', 's3', 's4', 's5', 's6']
  const edges = [edge('s0', 's1'), edge('s0', 's2'), edge('s1', 's3'), edge('s2', 's3'), edge('s3', 's0'), edge('s4', 's5')]

  it('layoutStates never overlaps', () => {
    const a = layoutStates(ids, edges, size)
    const boxes = ids.map((id) => [...a[id], size.w, size.h] as Box)
    for (let i = 0; i < boxes.length; i++) for (let j = 0; j < i; j++) expect(overlap(boxes[i], boxes[j])).toBe(false)
    expect(layoutStates(ids, edges, size)).toEqual(a)
  })

  it('puts BFS layers from the first state in columns, rows inside a column', () => {
    const a = layoutStates(ids, edges, size)
    expect(a.s0).toEqual([0, 0])
    expect(a.s1).toEqual([size.w + GAP_X, 0])
    expect(a.s2).toEqual([size.w + GAP_X, size.h + GAP_Y])
    expect(a.s3).toEqual([2 * (size.w + GAP_X), 0])
    // s4..s6 are not reached from s0: a new walk starts from the first of them
    expect(a.s4[0]).toBe(0)
    expect(a.s5[0]).toBe(size.w + GAP_X)
  })

  it('an edge read backwards does not pull a state into an earlier column', () => {
    const a = layoutStates(['x', 'y'], [{ a: 'x', b: 'y', count: 0, events: [{ id: 'e', from: 'y', to: 'x', count: 0 }] }], size)
    expect(a.x[0]).toBeLessThan(a.y[0] + 1)
  })
})

describe('stackColumn', () => {
  it('stacks boxes from a top with a gap; a shorter box moves the next up', () => {
    expect(stackColumn([40, 100, 30], 10, 0)).toEqual([0, 50, 160])
    expect(stackColumn([40, 20, 30], 10, 0)).toEqual([0, 50, 80])
  })
})
