import { describe, expect, it, vi } from 'vitest'
import { autoFold, createGroupFold, type Foldable } from './groupFold'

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

  it('animates k over the fold time, easing out', async () => {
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
    expect(g.k).toBeGreaterThan(0.5) // ease-out: past half way at half the time
    expect(g.k).toBeLessThan(1)
    now = 200
    frames.shift()!()
    expect(g.k).toBe(1)
    expect(frames).toHaveLength(0)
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
