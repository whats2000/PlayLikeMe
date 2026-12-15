import { afterEach, describe, expect, it } from 'vitest'
import { addSurface, boxTarget, hitTest, rectOf, sameTarget, seenOf, targetKey, targetName, type MarkTarget, type Surface } from './markTarget'

const offs: (() => void)[] = []
afterEach(() => {
  while (offs.length) offs.pop()!()
  document.body.innerHTML = ''
})

/** a surface that owns the square (x0, y0)-(x0+100, y0+100) and answers `t` there */
function square(x0: number, y0: number, t: MarkTarget, extra: Partial<Surface> = {}): Surface {
  const inside = (x: number, y: number) => x >= x0 && x < x0 + 100 && y >= y0 && y < y0 + 100
  return { hit: (x, y) => (inside(x, y) ? t : null), rect: () => null, ...extra }
}

describe('hitTest', () => {
  it('hitTest prefers frame pixels over the canvas', () => {
    const node: MarkTarget = { kind: 'node', ref: { kind: 'state', id: 'menu' }, name: 'menu' }
    const frame: MarkTarget = { kind: 'frame', frame: 'toy-0001/000003.png', box: [10, 20, 1, 1] }
    // registered canvas first: the order of registering does not matter, the kind does
    offs.push(addSurface('canvas', square(0, 0, node)))
    offs.push(addSurface('frame', square(50, 50, frame)))
    expect(hitTest(60, 60)).toEqual(frame)
    // off the frame, the canvas answers
    expect(hitTest(10, 10)).toEqual(node)
  })

  it('falls back to the closest [data-mark] element, named by data-mark-name', () => {
    document.body.innerHTML = '<div data-mark="timeline" data-mark-name="Timeline #3"><span id="in">x</span></div>'
    const inner = document.getElementById('in')!
    document.elementFromPoint = () => inner
    expect(hitTest(5, 5)).toEqual({ kind: 'dom', ref: 'timeline', name: 'Timeline #3' })
    // nothing markable under the point: no target at all
    document.elementFromPoint = () => document.body
    expect(hitTest(5, 5)).toBeNull()
  })

  it('a dragged box over a frame becomes frame pixels, elsewhere a box on the panel', () => {
    const frame: MarkTarget = { kind: 'frame', frame: 'f.png', box: [0, 0, 1, 1] }
    offs.push(
      addSurface(
        'frame',
        square(0, 0, frame, { boxed: (r) => (r.x < 100 ? { kind: 'frame', frame: 'f.png', box: [r.x * 2, r.y * 2, r.width * 2, r.height * 2] } : null) }),
      ),
    )
    expect(boxTarget({ x: 10, y: 10, width: 20, height: 5 })).toEqual({ kind: 'frame', frame: 'f.png', box: [20, 20, 40, 10] })
    expect(boxTarget({ x: 300, y: 10, width: 20, height: 5 })).toEqual({ kind: 'box', rect: { x: 300, y: 10, width: 20, height: 5 } })
  })

  it('rectOf asks the surfaces for nodes and frames, the document for a dom mark', () => {
    const at = { x: 1, y: 2, width: 3, height: 4 }
    offs.push(addSurface('canvas', { hit: () => null, rect: (t) => (t.kind === 'node' ? at : null) }))
    expect(rectOf({ kind: 'node', ref: { kind: 'state', id: 'menu' }, name: 'menu' })).toEqual(at)
    expect(rectOf({ kind: 'dom', ref: 'gone', name: 'x' })).toBeNull()
    expect(rectOf({ kind: 'box', rect: at })).toEqual(at)
  })

  it('sameTarget: one thing, however it was named', () => {
    expect(sameTarget({ kind: 'node', ref: { kind: 'state', id: 'a' }, name: 'a' }, { kind: 'node', ref: { kind: 'state', id: 'a' }, name: 'A' })).toBe(true)
    expect(sameTarget({ kind: 'dom', ref: 'timeline', name: 'a' }, { kind: 'dom', ref: 'log:1', name: 'a' })).toBe(false)
    expect(sameTarget({ kind: 'frame', frame: 'f', box: [0, 0, 2, 2] }, { kind: 'frame', frame: 'f', box: [0, 0, 2, 2] })).toBe(true)
  })
})

describe('seenOf: where a thing is, though scrolled or panned out of view', () => {
  const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height, left: x, top: y, right: x + width, bottom: y + height, toJSON: () => ({}) }) as DOMRect
  it('a surface gives the unclipped rect and the area it shows through', () => {
    const t: MarkTarget = { kind: 'node', ref: { kind: 'state', id: 'far' }, name: 'far' }
    const clip = { x: 0, y: 40, width: 500, height: 400 }
    offs.push(addSurface('canvas', { ...square(0, 0, t), full: () => ({ r: { x: 700, y: 100, width: 80, height: 30 }, clip }) }))
    expect(seenOf(t)).toEqual({ r: { x: 700, y: 100, width: 80, height: 30 }, clip })
  })
  it('a dom thing shows through the nearest scrolling box it sits in', () => {
    document.body.innerHTML = '<div id="sc" style="overflow-y:auto"><div data-mark="log:9">row</div></div>'
    const sc = document.getElementById('sc')!
    const row = document.querySelector<HTMLElement>('[data-mark="log:9"]')!
    sc.getBoundingClientRect = () => box(0, 300, 400, 200)
    row.getBoundingClientRect = () => box(0, 640, 400, 20)
    expect(seenOf({ kind: 'dom', ref: 'log:9', name: 'row' })).toEqual({ r: { x: 0, y: 640, width: 400, height: 20 }, clip: { x: 0, y: 300, width: 400, height: 200 } })
  })
  it('a thing not shown at all is null', () => {
    expect(seenOf({ kind: 'dom', ref: 'nowhere', name: 'x' })).toBeNull()
  })
})

describe('an area on the canvas: a dragged box kept in graph space', () => {
  const area: MarkTarget = { kind: 'area', level: 'states', box: [10, 20, 300, 100] }
  it('a drag that starts on the canvas is the canvas\'s (after the frame viewer\'s)', () => {
    offs.push(addSurface('canvas', { ...square(0, 0, area), boxed: (r) => (r.x < 100 ? area : null) }))
    expect(boxTarget({ x: 10, y: 10, width: 50, height: 50 })).toEqual(area)
    expect(boxTarget({ x: 500, y: 10, width: 50, height: 50 })).toEqual({ kind: 'box', rect: { x: 500, y: 10, width: 50, height: 50 } })
    const fr: MarkTarget = { kind: 'frame', frame: 'f', box: [0, 0, 1, 1] }
    offs.push(addSurface('frame', { ...square(0, 0, fr), boxed: () => fr }))
    expect(boxTarget({ x: 10, y: 10, width: 50, height: 50 })).toEqual(fr)
  })
  it('its rect is the canvas\'s answer; its key and name are its own', () => {
    offs.push(addSurface('canvas', { ...square(0, 0, area), rect: (t) => (t.kind === 'area' ? { x: 1, y: 2, width: 3, height: 4 } : null) }))
    expect(rectOf(area)).toEqual({ x: 1, y: 2, width: 3, height: 4 })
    expect(targetKey(area)).toBe('area:states:10,20,300,100')
    expect(targetName(area, (k) => k)).toBe('mk.area')
  })
})
