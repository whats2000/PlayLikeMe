import { afterEach, describe, expect, it } from 'vitest'
import { DUR, viewMs } from './motion'

// The demo's canvas time (DUR): previews open and close, the view moves (fit, reveal) and a reset
// slides the nodes in 200 ms, whatever the panel's general --motion is; reduced motion is 0.
describe('canvas motion', () => {
  afterEach(() => document.documentElement.style.removeProperty('--motion'))
  it('is the demo\'s 200 ms, not the panel\'s --motion', () => {
    expect(DUR).toBe(200)
    document.documentElement.style.setProperty('--motion', '180ms')
    expect(viewMs()).toBe(200)
  })
  it('is 0 with reduced motion', () => {
    document.documentElement.style.setProperty('--motion', '0ms')
    expect(viewMs()).toBe(0)
  })
})
