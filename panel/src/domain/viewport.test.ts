import { describe, expect, it } from 'vitest'
import { MAX_SCALE, MIN_SCALE, fitView, lerpView, snapNear, titleScale, toGraph, zoomAbout } from './viewport'

describe('viewport', () => {
  it('zoomAbout keeps the graph point under the pivot', () => {
    const v = { s: 1, tx: 30, ty: -20 }
    const before = toGraph(v, 200, 150)
    const z = zoomAbout(v, 1.7, 200, 150)
    const after = toGraph(z, 200, 150)
    expect(after[0]).toBeCloseTo(before[0], 6)
    expect(after[1]).toBeCloseTo(before[1], 6)
  })

  it('zoom stays between 25 % and 250 %', () => {
    expect(MIN_SCALE).toBe(0.25)
    expect(MAX_SCALE).toBe(2.5)
    expect(zoomAbout({ s: 1, tx: 0, ty: 0 }, 9, 0, 0).s).toBe(2.5)
    expect(zoomAbout({ s: 1, tx: 0, ty: 0 }, 0.01, 0, 0).s).toBe(0.25)
  })

  it('fitView centres the box and caps the scale', () => {
    const v = fitView([0, 0, 100, 100], 1000, 600)
    expect(v.s).toBe(1.25)
    expect(v.tx + 50 * v.s).toBeCloseTo(500)
    expect(v.ty + 50 * v.s).toBeCloseTo(300)
    const small = fitView([0, 0, 4000, 4000], 1000, 600)
    expect(small.s).toBe(0.25)
  })

  it('lerpView eases between two views', () => {
    expect(lerpView({ s: 1, tx: 0, ty: 0 }, { s: 2, tx: 10, ty: 20 }, 0.5)).toEqual({ s: 1.5, tx: 5, ty: 10 })
  })

  it('snapNear only snaps within 8 screen px, at most a quarter cell', () => {
    expect(snapNear(103, 1)).toEqual({ v: 100, line: 100 })
    expect(snapNear(109, 1)).toEqual({ v: 109, line: null })
    // zoomed in 2x: 8 screen px are 4 graph px
    expect(snapNear(103, 2)).toEqual({ v: 100, line: 100 })
    expect(snapNear(105, 2)).toEqual({ v: 105, line: null })
    // zoomed out to 25 %: 8 screen px would be 32 graph px, capped at a quarter of the 20 px cell
    expect(snapNear(104, 0.25)).toEqual({ v: 100, line: 100 })
    expect(snapNear(106, 0.25)).toEqual({ v: 106, line: null })
  })

  it('titleScale grows the title when zoomed out, never below 1', () => {
    expect(titleScale(1)).toBe(1)
    expect(titleScale(2)).toBe(1)
    expect(titleScale(0.5)).toBeGreaterThan(1.5)
    expect(titleScale(0.25)).toBeLessThanOrEqual(2.6)
  })
})
