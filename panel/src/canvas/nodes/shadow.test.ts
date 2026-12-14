import { describe, expect, it } from 'vitest'
import { castShadow } from './draw'
import { LaneNode } from './LaneNode'
import { PNode } from './level2Nodes'
import { StateNode } from './StateNode'

// The approved design separates a node from the canvas with a soft drop shadow under its whole
// shape (title band included), in graph units, so it grows and shrinks with the zoom:
// a state 0 1px 3px rgba(0,0,0,.14), an any-time member 0 1px 2px rgba(0,0,0,.1), a level-2
// node 0 1px 3px rgba(0,0,0,.12). A lit node shows its ring instead.

/** the shadow fields a node sets on a context whose transform scales graph units by `a` */
function shadowOn(node: object, a: number) {
  const ctx = {
    shadowColor: 'transparent',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    getTransform: () => ({ a, b: 0, c: 0, d: a, e: 0, f: 0 }),
  }
  castShadow(node as never, ctx as unknown as CanvasRenderingContext2D)
  return { color: ctx.shadowColor, blur: ctx.shadowBlur, x: ctx.shadowOffsetX, y: ctx.shadowOffsetY }
}

describe('node shadow', () => {
  it('a plain state casts the design shadow: 1 down, 3 blur, black at .14', () => {
    expect(shadowOn(new StateNode('s'), 1)).toEqual({ color: 'rgba(0,0,0,0.14)', blur: 3, x: 0, y: 1 })
  })

  it('the shadow is in graph units: it scales with the zoom and the device pixels', () => {
    // zoom 1.5 on a 2x screen: the context maps one graph unit to 3 device px
    expect(shadowOn(new StateNode('s'), 3)).toEqual({ color: 'rgba(0,0,0,0.14)', blur: 9, x: 0, y: 3 })
  })

  it('an any-time member casts the lighter pill shadow', () => {
    expect(shadowOn(new LaneNode('e'), 1)).toEqual({ color: 'rgba(0,0,0,0.1)', blur: 2, x: 0, y: 1 })
  })

  it('a level-2 node casts its own shadow', () => {
    expect(shadowOn(new PNode('n'), 1)).toEqual({ color: 'rgba(0,0,0,0.12)', blur: 3, x: 0, y: 1 })
  })

  it('a lit node keeps its ring and casts no shadow', () => {
    const s = new StateNode('s')
    s.lit = true
    expect(shadowOn(s, 1).color).toBe('transparent')
    const l = new LaneNode('e')
    l.firedNow = true
    expect(shadowOn(l, 1).color).toBe('transparent')
    const p = new PNode('n')
    p.lit = true
    expect(shadowOn(p, 1).color).toBe('transparent')
  })
})
