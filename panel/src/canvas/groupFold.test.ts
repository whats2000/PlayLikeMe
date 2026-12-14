import { describe, expect, it, vi } from 'vitest'
import { autoFold, createGroupFold, foldPhase, type Foldable } from './groupFold'

const G = (key: string): Foldable => ({ key, fold: false, k: 0 })

describe('group fold', () => {
  it('toggle folds at once without motion, saves the choice and lays out again', () => {
    const save = vi.fn()
    const relayout = vi.fn()
    const f = createGroupFold({ save, relayout, motionMs: () => 0 })
    const g = G('g:any')
    f.toggle(g)
    expect(g.fold).toBe(true)
    expect(g.k).toBe(1)
    expect(save).toHaveBeenCalledWith('g:any', true)
    expect(relayout).toHaveBeenCalled()
    f.toggle(g)
    expect(g.fold).toBe(false)
    expect(g.k).toBe(0)
    expect(save).toHaveBeenLastCalledWith('g:any', false)
  })

  it('animates k evenly over the fold time (each step eases on its own, see foldPhase)', async () => {
    let now = 0
    const frames: (() => void)[] = []
    const f = createGroupFold({
      save: () => {},
      relayout: () => {},
      motionMs: () => 160,
      now: () => now,
      frame: (cb) => frames.push(cb),
    })
    const g = G('g')
    f.set(g, true, true)
    expect(g.fold).toBe(true)
    now = 80
    frames.shift()!()
    expect(g.k).toBeCloseTo(0.5, 5)
    now = 200
    frames.shift()!()
    expect(g.k).toBe(1)
    expect(frames).toHaveLength(0)
  })

  it('folds in two steps: the contents fade with the box at full size, then the box shrinks', () => {
    const at = (fold: boolean, k: number) => foldPhase({ key: 'g', fold, k })
    // folding: first half fades, second half shrinks
    expect(at(true, 0)).toEqual({ fade: 0, shrink: 0 })
    expect(at(true, 0.25).shrink).toBe(0)
    expect(at(true, 0.25).fade).toBeGreaterThan(0.5)
    expect(at(true, 0.5)).toEqual({ fade: 1, shrink: 0 })
    expect(at(true, 0.75).fade).toBe(1)
    expect(at(true, 0.75).shrink).toBeGreaterThan(0.5)
    expect(at(true, 1)).toEqual({ fade: 1, shrink: 1 })
    // opening (k going 1 -> 0): first the box grows, then the contents come back
    expect(at(false, 1)).toEqual({ fade: 1, shrink: 1 })
    expect(at(false, 0.75).fade).toBe(1)
    expect(at(false, 0.75).shrink).toBeLessThan(0.5)
    expect(at(false, 0.5)).toEqual({ fade: 1, shrink: 0 })
    expect(at(false, 0.25).shrink).toBe(0)
    expect(at(false, 0.25).fade).toBeLessThan(0.5)
    expect(at(false, 0)).toEqual({ fade: 0, shrink: 0 })
  })

  it('a reversal mid-way takes only the time left to go back', () => {
    let now = 0
    const frames: (() => void)[] = []
    const f = createGroupFold({ save: () => {}, relayout: () => {}, motionMs: () => 160, now: () => now, frame: (cb) => frames.push(cb) })
    const g = G('g')
    f.set(g, true, true)
    now = 40
    frames.shift()!()
    expect(g.k).toBeCloseTo(0.25, 5)
    f.set(g, false, true)
    // 40 ms later it is back open: the quarter it had gone, at the same pace
    now = 80
    while (frames.length) frames.shift()!()
    expect(g.k).toBe(0)
  })

  it('the arrow is the far left of the group title', () => {
    const f = createGroupFold({ save: () => {}, relayout: () => {}, motionMs: () => 0 })
    const box: [number, number, number, number] = [100, 50, 300, 200]
    expect(f.arrowHit(box, 30, 105, 60, 1)).toBe(true)
    expect(f.arrowHit(box, 30, 200, 60, 1)).toBe(false)
    expect(f.arrowHit(box, 30, 105, 120, 1)).toBe(false)
    // zoomed out the arrow keeps its screen size: 26 screen px at 50 % are 52 graph px
    expect(f.arrowHit(box, 30, 145, 60, 0.5)).toBe(true)
    // a title bar grown to 90 (zoomed out) has an arrow three times as wide
    expect(f.arrowHit(box, 90, 170, 130, 1)).toBe(true)
    expect(f.arrowHit(box, 90, 185, 130, 1)).toBe(false)
  })
})

describe('autoFold', () => {
  it('opens when one of its events fired at this step, folds when none did', () => {
    expect(autoFold({ user: null, firedNow: true, stepChanged: true })).toEqual({ fold: false, user: null })
    expect(autoFold({ user: null, firedNow: false, stepChanged: true })).toEqual({ fold: true, user: null })
  })
  it("the author's own fold wins until a step where one of its events fires", () => {
    expect(autoFold({ user: false, firedNow: false, stepChanged: true })).toEqual({ fold: false, user: false })
    expect(autoFold({ user: true, firedNow: true, stepChanged: false })).toEqual({ fold: true, user: true })
    expect(autoFold({ user: true, firedNow: true, stepChanged: true })).toEqual({ fold: false, user: null })
  })
})
