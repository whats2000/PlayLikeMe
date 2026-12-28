import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LiteGraph, setupLiteGraph } from '../lg'
import { env } from '../env'
import { codeHit, codeSpan } from './codeMark'
import { LaneNode } from './LaneNode'
import { PNode } from './level2Nodes'
import { StateNode } from './StateNode'

// The </> in a title: what runs the scenario's own code, in the fixed order
// `name … ❗ 14s </> |→` (state), and at the right end of any other title.

setupLiteGraph()

interface Said {
  text: string
  x: number
}
/** a canvas context that only remembers its words and the colours it stroked with (6 units a letter) */
function pen() {
  const said: Said[] = []
  const strokes: string[] = []
  const ctx = new Proxy({} as Record<string, unknown>, {
    get: (o, k: string) => {
      if (k === 'measureText') return (s: string) => ({ width: s.length * 6 })
      if (k === 'fillText') return (text: string, x: number) => said.push({ text, x })
      if (k === 'stroke') return () => strokes.push(String(o.strokeStyle))
      return k in o ? o[k] : () => {}
    },
    set: (o, k: string, v) => ((o[k] = v), true),
  })
  return { ctx: ctx as unknown as CanvasRenderingContext2D, said, strokes }
}
function state(codes: string[], w = 240): StateNode {
  const n = new StateNode('menu')
  n.pos = [0, 0]
  n.size = [w, 160]
  n.codes = codes
  n.dwell = 14_000
  n.badge = 'bad'
  return n
}
const TH = () => LiteGraph.NODE_TITLE_HEIGHT
const draw = (n: StateNode | LaneNode | PNode, p = pen()) => (n.onDrawTitleText(p.ctx, TH(), [n.size[0], n.size[1]]), p)

beforeEach(() => void (env.code = 'own'))
afterEach(() => void (env.code = null))

describe('the </> of a state', () => {
  it('sits between the time and the |→, after the ❗', () => {
    const n = state(['local.next_move'])
    const { said } = draw(n)
    const time = said.find((s) => s.text === n.drawnDwell)!
    const [a, b] = codeSpan(n)!
    expect(b - a).toBe(22)
    expect(n.drawnDwell).toBe('14s')
    expect(n.badgeSpan()![1]).toBeLessThanOrEqual(time.x - 18)
    // (the time is written up to x)
    expect(time.x).toBeLessThanOrEqual(a)
    expect(b).toBeLessThanOrEqual(240 - n.enterW() - 2)
  })
  it('is pressed over the title\'s height, and nothing beside it is', () => {
    const n = state(['local.next_move'])
    n.pos = [100, 50]
    draw(n)
    const [a, b] = codeSpan(n)!
    expect(a).toBeGreaterThan(100)
    const y = 50 - TH() / 2
    expect(codeHit(n, (a + b) / 2, y)).toBe(true)
    expect(n.enterHit((a + b) / 2, y)).toBe(false)
    expect(n.badgeHit((a + b) / 2, y)).toBe(false)
    expect(codeHit(n, (a + b) / 2, 60)).toBe(false)
    expect(codeHit(n, a - 1, y)).toBe(false)
    expect(n.badgeSpan()![1]).toBeLessThanOrEqual(a)
  })
  it('says how many when there are several', () => {
    const n = state(['local.next_move', 'local.solved'])
    const { said } = draw(n)
    const [a, b] = codeSpan(n)!
    expect(b - a).toBe(32)
    expect(said.map((s) => s.text)).toContain('2')
    expect(b).toBeLessThanOrEqual(240 - n.enterW() - 2)
  })
  it('when room is short the time goes first, then the name is cut; the mark stays', () => {
    const n = state(['local.next_move'], 150)
    const { said } = draw(n)
    expect(n.drawnDwell).toBe('')
    expect(codeSpan(n)).not.toBeNull()
    n.title = 'a very long name of a state'
    said.length = 0
    n.onDrawTitleText(pen().ctx, TH(), [150, 160])
    const p = draw(n)
    expect(p.said[0]!.text).toMatch(/^a.*…$/)
    expect(codeSpan(n)).not.toBeNull()
  })
  it('collapsed, its pill makes room for it', () => {
    const plain = state([]).pillW()
    expect(state(['local.a']).pillW() - plain).toBeGreaterThanOrEqual(22)
    expect(state(['local.a', 'local.b']).pillW() - plain).toBeGreaterThanOrEqual(32)
  })
  it('is amber while the scenario waits to be trusted, quiet after', () => {
    env.code = 'waits'
    expect(draw(state(['local.a'])).strokes).toContain(env.pal.warn)
    env.code = 'own'
    expect(draw(state(['local.a'])).strokes).not.toContain(env.pal.warn)
  })
  it('is not there with no code of its own, nor with an engine that knows none', () => {
    const none = state([])
    draw(none)
    expect(codeSpan(none)).toBeNull()
    env.code = null
    const n = state(['local.a'])
    draw(n)
    expect(codeSpan(n)).toBeNull()
    expect(n.pillW()).toBe(state([]).pillW())
  })
})

describe('the </> of an any-time event and of a level 2 node', () => {
  it('sits at the right end of the title', () => {
    const lane = new LaneNode('close_hint')
    lane.size = [200, 30]
    lane.codes = ['local.hint']
    const node = new PNode('next_move')
    node.size = [200, 60]
    node.spec = { node: 'local.next_move', params: {}, template: null, as: null, irreversible: false }
    for (const n of [lane, node]) {
      n.pos = [0, 0]
      draw(n)
      const [a, b] = codeSpan(n)!
      expect(b).toBe(196)
      expect(a).toBe(174)
    }
  })
  it('no corner of an any-time event resizes under it', () => {
    const n = new LaneNode('close_hint')
    n.pos = [0, 0]
    n.size = [200, 30]
    n.codes = ['local.hint']
    draw(n)
    expect(n.findResizeDirection(195, -TH() + 1)).toBeUndefined()
  })
  it('a node in another node\'s settings counts too', () => {
    const n = new PNode('any')
    n.spec = { node: 'logic.any', params: { of: [{ node: 'local.a' }, { node: 'local.b' }] }, template: null, as: null, irreversible: false }
    expect(n.codes).toEqual(['local.a', 'local.b'])
  })
})
