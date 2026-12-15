import { describe, expect, it } from 'vitest'
import { onResizer, pressForBrowser } from './promptDoc'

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

describe('pressForBrowser', () => {
  const r = { left: 0, top: 0, right: 300, bottom: 80 }
  it('leaves a press on a chip to the browser (its native drag), and one on the resize handle', () => {
    const p = document.createElement('p')
    p.innerHTML = 'a <span class="ag-chip" data-n="1">@圖片1</span> b'
    const chip = p.querySelector('.ag-chip')!
    expect(pressForBrowser(chip, r, 40, 10)).toBe(true)
    expect(pressForBrowser(chip.firstChild, r, 40, 10)).toBe(true)
    expect(pressForBrowser(p, r, 295, 75)).toBe(true)
  })
  it('keeps any other press in the field for the editor', () => {
    const p = document.createElement('p')
    p.textContent = 'words'
    expect(pressForBrowser(p, r, 40, 10)).toBe(false)
    expect(pressForBrowser(null, r, 40, 10)).toBe(false)
  })
})
