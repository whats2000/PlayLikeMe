import { describe, expect, it, vi } from 'vitest'
import { createNodeFold, NODE_FOLD_MS } from './nodeFold'
import { LiteGraph, setupLiteGraph } from './lg'
import { StateNode } from './nodes/StateNode'
import { PNode } from './nodes/level2Nodes'

// The approved demo's node collapse (graph.js `fold`): the body folds up into the title over
// 160 ms, eased out, while the node narrows to a pill just wide enough for its name; expanding
// plays it back. The layout and the wires follow every frame; a collapsed node is its title only.

setupLiteGraph()
const TH = () => LiteGraph.NODE_TITLE_HEIGHT

function clock() {
  let now = 0
  const frames: (() => void)[] = []
  return {
    at: (t: number) => {
      now = t
      for (const cb of frames.splice(0)) cb()
    },
    now: () => now,
    frame: (cb: () => void) => frames.push(cb),
  }
}

function state(): StateNode {
  const n = new StateNode('menu')
  n.sid = 'menu'
  n.size = [240, 160]
  return n
}

describe('node collapse', () => {
  it('folds in 160 ms, eased out: the body goes up into the title and the node narrows to its pill', () => {
    expect(NODE_FOLD_MS).toBe(160)
    const c = clock()
    const relayout = vi.fn()
    const f = createNodeFold({ relayout, motionMs: () => NODE_FOLD_MS, now: c.now, frame: c.frame })
    const n = state()
    const pill = n.pillW()
    expect(pill).toBeLessThan(240)
    f.set(n, true, true)
    expect(f.busy()).toBe(true)
    c.at(40)
    // a quarter of the time is well past a quarter of the way (ease out)
    expect(n.size[1]).toBeLessThan(160 * 0.6)
    expect(n.size[1]).toBeGreaterThan(0)
    expect(n.size[0]).toBeLessThan(240)
    expect(n.size[0]).toBeGreaterThan(pill)
    // still drawn with its body while it folds
    expect(n.flags.collapsed).toBeFalsy()
    expect(relayout).toHaveBeenCalled()
    c.at(160)
    expect(n.flags.collapsed).toBe(true)
    expect([...n.size]).toEqual([pill, 0])
    expect(f.busy()).toBe(false)
  })

  it('expands back to the size it had, from the title', () => {
    const c = clock()
    const f = createNodeFold({ relayout: () => {}, motionMs: () => NODE_FOLD_MS, now: c.now, frame: c.frame })
    const n = state()
    f.set(n, true, false)
    expect([...n.size]).toEqual([n.pillW(), 0])
    f.set(n, false, true)
    // unfolding: no longer the pill, the body grows from the title
    expect(n.flags.collapsed).toBe(false)
    c.at(40)
    expect(n.size[1]).toBeGreaterThan(160 * 0.4)
    expect(n.size[1]).toBeLessThan(160)
    c.at(160)
    expect([...n.size]).toEqual([240, 160])
    expect(n.ck).toBe(0)
  })

  it('turning back half way goes back from where it is, with no jump', () => {
    const c = clock()
    const f = createNodeFold({ relayout: () => {}, motionMs: () => NODE_FOLD_MS, now: c.now, frame: c.frame })
    const n = state()
    f.set(n, true, true)
    c.at(60)
    const h = n.size[1]
    f.set(n, false, true)
    c.at(61)
    expect(Math.abs(n.size[1] - h)).toBeLessThan(6)
    c.at(400)
    expect([...n.size]).toEqual([240, 160])
  })

  it('with reduced motion (0 ms) it is there at once', () => {
    const f = createNodeFold({ relayout: () => {}, motionMs: () => 0 })
    const n = state()
    f.set(n, true, true)
    expect(n.flags.collapsed).toBe(true)
    expect(f.busy()).toBe(false)
  })

  it('a collapsed node is its title only: no resize corner, and its |→ sits at the end of the pill', () => {
    const f = createNodeFold({ relayout: () => {}, motionMs: () => 0 })
    const n = state()
    n.pos = [100, 100]
    f.set(n, true, false)
    expect(n.findResizeDirection(100 + n.size[0] - 1, 100 - TH() + 1)).toBeUndefined()
    expect(n.enterHit(100 + n.size[0] - 8, 100 - TH() / 2)).toBe(true)
  })

  it('the dot at the left of the title is what folds a node (both levels)', () => {
    const n = state()
    n.pos = [100, 100]
    expect(n.dotHit(100 + 15, 100 - TH() / 2)).toBe(true)
    expect(n.dotHit(100 + 60, 100 - TH() / 2)).toBe(false)
    expect(n.dotHit(100 + 15, 100 + 10)).toBe(false)
    const p = new PNode('match')
    p.pos = [0, 50]
    expect(p.dotHit(15, 50 - TH() / 2)).toBe(true)
    expect(p.dotHit(15, 60)).toBe(false)
  })

  it('a level-2 node folds from its current size (its preview open or not) and its slots move to the title', () => {
    const c = clock()
    const f = createNodeFold({ relayout: () => {}, motionMs: () => NODE_FOLD_MS, now: c.now, frame: c.frame })
    const p = new PNode('match')
    p.cat = 'det'
    p.ins = [{ name: 'frame', type: 'image' }]
    p.outs = [{ name: 'ok', type: 'bool' }]
    p.m = 1
    p.pos = [0, 50]
    p.size = p.sizeAt(1)
    const open = p.slotPos(true, 0)
    f.set(p, true, true)
    c.at(160)
    expect([...p.size]).toEqual([p.pillW(), 0])
    expect(p.slotPos(true, 0)).toEqual([0, 50 - TH() / 2])
    expect(p.slotPos(false, 0)).toEqual([p.size[0], 50 - TH() / 2])
    f.set(p, false, false)
    expect([...p.size]).toEqual(p.sizeAt(1))
    expect(p.slotPos(true, 0)).toEqual(open)
  })
})
