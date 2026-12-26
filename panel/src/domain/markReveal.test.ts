import { describe, expect, it } from 'vitest'
import { revealShift } from './markReveal'

const P = { x: 300, y: 100, width: 200, height: 150 }
const view = { x: 0, y: 0, width: 1000, height: 700 }

describe('revealShift', () => {
  it('a thing clear of the composer moves nothing', () => {
    expect(revealShift({ x: 10, y: 10, width: 50, height: 20 }, P, view, true)).toBeNull()
  })

  it('a thing under the composer goes to its nearest side, clear by the gap', () => {
    // just under its top edge: up is the shortest way out
    const [dx, dy] = revealShift({ x: 350, y: 110, width: 40, height: 20 }, P, view, true)!
    expect(dx).toBe(0)
    const moved = { y: 110 + dy - 12, h: 20 + 14 }
    expect(moved.y + moved.h).toBeLessThanOrEqual(P.y - 14 + 0.001)
  })

  it('sideways only when the content can move sideways (a scrolled list moves up or down)', () => {
    const tall = { x: 0, y: 0, width: 1000, height: 260 }
    // under the composer near its left edge, no room above or below in a short pane
    const r = { x: 310, y: 120, width: 30, height: 100 }
    expect(revealShift(r, P, tall, false)).toBeNull()
    const s = revealShift(r, P, tall, true)!
    expect(s[1]).toBe(0)
    expect(s[0]).toBeLessThan(0)
  })

  it('nothing moves when the thing cannot fit beside the composer inside its view', () => {
    const small = { x: 290, y: 90, width: 220, height: 170 }
    expect(revealShift({ x: 350, y: 120, width: 40, height: 20 }, P, small, true)).toBeNull()
  })
})
