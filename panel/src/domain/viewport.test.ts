import { describe, expect, it } from 'vitest'
import { MAX_SCALE, MIN_SCALE, TITLE_H, fitView, lerpView, snapNear, titleBarH, titlePx, titleScale, toGraph, wheelZoomLog, zoomAbout } from './viewport'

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
  })

  it('titles stay at least 10 screen px at every zoom, and their own size from 100 % up', () => {
    for (let s = MIN_SCALE; s <= MAX_SCALE + 1e-9; s += 0.01) expect(titlePx(s)).toBeGreaterThanOrEqual(10)
    expect(titlePx(MIN_SCALE)).toBeLessThan(13)
    for (const s of [1, 1.5, 2.5]) expect(titlePx(s)).toBeCloseTo(13 * s, 6)
  })

  it('titleScale moves in quarter steps and never grows while zooming in', () => {
    let last = Infinity
    for (let s = MIN_SCALE; s <= MAX_SCALE + 1e-9; s += 0.01) {
      const k = titleScale(s)
      expect(Math.round(k * 4)).toBeCloseTo(k * 4, 9)
      expect(k).toBeLessThanOrEqual(last)
      last = k
    }
  })

  it('the title bar grows with the title', () => {
    expect(titleBarH(1)).toBe(TITLE_H)
    expect(titleBarH(0.25)).toBe(Math.round(TITLE_H * titleScale(0.25)))
    // the bar on screen holds the title text with room around it
    for (const s of [0.25, 0.4, 0.6, 1]) expect(titleBarH(s) * s).toBeGreaterThanOrEqual(titlePx(s) * 1.5)
  })
})

describe('wheel zoom', () => {
  it("zooms by the wheel's delta as the demo: x1.16 a 100 px notch, the same in lines or pages", () => {
    expect(Math.exp(wheelZoomLog({ deltaY: -100, deltaMode: 0 }))).toBeCloseTo(1.1618, 4)
    expect(Math.exp(wheelZoomLog({ deltaY: 100, deltaMode: 0 }))).toBeCloseTo(1 / 1.1618, 4)
    expect(wheelZoomLog({ deltaY: -3, deltaMode: 1 })).toBeCloseTo(wheelZoomLog({ deltaY: -48, deltaMode: 0 }))
    expect(wheelZoomLog({ deltaY: -1, deltaMode: 2 })).toBeCloseTo(wheelZoomLog({ deltaY: -100, deltaMode: 0 }))
  })
})
