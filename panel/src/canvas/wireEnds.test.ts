import { describe, expect, it } from 'vitest'
import { bezierAt, type Bezier } from './level1'
import { arrowAt, polyArrow, trimBezier } from './wireEnds'

const near = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0] - b[0], a[1] - b[1])

describe('wire ends', () => {
  it('on a straight wire the arrow points along it, its tip 3 short of the end', () => {
    const B: Bezier = [[0, 0], [30, 0], [70, 0], [100, 0]]
    const a = arrowAt(B)
    expect(near(a.tip, [97, 0])).toBeLessThan(0.05)
    expect(near(a.base, [88, 0])).toBeLessThan(0.05)
    expect(a.dir[0]).toBeCloseTo(1, 3)
    expect(a.dir[1]).toBeCloseTo(0, 3)
  })

  it('on a wire that comes in steeply the arrow follows the wire, not the side it enters', () => {
    // a short reach and a long drop: the curve only turns level in its last few px
    const B: Bezier = [[0, 0], [34, 0], [34, 220], [68, 220]]
    const a = arrowAt(B)
    expect(near(a.tip, B[3])).toBeCloseTo(3, 1)
    expect(near(a.base, a.tip)).toBeCloseTo(9, 1)
    // tip and base sit on the curve
    expect(near(bezierAt(B, a.t), a.base)).toBeLessThan(0.05)
    // the head leans the way the wire runs there: down as well as right
    expect(a.dir[1]).toBeGreaterThan(0.3)
    expect(Math.hypot(a.dir[0], a.dir[1])).toBeCloseTo(1, 6)
    expect(a.dir[0] * (a.tip[0] - a.base[0]) + a.dir[1] * (a.tip[1] - a.base[1])).toBeCloseTo(9, 1)
  })

  it('trimming keeps the same curve between the cut points', () => {
    const B: Bezier = [[0, 0], [34, 0], [34, 220], [68, 220]]
    const T = trimBezier(B, 0.1, 0.8)
    expect(near(T[0], bezierAt(B, 0.1))).toBeLessThan(1e-9)
    expect(near(T[3], bezierAt(B, 0.8))).toBeLessThan(1e-9)
    expect(near(bezierAt(T, 0.5), bezierAt(B, 0.45))).toBeLessThan(1e-9)
    expect(trimBezier(B, 0, 1)).toEqual(B)
  })
})

describe('arrowheads on right-angle wires', () => {
  it('points along the last run and the wire stops at the head base', () => {
    const r = polyArrow([[0, 0], [50, 0], [50, 40], [100, 40]])
    expect(r.head.tip).toEqual([97, 40])
    expect(r.head.base).toEqual([88, 40])
    expect(r.head.dir).toEqual([1, 0])
    expect(r.pts).toEqual([[0, 0], [50, 0], [50, 40], [88, 40]])
  })

  it('a last run shorter than the head keeps its corner and the head stays level', () => {
    const r = polyArrow([[0, 0], [10, 0], [10, 30], [90, 30], [90, 60], [100, 60]])
    expect(r.head.dir).toEqual([1, 0])
    expect(r.head.tip).toEqual([97, 60])
    expect(r.pts.at(-1)).toEqual([90, 60])
    expect(r.pts).toHaveLength(5)
  })
})
