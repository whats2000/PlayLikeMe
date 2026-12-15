import { describe, expect, it } from 'vitest'
import { onResizer } from './promptDoc'

describe('onResizer', () => {
  // the field's box: 342 x 80 at (461, 629)
  const r = { left: 461, top: 629, right: 803, bottom: 709 }
  it('is the field handle: the 16 px corner at its bottom right', () => {
    expect(onResizer(r, 800, 706)).toBe(true)
    expect(onResizer(r, 788, 694)).toBe(true)
  })
  it('is not the rest of the field', () => {
    expect(onResizer(r, 700, 706)).toBe(false)
    expect(onResizer(r, 800, 660)).toBe(false)
    expect(onResizer(r, 470, 640)).toBe(false)
    // outside it
    expect(onResizer(r, 805, 706)).toBe(false)
    expect(onResizer(r, 800, 712)).toBe(false)
  })
})
