import { afterEach, describe, expect, it } from 'vitest'
import { env } from '../env'
import { PNode } from './level2Nodes'
import { StateNode } from './StateNode'

// A live run moves to a new frame every step. Until its picture has loaded, the preview keeps the
// last one it drew instead of blinking to the "…" placeholder and back.
function draw(n: PNode): { images: unknown[]; texts: string[] } {
  const images: unknown[] = []
  const texts: string[] = []
  const ctx = new Proxy({} as Record<string, unknown>, {
    get(t, k: string) {
      if (k in t) return t[k]
      if (k === 'measureText') return (s: string) => ({ width: s.length * 6 })
      if (k === 'fillText') return (s: string) => texts.push(s)
      if (k === 'drawImage') return (im: unknown) => images.push(im)
      return () => {}
    },
    set(t, k: string, v) {
      t[k] = v
      return true
    },
  })
  ;(n as unknown as { drawPreview(c: unknown, x: number, y: number, w: number, h: number): void }).drawPreview(ctx, 0, 0, 200, 120)
  return { images, texts }
}
const saved = { img: env.img, failed: env.failed }
afterEach(() => {
  env.img = saved.img
  env.failed = saved.failed
})

describe('level 2 preview while the next frame loads', () => {
  const a = { naturalWidth: 640, naturalHeight: 360 } as HTMLImageElement
  const b = { naturalWidth: 640, naturalHeight: 360 } as HTMLImageElement

  it('keeps drawing the last picture, then switches when the new one is in', () => {
    const loaded = new Map<string, HTMLImageElement>([['run/x/a', a]])
    env.img = (ref: string) => loaded.get(ref) ?? null
    env.failed = () => false
    const n = new PNode('frame')
    n.cat = 'frame'
    n.frame = 'run/x/a'
    expect(draw(n).images).toEqual([a])
    n.frame = 'run/x/b'
    const mid = draw(n)
    expect(mid.images).toEqual([a])
    expect(mid.texts).not.toContain('…')
    loaded.set('run/x/b', b)
    expect(draw(n).images).toEqual([b])
  })

  it('a frame that failed to load still says so', () => {
    env.img = (ref: string) => (ref === 'run/x/a' ? a : null)
    env.failed = (ref: string) => ref === 'run/x/b'
    const n = new PNode('frame')
    n.cat = 'frame'
    n.frame = 'run/x/a'
    draw(n)
    n.frame = 'run/x/b'
    const r = draw(n)
    expect(r.images).toEqual([])
    expect(r.texts).toContain(env.t('canvas.noFrame'))
  })

  it('no frame at all is not covered by an old picture', () => {
    env.img = () => a
    env.failed = () => false
    const n = new PNode('frame')
    n.cat = 'frame'
    n.frame = 'run/x/a'
    draw(n)
    n.frame = null
    expect(draw(n).images).toEqual([])
  })
})

describe('level 1 state node while the next frame loads', () => {
  const a = { naturalWidth: 640, naturalHeight: 360 } as HTMLImageElement
  const b = { naturalWidth: 640, naturalHeight: 360 } as HTMLImageElement
  function paint(n: StateNode): { images: unknown[]; texts: string[] } {
    const images: unknown[] = []
    const texts: string[] = []
    const ctx = new Proxy({} as Record<string, unknown>, {
      get(t, k: string) {
        if (k in t) return t[k]
        if (k === 'measureText') return (s: string) => ({ width: s.length * 6 })
        if (k === 'fillText') return (s: string) => texts.push(s)
        if (k === 'drawImage') return (im: unknown) => images.push(im)
        return () => {}
      },
      set(t, k: string, v) {
        t[k] = v
        return true
      },
    })
    n.onDrawForeground(ctx as unknown as CanvasRenderingContext2D)
    return { images, texts }
  }

  it('keeps the last picture instead of blinking to …, then shows the new one', () => {
    const loaded = new Map<string, HTMLImageElement>([['run/x/a', a]])
    env.img = (ref: string) => loaded.get(ref) ?? null
    env.failed = () => false
    const n = new StateNode('s')
    n.src = 'now'
    n.frame = 'run/x/a'
    expect(paint(n).images).toEqual([a])
    n.frame = 'run/x/b'
    const mid = paint(n)
    expect(mid.images).toEqual([a])
    expect(mid.texts).not.toContain('…')
    loaded.set('run/x/b', b)
    expect(paint(n).images).toEqual([b])
  })
})
