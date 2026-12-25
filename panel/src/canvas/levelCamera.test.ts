import { describe, expect, it } from 'vitest'
import { enterFrame, leaveFrame, mapInto, moved, relative, viewAt, type Camera } from './levelCamera'

const cam: Camera = { from: { s: 0.2, tx: 100, ty: 50 }, to: { s: 1, tx: -40, ty: 10 }, g: [300, 200], c0: [160, 90], c1: [260, 210] }
const near = (a: number, b: number) => expect(a).toBeCloseTo(b, 6)

describe('levelCamera', () => {
  it('the scale is geometric and the held point moves straight', () => {
    near(viewAt(cam, 0).s, 0.2)
    near(viewAt(cam, 1).s, 1)
    near(viewAt(cam, 0.5).s, Math.sqrt(0.2 * 1))
    for (const e of [0, 0.25, 0.5, 1]) {
      const v = viewAt(cam, e)
      near(cam.g[0] * v.s + v.tx, 160 + 100 * e)
      near(cam.g[1] * v.s + v.ty, 90 + 120 * e)
    }
  })

  it('entering: level 1 grows with the camera, then level 2 fades in with the camera still', () => {
    const a = enterFrame(cam, 0)
    expect(a.shot).toEqual({ k: 1, x: 0, y: 0 })
    expect(a.live).toBe(0)
    const half = enterFrame(cam, 0.5)
    const late = enterFrame(cam, 0.8)
    expect(late.view).toEqual(half.view)
    expect(late.live).toBeCloseTo(0.6, 6)
    expect(half.shot.k).toBeCloseTo(1 / 0.2, 6)
  })

  it('leaving ends exactly on level 1 view and starts with level 2 unmoved', () => {
    const l1 = { s: 0.7, tx: 12, ty: -8 }
    // leaving: level 2 from its own view down into the node
    const out: Camera = { from: cam.to, to: cam.from, g: cam.g, c0: cam.c1, c1: cam.c0 }
    const start = leaveFrame(out, 0, l1)
    expect(start.shot).toEqual({ k: 1, x: 0, y: 0 })
    expect(start.shotOpacity).toBe(1)
    expect(start.live).toBe(0)
    const end = leaveFrame(out, 1, l1)
    near(end.view.s, l1.s)
    near(end.view.tx, l1.tx)
    near(end.view.ty, l1.ty)
    expect(end.shotOpacity).toBe(0)
    expect(end.live).toBe(1)
    // the zoom shrinks on every step
    let prev = Infinity
    for (let t = 0; t <= 1; t += 0.1) {
      const f = leaveFrame(out, t, l1)
      expect(f.view.s).toBeLessThanOrEqual(prev)
      prev = f.view.s
    }
  })

  it('relative undoes a move: m = n leaves the view as it is', () => {
    const m = moved({ s: 1, tx: 0, ty: 0 }, { s: 2, tx: 5, ty: 6 })
    const v = { s: 0.5, tx: 3, ty: 4 }
    expect(relative(m, m, v)).toEqual(v)
  })

  it('mapInto centres a box in a rect at the fitting scale', () => {
    const v = mapInto([0, 0, 100, 50], { x: 10, y: 20, w: 200, h: 200 })
    expect(v.s).toBe(2)
    expect(v.tx).toBe(10)
    expect(v.ty).toBe(70)
  })
})
