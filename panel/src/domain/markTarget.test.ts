import { afterEach, describe, expect, it } from 'vitest'
import { addSurface, boxTarget, chooseAnchor, hitTest, markable, markableAt, mostlyOn, placeOn, rectOf, sameTarget, seenOf, targetKey, targetName, type MarkTarget, type Surface } from './markTarget'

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
    document.body.innerHTML = '<div data-region="timeline"><div data-mark="timeline" data-mark-name="Timeline #3"><span id="in">x</span></div></div>'
    const inner = document.getElementById('in')!
    document.elementFromPoint = () => inner
    expect(hitTest(5, 5)).toEqual({ kind: 'dom', ref: 'timeline', name: 'Timeline #3' })
    // nothing markable under the point: no target at all
    document.elementFromPoint = () => document.body
    expect(hitTest(5, 5)).toBeNull()
  })

  it('over a scenario\'s code: a line is marked, its tabs, search and 問 AI keep working', () => {
    document.body.innerHTML =
      '<div class="work"><div class="cr"><div class="cr-h"><button role="tab" id="tab">a.py</button></div><div class="cm-line" data-mark="code:v1:nodes/a.py:1-1" data-mark-name="a.py 1">x<button class="cr-ask" id="ask"></button></div><div class="cr-find"><button id="next"></button></div></div></div>'
    document.elementFromPoint = () => document.querySelector('.cm-line')
    expect(hitTest(1, 1)).toEqual({ kind: 'dom', ref: 'code:v1:nodes/a.py:1-1', name: 'a.py 1' })
    for (const id of ['tab', 'ask', 'next']) expect([id, markable(document.getElementById(id))]).toEqual([id, false])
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

const rect = (x: number, y: number, width: number, height: number) => ({ x, y, width, height, left: x, top: y, right: x + width, bottom: y + height, toJSON: () => ({}) }) as DOMRect
/** give an element a fixed client rect (jsdom lays nothing out) */
const place = (el: Element, x: number, y: number, w: number, h: number) => ((el as HTMLElement).getBoundingClientRect = () => rect(x, y, w, h))

describe('a free box anchors to the most specific thing it surrounds', () => {
  it('chooseAnchor: the largest part the box surrounds (its edges), else the smallest that holds it (its corner), else none', () => {
    const crumb = { ref: 'breadcrumb', name: 'home', r: { x: 10, y: 50, width: 60, height: 20 } }
    const canvas = { ref: 'region:canvas', name: 'Canvas', r: { x: 0, y: 40, width: 800, height: 500 }, hold: true }
    const word = { ref: 'x', name: 'h', r: { x: 12, y: 52, width: 10, height: 10 } }
    expect(chooseAnchor({ x: 5, y: 45, width: 70, height: 30 }, [canvas, crumb, word])).toEqual({ ref: 'breadcrumb', name: 'home', fit: 'edges', d: [-5, -5, 5, 5] })
    // inside a bigger thing, surrounding nothing: kept at its offset from that thing's corner, its own size
    expect(chooseAnchor({ x: 300, y: 200, width: 40, height: 20 }, [canvas, crumb])).toEqual({ ref: 'region:canvas', name: 'Canvas', fit: 'corner', d: [300, 160, 40, 20] })
    // a holder only (hold) is never "surrounded"
    expect(chooseAnchor({ x: -10, y: 0, width: 900, height: 600 }, [canvas])).toBeNull()
    expect(chooseAnchor({ x: 900, y: 900, width: 10, height: 10 }, [canvas, crumb])).toBeNull()
  })

  it('placeOn: edges follow the thing as it moves and grows; a corner follows its moves at its own size', () => {
    expect(placeOn({ x: 10, y: 84, width: 80, height: 20 }, 'edges', [-5, -5, 5, 5])).toEqual({ x: 5, y: 79, width: 90, height: 30 })
    expect(placeOn({ x: 0, y: 74, width: 800, height: 500 }, 'corner', [300, 160, 40, 20])).toEqual({ x: 300, y: 234, width: 40, height: 20 })
  })

  it('a box drawn around the breadcrumb is kept around it, even over the canvas, and follows it when the layout moves', () => {
    document.body.innerHTML = '<div data-region="canvas"><nav class="bc"><span class="bc-tx">home</span></nav></div>'
    const cvEl = document.querySelector('[data-region="canvas"]')!
    const bc = document.querySelector('.bc')!
    place(cvEl, 0, 40, 800, 500)
    place(bc, 10, 50, 60, 20)
    // the canvas would take it as graph space; the breadcrumb it surrounds is more specific
    const area: MarkTarget = { kind: 'area', level: 'states', box: [0, 0, 1, 1] }
    offs.push(addSurface('canvas', { ...square(0, 0, area), boxed: () => area }))
    const tg = boxTarget({ x: 5, y: 45, width: 70, height: 30 })
    expect(tg).toEqual({ kind: 'around', ref: 'breadcrumb', name: 'home', fit: 'edges', d: [-5, -5, 5, 5] })
    expect(rectOf(tg)).toEqual({ x: 5, y: 45, width: 70, height: 30 })
    // a header above grew by 34 px: the breadcrumb moved down, the box with it
    place(bc, 10, 84, 60, 20)
    expect(rectOf(tg)).toEqual({ x: 5, y: 79, width: 70, height: 30 })
    // re-rendered: found again by what it is
    document.body.innerHTML = '<div data-region="canvas"><nav class="bc"><span class="bc-tx">home</span></nav></div>'
    place(document.querySelector('.bc')!, 20, 60, 60, 20)
    expect(rectOf(tg)).toEqual({ x: 15, y: 55, width: 70, height: 30 })
    // gone: no rect (its badge says so)
    document.body.innerHTML = ''
    expect(rectOf(tg)).toBeNull()
    expect(seenOf(tg)).toBeNull()
    expect(targetName(tg, (k) => k)).toBe('mk.box · home')
    expect(targetKey(tg)).toBe('around:breadcrumb:-5,-5,5,5')
  })

  it('a box on bare canvas is still graph space; a box inside the frame viewer still frame pixels', () => {
    document.body.innerHTML = '<div data-region="canvas"><nav class="bc">home</nav></div>'
    place(document.querySelector('[data-region="canvas"]')!, 0, 40, 800, 500)
    place(document.querySelector('.bc')!, 10, 50, 60, 20)
    const area: MarkTarget = { kind: 'area', level: 'states', box: [0, 0, 1, 1] }
    offs.push(addSurface('canvas', { ...square(0, 0, area), boxed: () => area }))
    expect(boxTarget({ x: 300, y: 200, width: 40, height: 20 })).toEqual(area)
    const fr: MarkTarget = { kind: 'frame', frame: 'f', box: [0, 0, 1, 1] }
    offs.push(addSurface('frame', { ...square(0, 0, fr), boxed: () => fr }))
    expect(boxTarget({ x: 5, y: 45, width: 70, height: 30 })).toEqual(fr)
  })

  it('a box in blank inspector space anchors to the inspector pane, not the screen', () => {
    document.body.innerHTML = '<aside data-region="inspector" aria-label="Inspector"><div class="ib"></div></aside>'
    place(document.querySelector('[data-region="inspector"]')!, 800, 40, 400, 600)
    const tg = boxTarget({ x: 850, y: 300, width: 50, height: 20 })
    expect(tg).toEqual({ kind: 'around', ref: 'region:inspector', name: 'Inspector', fit: 'corner', d: [50, 260, 50, 20] })
    place(document.querySelector('[data-region="inspector"]')!, 700, 40, 500, 600)
    expect(rectOf(tg)).toEqual({ x: 750, y: 300, width: 50, height: 20 })
  })
})

describe('every named part of the panel can be marked, found again by what it is', () => {
  const at = (el: Element | null) => (document.elementFromPoint = () => el)
  it('the breadcrumb, the inspector header, a section, a key-value block, an alert, the log header, review cards and rows, the review pill', () => {
    document.body.innerHTML = `
      <div data-region="titlebar"><div class="st"><span class="st-tx">Running</span></div><button class="vc">v3</button><button id="tbx">x</button></div>
      <div class="rvb"><b class="rvb-t">Review 3</b></div>
      <div class="work">
        <div data-region="canvas"><nav class="bc"><span class="bc-tx">home</span></nav><div class="cc"><button id="zin">+</button></div><button class="gc-rvc" data-settings="true">2 here</button></div>
        <section data-region="inspector"><header class="ih"><span class="ih-t">menu</span><span class="ih-sub">state</span><span class="ih-btns"><button id="close">x</button></span></header>
          <div class="ib"><div class="alert"><span>Stuck</span></div><div class="sec">Conditions <span class="n">2</span></div><div class="kv"><span>a</span><span>1</span></div><div id="blank"></div>
          <div class="ic-card" data-i="1" data-of="3"><div class="ic-k"><b>raise bar</b></div></div><button class="ic-row"><span class="ic-no">2</span><span class="ic-rs">menu · raise bar</span></button></div></section>
      </div>
      <section data-region="log"><div class="evf"><input></div></section>
      <div data-region="timeline"><button data-log-button id="lb">log</button><span class="hs"><span class="hs-tx">2s</span></span></div>
      <div data-region="health"><span class="hb">ok</span></div>`
    at(document.querySelector('.bc-tx'))
    expect(hitTest(1, 1)).toEqual({ kind: 'dom', ref: 'breadcrumb', name: 'home' })
    at(document.querySelector('.ih-sub'))
    expect(hitTest(1, 1)).toEqual({ kind: 'dom', ref: 'inspector-header', name: 'menu state' })
    at(document.querySelector('.sec .n'))
    expect(hitTest(1, 1)).toEqual({ kind: 'dom', ref: 'section:Conditions 2', name: 'Conditions 2' })
    at(document.querySelector('.kv span'))
    expect(hitTest(1, 1)).toMatchObject({ kind: 'dom', ref: 'kv:a1' })
    at(document.querySelector('.alert span'))
    expect(hitTest(1, 1)).toEqual({ kind: 'dom', ref: 'alert:Stuck', name: 'Stuck' })
    at(document.querySelector('.evf input'))
    expect(hitTest(1, 1)).toMatchObject({ kind: 'dom', ref: 'log-header' })
    at(document.querySelector('.ic-k b'))
    expect(hitTest(1, 1)).toEqual({ kind: 'dom', ref: 'review-card:raise bar', name: 'Review card 1/3' })
    at(document.querySelector('.ic-rs'))
    expect(hitTest(1, 1)).toEqual({ kind: 'dom', ref: 'review-row:2menu · raise bar', name: 'Change 2: menu · raise bar' })
    at(document.querySelector('.gc-rvc'))
    expect(hitTest(1, 1)).toEqual({ kind: 'dom', ref: 'review-pill', name: 'Scenario settings mark' })
    // the corner pill of other changes is named by its words
    document.querySelector('.gc-rvc')!.removeAttribute('data-settings')
    expect(hitTest(1, 1)).toEqual({ kind: 'dom', ref: 'review-pill', name: '2 here' })
    // of the title bar, only the status and the version chip: each says what it is about
    at(document.querySelector('.st-tx'))
    expect(hitTest(1, 1)).toEqual({ kind: 'dom', ref: 'status', name: 'Running' })
    expect(markable(document.querySelector('.st-tx'))).toBe(true)
    at(document.querySelector('.vc'))
    expect(hitTest(1, 1)).toEqual({ kind: 'dom', ref: 'versions', name: 'v3' })
    // only the work area, the log and the timeline are marked otherwise: not the rest of the title
    // bar, the review bar above the work area, the health strip; nor, inside, the zoom controls, the
    // inspector header's buttons, the log button, the connection dot, blank space
    for (const sel of ['#tbx', '.rvb-t', '.hb', '#zin', '#close', '#lb', '.hs-tx']) {
      at(document.querySelector(sel))
      expect([sel, hitTest(1, 1)]).toEqual([sel, null])
      expect([sel, markable(document.querySelector(sel))]).toEqual([sel, false])
    }
    // blank pane space is marking's (a press there does nothing), but no target
    at(document.getElementById('blank'))
    expect(hitTest(1, 1)).toBeNull()
    expect(markable(document.getElementById('blank'))).toBe(true)
    // found again by what it is: a section by its words
    const sec = document.querySelector('.sec')!
    place(sec, 800, 300, 400, 22)
    expect(rectOf({ kind: 'dom', ref: 'section:Conditions 2', name: 'Conditions 2' })).toEqual({ x: 800, y: 300, width: 400, height: 22 })
    expect(rectOf({ kind: 'dom', ref: 'section:Actions 1', name: 'x' })).toBeNull()
    place(document.querySelector('.bc')!, 10, 50, 60, 20)
    expect(rectOf({ kind: 'dom', ref: 'breadcrumb', name: 'home' })).toEqual({ x: 10, y: 50, width: 60, height: 20 })
    // the zoom controls are no click target, but a box drawn around them stays around them
    const cc = document.querySelector('.cc')!
    place(cc, 600, 50, 120, 28)
    expect(boxTarget({ x: 596, y: 46, width: 128, height: 36 })).toMatchObject({ kind: 'around', ref: 'canvas-controls', fit: 'edges' })
  })

  it('markableAt: the innermost markable thing around an element (a [data-mark] or a named part)', () => {
    document.body.innerHTML = '<div class="work"><div data-region="inspector"><div class="ib"><div data-mark="rule:states.a.events.go@3" data-mark-name="go"><span id="w">go</span><div class="sec" id="s">x</div></div></div></div></div>'
    expect(markableAt(document.getElementById('w'))?.dataset.mark).toBe('rule:states.a.events.go@3')
    expect(markableAt(document.getElementById('s'))?.className).toBe('sec')
    expect(markableAt(document.body)).toBeNull()
  })

  it('a timeline step and a frame point are surfaces\' answers, with keys and names of their own', () => {
    const st: MarkTarget = { kind: 'step', ref: '#7', seq: 7, name: 'Timeline #7' }
    offs.push(addSurface('strip', { ...square(0, 0, st), rect: (t) => (t.kind === 'step' ? { x: 1, y: 2, width: 8, height: 20 } : null) }))
    expect(hitTest(5, 5)).toEqual(st)
    expect(rectOf(st)).toEqual({ x: 1, y: 2, width: 8, height: 20 })
    expect(targetKey(st)).toBe('step:7')
    expect(targetName(st, (k) => k)).toBe('Timeline #7')
    const pt: MarkTarget = { kind: 'frame', frame: 'f.png', box: [92, 42, 16, 16], at: [100, 50] }
    expect(targetKey(pt)).toBe('frame:f.png:@100,50')
    expect(targetName(pt, (k, a) => `${k}${JSON.stringify(a ?? {})}`)).toBe('mk.point{"p":"(100, 50)"}')
    const lb: MarkTarget = { kind: 'frame', frame: 'f.png', box: [1, 2, 3, 4], label: 'ok button' }
    expect(targetName(lb, (k) => k)).toBe('mk.box ok button')
  })
})

describe('the incident flyout is marked as the inspector is', () => {
  const at = (el: Element | null) => (document.elementFromPoint = () => el)
  /** the canvas with its zoom controls, the inspector, and the report out beside it over the canvas */
  function page(shut = false) {
    document.body.innerHTML = `
      <div class="work">
        <div data-region="canvas" aria-label="Canvas"><div class="cc" aria-label="controls"><button>+</button></div></div>
        <section data-region="inspector" aria-label="Inspector"><header class="ih"><span class="ih-t">#6</span></header><div class="ib"><div class="sec">Rules</div></div></section>
        <aside id="incident-flyout" data-region="incident" aria-label="Incident report" ${shut ? 'inert' : ''}>
          <header class="fly-h"><span class="fly-t">Incident #6</span><span class="fly-s">· cannot tell the screen</span><button id="x">x</button></header>
          <div class="ib rep">
            <div class="rep-big" id="big" aria-label="#6 · gave up · cannot tell the screen"><img alt=""></div>
            <div role="listbox"><div class="rep-g" role="group"><div class="rep-gh" id="gh">Start</div>
              <button class="rep-t" id="kf" role="option" aria-label="#3 · menu · last recognised"><span class="rep-n">3</span></button></div></div>
            <div class="kv"><span>Kind</span><span>cannot tell the screen</span></div>
            <div id="blank"></div></div>
        </aside>
      </div>`
    const q = (s: string) => document.querySelector(s)!
    place(q('[data-region="canvas"]'), 0, 40, 620, 700)
    place(q('.cc'), 300, 60, 120, 28)
    place(q('[data-region="inspector"]'), 620, 40, 380, 700)
    place(q('#incident-flyout'), 340, 40, 280, 700)
    place(q('.fly-h'), 340, 40, 280, 36)
    place(q('#big'), 350, 84, 260, 146)
    place(q('#gh'), 350, 250, 60, 14)
    place(q('#kf'), 350, 268, 85, 48)
    place(q('.kv'), 350, 330, 260, 36)
    return q
  }

  it('a press on a part of it marks that part: the header, the big picture, a picture of the strip, a group, the fields', () => {
    const q = page()
    at(q('.fly-s'))
    expect(hitTest(1, 1)).toEqual({ kind: 'dom', ref: 'incident-header', name: 'Incident #6 · cannot tell the screen' })
    at(q('#big img'))
    expect(hitTest(1, 1)).toEqual({ kind: 'dom', ref: 'incident-picture', name: '#6 · gave up · cannot tell the screen' })
    at(q('#kf .rep-n'))
    expect(hitTest(1, 1)).toEqual({ kind: 'dom', ref: 'incident-frame:#3 · menu · last recognised', name: '#3 · menu · last recognised' })
    at(q('#gh'))
    expect(hitTest(1, 1)).toEqual({ kind: 'dom', ref: 'incident-section:Start', name: 'Start' })
    at(q('.kv span'))
    expect(hitTest(1, 1)).toMatchObject({ kind: 'dom', ref: 'incident-kv:Kindcannot tell the screen' })
    // markable: it is inside the work area; blank space is no target
    expect(markable(q('#kf'))).toBe(true)
    at(q('#blank'))
    expect(hitTest(1, 1)).toBeNull()
  })

  it('a box drawn around part of it anchors to that part, not to the canvas under it', () => {
    page()
    expect(boxTarget({ x: 348, y: 328, width: 264, height: 40 })).toMatchObject({ kind: 'around', ref: 'incident-kv:Kindcannot tell the screen', fit: 'edges' })
    expect(boxTarget({ x: 340, y: 40, width: 280, height: 36 })).toMatchObject({ kind: 'around', ref: 'incident-header', fit: 'edges' })
    // a box over the whole flyout holds only its parts: never the canvas's controls beside it
    const whole = boxTarget({ x: 340, y: 40, width: 280, height: 700 })
    expect(whole).toMatchObject({ kind: 'around', fit: 'edges' })
    expect((whole as { ref: string }).ref).toMatch(/^incident-/)
    // a box inside it holding no part anchors to the flyout itself
    expect(boxTarget({ x: 400, y: 400, width: 60, height: 30 })).toMatchObject({ kind: 'around', ref: 'region:incident', name: 'Incident report', fit: 'corner' })
  })

  it('found again by what it is, and gone from the screen while it is shut', () => {
    const q = page()
    const kf: MarkTarget = { kind: 'dom', ref: 'incident-frame:#3 · menu · last recognised', name: '#3 · menu · last recognised' }
    expect(rectOf(kf)).toEqual({ x: 350, y: 268, width: 85, height: 48 })
    const pane = { kind: 'around', ref: 'region:incident', name: 'x', fit: 'corner', d: [10, 10, 20, 20] } satisfies MarkTarget
    expect(rectOf(pane)).toEqual({ x: 350, y: 50, width: 20, height: 20 })
    q('#incident-flyout').setAttribute('inert', '')
    expect(rectOf(kf)).toBeNull()
    expect(rectOf(pane)).toBeNull()
  })

  it("shut, it is behind the inspector and anchors nothing: a box over the inspector is the inspector's", () => {
    page(true)
    expect(boxTarget({ x: 700, y: 300, width: 40, height: 20 })).toMatchObject({ kind: 'around', ref: 'region:inspector', fit: 'corner' })
    expect(JSON.stringify(boxTarget({ x: 340, y: 40, width: 280, height: 700 }))).not.toContain('incident')
  })
})

describe('mostlyOn: a box on the frame, or one round the panel it is in', () => {
  const viewer = { x: 100, y: 100, width: 360, height: 200 }
  it('a box on the viewer is, also one that overshoots its edge a little', () => {
    expect(mostlyOn({ x: 150, y: 120, width: 80, height: 60 }, viewer)).toBe(true)
    expect(mostlyOn({ x: 92, y: 94, width: 380, height: 212 }, viewer)).toBe(true)
  })
  it('a box round the whole panel is not, though its middle is on the viewer; nor one beside it', () => {
    expect(mostlyOn({ x: 90, y: 0, width: 380, height: 420 }, viewer)).toBe(false)
    expect(mostlyOn({ x: 600, y: 120, width: 80, height: 60 }, viewer)).toBe(false)
  })
})
