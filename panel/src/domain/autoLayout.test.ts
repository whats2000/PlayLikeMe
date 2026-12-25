import { describe, expect, it } from 'vitest'
import { ranks, stackColumn } from './autoLayout'


describe('ranks', () => {
  const e = (from: string, to: string) => ({ from, to })

  it('starts from every state nothing leads into, all at once', () => {
    expect(ranks(['a', 'x', 'y', 'b'], [e('a', 'x'), e('x', 'y'), e('b', 'y')])).toEqual({ a: 0, b: 0, x: 1, y: 1 })
  })

  it('a cycle with no root starts from the first state', () => {
    expect(ranks(['m', 'l', 'r'], [e('m', 'l'), e('l', 'r'), e('r', 'm')])).toEqual({ m: 0, l: 1, r: 2 })
  })

  it('a state the walk does not reach is 0, and skipped states take no part', () => {
    expect(ranks(['a', 'b', 'c', 'z'], [e('a', 'b'), e('c', 'c'), e('z', 'a')], new Set(['z']))).toEqual({ a: 0, b: 1, c: 0 })
  })
})

describe('stackColumn', () => {
  it('stacks boxes from a top with a gap; a shorter box moves the next up', () => {
    expect(stackColumn([40, 100, 30], 10, 0)).toEqual([0, 50, 160])
    expect(stackColumn([40, 20, 30], 10, 0)).toEqual([0, 50, 80])
  })
})
