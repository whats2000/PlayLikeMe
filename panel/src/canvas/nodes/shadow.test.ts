import { describe, expect, it } from 'vitest'
import { castShadow, nodeEdge } from './draw'
import { LaneNode } from './LaneNode'
import { PNode } from './level2Nodes'
import { StateNode } from './StateNode'

// The approved design separates a node from the canvas with a CSS drop shadow under its whole
// shape (title band included): a state 0 1px 3px rgba(0,0,0,.14), an any-time member 0 1px 2px
// rgba(0,0,0,.1), a level-2 node 0 1px 3px rgba(0,0,0,.12). A lit node shows its ring instead.
// As the board renders it, that edge stays a crisp line when zoomed out: the drop is never under
// one device pixel, and a faint 1 device px line (black at .06) rings the node up to zoom 1,
// fading as 1/zoom² past it, where the soft shadow carries the edge on its own.

interface Call {
  op: string
  args: number[]
  strokeStyle?: string
  lineWidth?: number
}

/** a context that records what is drawn; its transform scales graph units by `a` */
function fakeCtx(a: number) {
  const calls: Call[] = []
  const ctx = {
    shadowColor: 'transparent',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    strokeStyle: '',
    lineWidth: 1,
    getTransform: () => ({ a, b: 0, c: 0, d: a, e: 0, f: 0 }),
    save: () => {},
    restore: () => {},
    beginPath: () => calls.push({ op: 'beginPath', args: [] }),
    roundRect: (...args: number[]) => calls.push({ op: 'roundRect', args }),
    stroke: () => calls.push({ op: 'stroke', args: [], strokeStyle: ctx.strokeStyle, lineWidth: ctx.lineWidth }),
  }
  return { ctx, calls }
}

function shadowOn(node: object, a: number) {
  const { ctx } = fakeCtx(a)
  castShadow(node as never, ctx as unknown as CanvasRenderingContext2D)
  return { color: ctx.shadowColor, blur: ctx.shadowBlur, x: ctx.shadowOffsetX, y: ctx.shadowOffsetY }
}

function edgeOf(node: object, a: number, dpr = 1) {
  const { ctx, calls } = fakeCtx(a)
  nodeEdge(node as never, ctx as unknown as CanvasRenderingContext2D, dpr)
  return calls.filter((c) => c.op === 'stroke')
}

const near = (v: number, want: number) => expect(v).toBeCloseTo(want, 6)

describe('node shadow', () => {
  it('a plain state casts the design shadow: 1 down, 3 blur, black at .14', () => {
    expect(shadowOn(new StateNode('s'), 1)).toEqual({ color: 'rgba(0,0,0,0.14)', blur: 3, x: 0, y: 1 })
  })

  it('the shadow is in graph units: it scales with the zoom and the device pixels', () => {
    // zoom 1.5 on a 2x screen: the context maps one graph unit to 3 device px
    expect(shadowOn(new StateNode('s'), 3)).toEqual({ color: 'rgba(0,0,0,0.14)', blur: 9, x: 0, y: 3 })
  })

  it('zoomed out, the drop never goes under one device pixel, so the edge under the node stays crisp', () => {
    const s = shadowOn(new StateNode('s'), 0.28)
    near(s.y, 1)
    near(s.blur, 0.84)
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

describe('node edge line', () => {
  it('up to zoom 1 a 1 device px line, black at .06, rings the whole node just outside its edge', () => {
    for (const [a, dpr] of [
      [0.28, 1],
      [1, 1],
      [2, 2],
    ]) {
      const n = new StateNode('s')
      n.size = [200, 150]
      const st = edgeOf(n, a, dpr)
      expect(st).toHaveLength(1)
      expect(st[0].strokeStyle).toBe('rgba(0,0,0,0.06)')
      near(st[0].lineWidth!, 1 / a)
    }
  })

  it('the line follows the node shape, title band included, half a device px out', () => {
    const n = new StateNode('s')
    n.size = [200, 150]
    // litegraph measures every node at the start of a frame
    n.updateArea(undefined as never)
    const { ctx, calls } = fakeCtx(2)
    nodeEdge(n as never, ctx as unknown as CanvasRenderingContext2D, 1)
    const rect = calls.find((c) => c.op === 'roundRect')!
    const th = 30
    const e = 0.25
    expect(rect.args.slice(0, 4).map((v) => +v.toFixed(6))).toEqual([-e, -th - e, 200 + 2 * e, 150 + th + 2 * e])
  })

  it('past zoom 1 it fades as 1/zoom², and the shadow carries the edge', () => {
    const st = edgeOf(new StateNode('s'), 2, 1)
    expect(st[0].strokeStyle).toBe('rgba(0,0,0,0.015)')
  })

  it('a lit node draws no line: its ring is the edge', () => {
    const s = new StateNode('s')
    s.lit = true
    expect(edgeOf(s, 1)).toHaveLength(0)
  })

  it('an any-time member draws the line too (its edge reads like a state on the group tint)', () => {
    const l = new LaneNode('e')
    l.size = [200, 62]
    expect(edgeOf(l, 1)[0]?.strokeStyle).toBe('rgba(0,0,0,0.06)')
  })

  it('a level-2 node draws no line: on its group tint the board shows the soft shadow alone', () => {
    // with the line, at its fit (zoom 1, edge on a pixel boundary) the edge was 24 levels under
    // the tint beside it and 32 under it; the board's is about 10 and 20
    const p = new PNode('n')
    p.size = [200, 58]
    expect(edgeOf(p, 1)).toHaveLength(0)
    expect(shadowOn(p, 1).color).toBe('rgba(0,0,0,0.12)')
  })
})
