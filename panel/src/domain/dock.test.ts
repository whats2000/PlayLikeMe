import { describe, expect, it } from 'vitest'
import { DOCK_BREAKPOINT, dockSide, dropZone } from './dock'

describe('dockSide', () => {
  it('dockSide is bottom under 1000', () => {
    expect(DOCK_BREAKPOINT).toBe(1000)
    for (const p of ['left', 'right', 'bottom'] as const) {
      expect(dockSide(999, p)).toBe('bottom')
      expect(dockSide(400, p)).toBe('bottom')
    }
  })

  it('honours preferred from 1000', () => {
    expect(dockSide(1000, 'right')).toBe('right')
    expect(dockSide(1000, 'left')).toBe('left')
    expect(dockSide(1600, 'bottom')).toBe('bottom')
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
  it('a side zone under the breakpoint is too narrow and lands below', () => {
    expect(dropZone(area, 100, 100, 750)).toEqual({ zone: 'bottom', narrow: true })
    expect(dropZone(area, 100, 500, 750)).toEqual({ zone: 'bottom', narrow: false })
  })
})
