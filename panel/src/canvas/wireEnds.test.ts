import { describe, expect, it } from 'vitest'
import { bezierAt, type Bezier } from './level1'
import { arrowAt, startAt, trimBezier, wireBody } from './wireEnds'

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

describe('leaving a slot dot', () => {
  it('the wire starts on the dot edge, the given distance along the curve from its start', () => {
    const B: Bezier = [[0, 0], [34, 0], [34, 220], [68, 220]]
    const t = startAt(B, 4)
    expect(near(bezierAt(B, t), B[0])).toBeCloseTo(4, 1)
    expect(startAt(B, 0)).toBe(0)
  })
})

describe('a wire shorter than its heads', () => {
  it('has no body: the head would reach past where the wire starts', () => {
    // 10 graph px long: a head (3 + 9) at each end covers it all
    const B: Bezier = [[0, 0], [3, 0], [7, 0], [10, 0]]
    const toB = arrowAt(B)
    const toA = arrowAt([B[3], B[2], B[1], B[0]])
    expect(wireBody(B, 1 - toA.t, toB.t)).toBeNull()
    // one head alone on a wire shorter than it
    expect(wireBody(B, startAt(B, 4), arrowAt(B, 4).t)).toBeNull()
  })
  it('a wire long enough keeps its body between the cuts', () => {
    const B: Bezier = [[0, 0], [30, 0], [70, 0], [100, 0]]
    const body = wireBody(B, 0, arrowAt(B).t)!
    expect(near(body[0], [0, 0])).toBeLessThan(1e-9)
    expect(near(body[3], [88, 0])).toBeLessThan(0.05)
  })
})
