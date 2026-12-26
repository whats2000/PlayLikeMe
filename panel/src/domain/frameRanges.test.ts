import { describe, expect, it } from 'vitest'
import type { FrameRange, UiStep } from '../api/contract'
import { frameRefFor, frameStateAt } from './frameRanges'

const step = (seq: number, frame: string | null): UiStep => ({
  seq, t_ms: seq * 100, at: seq * 100, state: 'menu', fired: [], refused: [], status: 'running', pause: null, frame,
  swapped: false, version: 1, rules: null, memory: {}, reads: null, identify: null, lookalikes: null,
})

describe('frameRanges', () => {
  it('frameStateAt maps true false null', () => {
    const ranges: FrameRange[] = [[0, 2, null], [3, 5, false], [6, 9, true]]
    expect(frameStateAt(ranges, 1)).toBe('none')
    expect(frameStateAt(ranges, 4)).toBe('cleared')
    expect(frameStateAt(ranges, 7)).toBe('kept')
    // the edges of each range
    expect(frameStateAt(ranges, 0)).toBe('none')
    expect(frameStateAt(ranges, 2)).toBe('none')
    expect(frameStateAt(ranges, 3)).toBe('cleared')
    expect(frameStateAt(ranges, 6)).toBe('kept')
    expect(frameStateAt(ranges, 9)).toBe('kept')
  })

  it('a step outside every range has no frame', () => {
    const ranges: FrameRange[] = [[0, 2, true]]
    expect(frameStateAt(ranges, -1)).toBe('none')
    expect(frameStateAt(ranges, 3)).toBe('none')
    expect(frameStateAt([], 0)).toBe('none')
  })

  it('frameRefFor never returns a ref in a cleared or none range', () => {
    // every step carries its own frame, so only the range can say no
    const steps = Array.from({ length: 10 }, (_, i) => step(i, `run/r/f${i}`))
    const ranges: FrameRange[] = [[0, 2, null], [3, 5, false], [6, 9, true]]
    for (let i = 0; i <= 5; i++) expect(frameRefFor(steps, ranges, i)).toBeNull()
    for (let i = 6; i <= 9; i++) expect(frameRefFor(steps, ranges, i)).toBe(`run/r/f${i}`)
  })

  it('frameRefFor falls back to the nearest earlier frame', () => {
    const steps = [step(0, 'run/r/a'), step(1, null), step(2, null), step(3, 'run/r/b'), step(4, null)]
    const ranges: FrameRange[] = [[0, 4, true]]
    expect(frameRefFor(steps, ranges, 2)).toBe('run/r/a')
    expect(frameRefFor(steps, ranges, 4)).toBe('run/r/b')
  })

  it('a run with no saved frame is none throughout', () => {
    const steps = Array.from({ length: 5 }, (_, i) => step(i, null))
    const ranges: FrameRange[] = [[0, 4, null]]
    for (let i = 0; i < 5; i++) {
      expect(frameStateAt(ranges, i)).toBe('none')
      expect(frameRefFor(steps, ranges, i)).toBeNull()
    }
  })
})
