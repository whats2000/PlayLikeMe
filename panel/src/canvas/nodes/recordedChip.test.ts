import { afterEach, describe, expect, it } from 'vitest'
import { env } from '../env'
import { PNode } from './level2Nodes'

// The demo marks a Frame node's picture from an earlier run with the 上次 corner chip (graph.js:608,
// tagChip when pf), as level 1's state nodes do; a frame from an earlier step of this run is only
// dimmed.
function texts(n: PNode): string[] {
  const out: string[] = []
  const ctx = new Proxy({} as Record<string, unknown>, {
    get(t, k: string) {
      if (k in t) return t[k]
      if (k === 'measureText') return (s: string) => ({ width: s.length * 6 })
      if (k === 'fillText') return (s: string) => out.push(s)
      return () => {}
    },
    set(t, k: string, v) {
      t[k] = v
      return true
    },
  })
  ;(n as unknown as { drawPreview(c: unknown, x: number, y: number, w: number, h: number): void }).drawPreview(ctx, 0, 0, 200, 120)
  return out
}
const img = env.img
afterEach(() => {
  env.img = img
})

describe('level 2: a Frame node with a picture from an earlier run', () => {
  it('carries the chip; one from an earlier step of this run does not', () => {
    env.img = () => ({ naturalWidth: 640, naturalHeight: 360 }) as HTMLImageElement
    const n = new PNode('frame')
    n.cat = 'frame'
    n.frame = 'run/x/f'
    n.dim = true
    expect(texts(n)).not.toContain(env.t('canvas.recorded'))
    n.recorded = true
    expect(texts(n)).toContain(env.t('canvas.recorded'))
  })
})
