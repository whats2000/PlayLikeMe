import { describe, expect, it } from 'vitest'
import { clampPan, fit, focusFit, toScreen, zoomAt, ZOOM_MAX, type FView } from './frameView'

/** where image point (ix, iy) lands on screen */
const screenOf = (v: FView, ix: number, iy: number) => [v.x + ix * v.scale, v.y + iy * v.scale]

describe('frameView', () => {
  it('zoomAt keeps the point under the pointer', () => {
    const v: FView = { scale: 0.5, x: 20, y: -10 }
    const px = 137
    const py = 64
    // the image point under the pointer before the zoom
    const ix = (px - v.x) / v.scale
    const iy = (py - v.y) / v.scale
    for (const f of [1.25, 0.8, 3, 1 / 3]) {
      const z = zoomAt(v, f, px, py)
      expect(z.scale).toBeCloseTo(v.scale * f, 10)
      const [sx, sy] = screenOf(z, ix, iy)
      expect(sx).toBeCloseTo(px, 9)
      expect(sy).toBeCloseTo(py, 9)
    }
  })

  it('zoomAt clamps the scale and still keeps the point', () => {
    const v: FView = { scale: 7, x: 0, y: 0 }
    const z = zoomAt(v, 4, 50, 50, { min: 0.1, max: ZOOM_MAX })
    expect(z.scale).toBe(ZOOM_MAX)
    const [sx, sy] = screenOf(z, 50 / 7, 50 / 7)
    expect(sx).toBeCloseTo(50, 9)
    expect(sy).toBeCloseTo(50, 9)
  })

  it('toScreen aligns boxes at any scale', () => {
    expect(toScreen({ scale: 2.5, x: 13, y: 7 }, [10, 20, 30, 40])).toEqual({ left: 38, top: 57, width: 75, height: 100 })
    // the same box after a zoom at a point stays on the same image pixels
    const v = zoomAt({ scale: 1, x: 0, y: 0 }, 2, 25, 40)
    const r = toScreen(v, [10, 20, 30, 40])
    expect(r.left).toBeCloseTo(screenOf(v, 10, 20)[0], 9)
    expect(r.top).toBeCloseTo(screenOf(v, 10, 20)[1], 9)
    expect(r.width).toBeCloseTo(60, 9)
  })

  it('fit centres the whole image in the box', () => {
    const v = fit({ w: 640, h: 360 }, { w: 328, h: 200 })
    // limited by the width (less a 4 px margin on each side)
    expect(v.scale).toBeCloseTo(320 / 640, 9)
    expect(v.x).toBeCloseTo(4, 9)
    expect(v.y).toBeCloseTo((200 - 360 * v.scale) / 2, 9)
    const tall = fit({ w: 640, h: 360 }, { w: 1000, h: 108 })
    expect(tall.scale).toBeCloseTo(100 / 360, 9)
    expect(tall.x).toBeCloseTo((1000 - 640 * tall.scale) / 2, 9)
  })

  it('focusFit frames a region with room around it, inside the image', () => {
    const v = focusFit({ w: 640, h: 360 }, [270, 260, 100, 50], { w: 300, h: 200 })
    const r = toScreen(v, [270, 260, 100, 50])
    // the region is in view and bigger than at a whole-image fit
    expect(r.left).toBeGreaterThanOrEqual(0)
    expect(r.top).toBeGreaterThanOrEqual(0)
    expect(r.left + r.width).toBeLessThanOrEqual(300)
    expect(r.top + r.height).toBeLessThanOrEqual(200)
    expect(v.scale).toBeGreaterThan(fit({ w: 640, h: 360 }, { w: 300, h: 200 }).scale)
  })

  it('clampPan keeps some of the image in the box', () => {
    const v = clampPan({ scale: 1, x: 5000, y: -5000 }, { w: 640, h: 360 }, { w: 300, h: 200 })
    expect(v.x).toBe(300 - 40)
    expect(v.y).toBe(40 - 360)
  })
})
