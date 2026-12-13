import { describe, expect, it } from 'vitest'
import { DOCK_BREAKPOINT, SIDE_MIN, dockSide, dropZone } from './dock'

describe('dockSide', () => {
  it('with no choice: right from 1000, bottom under it', () => {
    expect(DOCK_BREAKPOINT).toBe(1000)
    expect(dockSide(1000, null)).toBe('right')
    expect(dockSide(1600, null)).toBe('right')
    expect(dockSide(999, null)).toBe('bottom')
    expect(dockSide(400, null)).toBe('bottom')
  })

  it('a chosen side holds down to 560, then sits below for now', () => {
    expect(SIDE_MIN).toBe(560)
    for (const p of ['left', 'right'] as const) {
      expect(dockSide(1200, p)).toBe(p)
      expect(dockSide(750, p)).toBe(p)
      expect(dockSide(560, p)).toBe(p)
      expect(dockSide(559, p)).toBe('bottom')
      expect(dockSide(400, p)).toBe('bottom')
    }
  })

  it('a chosen bottom is bottom at any width', () => {
    for (const w of [400, 750, 1200]) expect(dockSide(w, 'bottom')).toBe('bottom')
  })
})

describe('dropZone', () => {
  const area = { left: 0, top: 40, width: 1000, height: 600 }
  it('picks bottom low in the area, else the nearer side', () => {
    expect(dropZone(area, 100, 100, 1200)).toEqual({ zone: 'left', narrow: false })
    expect(dropZone(area, 900, 100, 1200)).toEqual({ zone: 'right', narrow: false })
    expect(dropZone(area, 900, 40 + 600 * 0.7, 1200)).toEqual({ zone: 'bottom', narrow: false })
  })
  it('outside the area there is no zone', () => {
    expect(dropZone(area, 500, 10, 1200).zone).toBeNull()
    expect(dropZone(area, 1100, 100, 1200).zone).toBeNull()
  })
  it('a side zone fits from 560; under it, it is too narrow and previews below', () => {
    expect(dropZone(area, 100, 100, 750)).toEqual({ zone: 'left', narrow: false })
    expect(dropZone(area, 100, 100, 560)).toEqual({ zone: 'left', narrow: false })
    expect(dropZone(area, 100, 100, 559)).toEqual({ zone: 'bottom', narrow: true })
    expect(dropZone(area, 100, 500, 400)).toEqual({ zone: 'bottom', narrow: false })
  })
})
