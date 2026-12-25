import { describe, expect, it } from 'vitest'
import { TIP_DELAY, keyHtml, keyless, placeTip, tipHtml, tipSpec } from './tooltip'

describe('tooltip', () => {
  it('draws a trailing key as a chip', () => {
    expect(tipHtml('Close · Esc')).toBe('Close <kbd>Esc</kbd>')
    expect(tipHtml('Up a level · Backspace')).toBe('Up a level <kbd>Backspace</kbd>')
    expect(tipHtml('Back to live · follow the run · End')).toBe('Back to live · follow the run <kbd>End</kbd>')
    expect(tipHtml('閉じる · Esc')).toBe('閉じる <kbd>Esc</kbd>')
  })
  it('draws a key at the end of any line as a chip', () => {
    expect(tipHtml('Fit all · .\nor double-click empty space')).toBe('Fit all <kbd>.</kbd>\nor double-click empty space')
  })
  it('draws each `key` inside the words as a chip, and nothing else in backticks', () => {
    expect(tipHtml('Change 1 of 3\n`F7` next · `Shift+F7` previous')).toBe('Change 1 of 3\n<kbd>F7</kbd> next · <kbd>Shift+F7</kbd> previous')
    expect(tipHtml('`←` `→` steps')).toBe('<kbd>←</kbd> <kbd>→</kbd> steps')
    expect(tipHtml('run `uv <x>`')).toBe('run `uv &lt;x&gt;`')
    // a name that happens to be a key's is only a name there
    expect(keyHtml('#3 · Home\n`End` live')).toBe('#3 · Home\n<kbd>End</kbd> live')
  })
  it('keyless: the same words for a label, without the marks', () => {
    expect(keyless('Show · `Esc` closes')).toBe('Show · Esc closes')
    expect(keyless('run `uv sync`')).toBe('run `uv sync`')
  })
  it('leaves words that are not a key alone', () => {
    expect(tipHtml('Show the inspector · Esc closes')).toBe('Show the inspector · Esc closes')
    expect(tipHtml('Fit all · . (a selection: just it)')).toBe('Fit all · . (a selection: just it)')
  })
  it('escapes the text', () => {
    expect(tipHtml('<b>a</b> & "b" · Esc')).toBe('&lt;b&gt;a&lt;/b&gt; &amp; &quot;b&quot; <kbd>Esc</kbd>')
  })
  it('reads a binding: text, the default or the call site wait, the side the modifier names', () => {
    expect(tipSpec('a', { bottom: true })).toEqual({ text: 'a', delay: TIP_DELAY, side: 'bottom' })
    expect(tipSpec({ value: 'x', showDelay: 600 }, { left: true })).toEqual({ text: 'x', delay: 600, side: 'left' })
    // no modifier: below, as in the demo (flipped above when it does not fit)
    expect(tipSpec('y')).toEqual({ text: 'y', delay: TIP_DELAY, side: 'bottom' })
    expect(tipSpec(null, { top: true })).toBeNull()
    expect(tipSpec(undefined)).toBeNull()
    expect(tipSpec({ value: null, showDelay: 5 })).toBeNull()
  })
  it('places a tip 6 px from its anchor, centred, on the side asked for', () => {
    const r = { left: 100, top: 100, right: 140, bottom: 120 }
    expect(placeTip(r, 60, 20, 'bottom', 800, 600)).toEqual({ x: 90, y: 126, side: 'bottom' })
    expect(placeTip(r, 60, 20, 'top', 800, 600)).toEqual({ x: 90, y: 74, side: 'top' })
    expect(placeTip(r, 60, 20, 'right', 800, 600)).toEqual({ x: 146, y: 100, side: 'right' })
    expect(placeTip(r, 60, 20, 'left', 800, 600)).toEqual({ x: 34, y: 100, side: 'left' })
  })
  it('flips a tip that does not fit and keeps it inside the window', () => {
    // at the bottom edge: above
    expect(placeTip({ left: 100, top: 570, right: 140, bottom: 590 }, 60, 20, 'bottom', 800, 600).side).toBe('top')
    // at the top edge: below
    expect(placeTip({ left: 100, top: 4, right: 140, bottom: 24 }, 60, 20, 'top', 800, 600).side).toBe('bottom')
    // at the right edge: left; at the left edge: right
    expect(placeTip({ left: 760, top: 100, right: 790, bottom: 120 }, 60, 20, 'right', 800, 600).side).toBe('left')
    expect(placeTip({ left: 4, top: 100, right: 30, bottom: 120 }, 60, 20, 'left', 800, 600).side).toBe('right')
    // too wide for either side: below
    expect(placeTip({ left: 10, top: 100, right: 790, bottom: 120 }, 60, 20, 'right', 800, 600).side).toBe('bottom')
    // centred past the edge: clamped 6 px inside
    expect(placeTip({ left: 0, top: 100, right: 20, bottom: 120 }, 100, 20, 'bottom', 800, 600).x).toBe(6)
    expect(placeTip({ left: 780, top: 100, right: 800, bottom: 120 }, 100, 20, 'bottom', 800, 600).x).toBe(694)
  })
})
