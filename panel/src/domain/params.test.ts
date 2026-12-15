import { describe, expect, it } from 'vitest'
import { paramLine, paramWords } from './params'

const say = (k: string) => `<${k}>`

describe('a node\'s parameters', () => {
  it('read as words: the template, the bar, the result aimed at, an offset, scroll notches, a reason', () => {
    expect(paramWords({ template: 'go', threshold: 0.9, region: { x: 1, y: 2, w: 3, h: 4 } }, say)).toBe('go ≥0.9')
    expect(paramWords({ at: 'result.go', offset: { x: 3, y: -2 } }, say)).toBe('go (+3,-2)')
    expect(paramWords({ offset: { x: 0, y: 0 } }, say)).toBe('')
    expect(paramWords({ notches: 2 }, say)).toBe('↓2')
    expect(paramWords({ notches: -3 }, say)).toBe('↑3')
    expect(paramWords({ name: 'done' }, say)).toBe('done')
    expect(paramWords({ reason: 'a very long reason that goes on and on' }, say)).toBe('“a very long reason that …”')
    expect(paramWords({ template: 'x', expect: 'absent' }, say)).toBe('x <params.absent>')
  })

  it('in full as key=value for the tooltip, objects as JSON', () => {
    expect(paramLine({ template: 'go', region: { x: 1, y: 2 } })).toBe('template=go region={"x":1,"y":2}')
    expect(paramLine({})).toBe('')
  })
})
