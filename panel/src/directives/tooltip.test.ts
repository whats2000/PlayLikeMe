import { describe, expect, it } from 'vitest'
import { TIP_DELAY, tipHtml, tipValue } from './tooltip'

describe('tooltip', () => {
  it('draws a trailing key as a chip', () => {
    expect(tipHtml('Close · Esc')).toBe('Close <kbd>Esc</kbd>')
    expect(tipHtml('Up a level · Backspace')).toBe('Up a level <kbd>Backspace</kbd>')
    expect(tipHtml('Back to live · follow the run · End')).toBe('Back to live · follow the run <kbd>End</kbd>')
    expect(tipHtml('閉じる · Esc')).toBe('閉じる <kbd>Esc</kbd>')
  })
  it('leaves words that are not a key alone', () => {
    expect(tipHtml('Show the inspector · Esc closes')).toBe('Show the inspector · Esc closes')
    expect(tipHtml('Fit all · . (a selection: just it)')).toBe('Fit all · . (a selection: just it)')
  })
  it('escapes the text', () => {
    expect(tipHtml('<b>a</b> & "b" · Esc')).toBe('&lt;b&gt;a&lt;/b&gt; &amp; &quot;b&quot; <kbd>Esc</kbd>')
  })
  it('gives PrimeVue escaped HTML and the default delay, keeping a delay the call site set', () => {
    expect(tipValue('a < b')).toEqual({ value: 'a &lt; b', escape: false, showDelay: TIP_DELAY })
    expect(tipValue({ value: 'x', showDelay: 600 })).toEqual({ value: 'x', escape: false, showDelay: 600 })
    expect(tipValue(null)).toBeNull()
    expect(tipValue(undefined)).toBeUndefined()
    expect(tipValue({ value: null, showDelay: 5 })).toEqual({ value: null, showDelay: 5 })
  })
})
