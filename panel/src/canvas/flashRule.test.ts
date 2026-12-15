import { describe, expect, it } from 'vitest'
import { flashesAt } from './flashRule'

const run = (...states: (string | null)[]) => states.map((state) => ({ state }))

// The demo draws the transition that just happened (graph.js:593) whenever the step landed on is
// the newest transition's own step or the one after it, and the view came from before it: a ← →
// step, a log row, a timeline click, several steps arriving at once.
describe('the newest transition draws itself in', () => {
  const s = run('a', 'a', 'b', 'b', 'b', 'c')
  it('on a step onto it, as before', () => {
    expect(flashesAt(s, 1, 2)).toBe(true)
  })
  it('on a jump that lands on it or one step past it, from before it', () => {
    expect(flashesAt(s, 0, 2)).toBe(true)
    expect(flashesAt(s, 0, 3)).toBe(true)
    expect(flashesAt(s, 3, 5)).toBe(true)
  })
  it('not when the jump lands two or more steps past it, nor when the view was already past it', () => {
    expect(flashesAt(s, 0, 4)).toBe(false)
    expect(flashesAt(s, 2, 3)).toBe(false)
    expect(flashesAt(s, 5, 2)).toBe(false)
  })
  it('steps with no state are skipped: the transition is where the new state shows', () => {
    expect(flashesAt(run('a', null, 'b'), 0, 2)).toBe(true)
    expect(flashesAt(run('a', null, 'a'), 0, 2)).toBe(false)
  })
  it('never with no view before (the first draw)', () => {
    expect(flashesAt(s, -1, 2)).toBe(false)
  })
})
