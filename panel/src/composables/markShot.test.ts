import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { frameThumb, imageThumb, markScrolled, pngOf, SHOWN, shotScale, thumbOf, unscroll, within } from './markShot'

const { toSvg } = vi.hoisted(() => ({ toSvg: vi.fn(async (_el: Element, _o?: unknown) => 'data:image/svg+xml;charset=utf-8,%3Csvg%2F%3E') }))
vi.mock('html-to-image', () => ({ toSvg }))

afterEach(() => {
  document.body.innerHTML = ''
  vi.useRealTimers()
})

describe('the screenshot keeps scrolled boxes where the author sees them', () => {
  it('markScrolled tags each scrolled box with its offset, and takes the tags off again', () => {
    document.body.innerHTML = '<div id="log" style="overflow:auto"><p>a</p><p>b</p></div><div id="still"></div>'
    const log = document.getElementById('log')!
    log.scrollTop = 40
    log.scrollLeft = 3
    const off = markScrolled(document.body)
    expect(log.dataset.plmScroll).toBe('40,3')
    expect(document.getElementById('still')!.hasAttribute('data-plm-scroll')).toBe(false)
    off()
    expect(log.hasAttribute('data-plm-scroll')).toBe(false)
  })

  it('unscroll moves a tagged box\'s children up by its offset in the drawn copy', () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><foreignObject width="100%" height="100%">' +
      '<div xmlns="http://www.w3.org/1999/xhtml" data-plm-scroll="40,3" style="overflow: auto;"><p style="color: red;">a</p><p>b</p></div>' +
      '</foreignObject></svg>'
    const out = new DOMParser().parseFromString(unscroll(svg), 'image/svg+xml')
    const ps = [...out.getElementsByTagName('p')]
    expect(ps).toHaveLength(2)
    for (const p of ps) expect(p.getAttribute('style')).toContain('translate(-3px, -40px)')
    expect(ps[0].getAttribute('style')).toContain('color: red')
    expect(out.querySelector('[data-plm-scroll]')).toBeNull()
  })

  it('within gives up after its time: the handoff is not held by a slow drawing', async () => {
    vi.useFakeTimers()
    const slow = new Promise<string>(() => {})
    const p = within(slow, 5000)
    vi.advanceTimersByTime(5001)
    await expect(p).resolves.toBeNull()
    await expect(within(Promise.resolve('x'), 5000)).resolves.toBe('x')
    await expect(within(Promise.reject(new Error('no')), 5000)).resolves.toBeNull()
  })
})

// Pictures are stored at least as large as they are shown, times the display's pixel ratio (cap 2):
// a mark's peek and 預覽 thumbnail were cut at 160 px and then shown larger, which nobody could read.
describe('mark pictures are as sharp as the screen shows them', () => {
  let made: { w: number; h: number; draws: unknown[][] }[] = []
  const dpr = (v: number) => Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: v })
  beforeEach(() => {
    made = []
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
      const rec = { w: 0, h: 0, draws: [] as unknown[][] }
      made.push(rec)
      const c = this
      return {
        drawImage: (...a: unknown[]) => {
          rec.w = c.width
          rec.h = c.height
          rec.draws.push(a)
        },
        fillRect: () => {},
        strokeRect: () => {},
      } as unknown as CanvasRenderingContext2D
    } as never)
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(function (this: HTMLCanvasElement) {
      return `data:image/png;base64,${this.width}x${this.height}`
    })
  })
  afterEach(() => {
    vi.restoreAllMocks()
    dpr(1)
  })
  /** a canvas on the page at `css` (client px) whose backing store is `back` device px */
  function pageCanvas(css: { x: number; y: number; w: number; h: number }, back: number) {
    const cv = document.createElement('canvas')
    cv.width = Math.round(css.w * back)
    cv.height = Math.round(css.h * back)
    cv.getBoundingClientRect = () => new DOMRect(css.x, css.y, css.w, css.h)
    document.body.append(cv)
    document.elementFromPoint = () => cv
    return cv
  }

  it('a whole-frame mark\'s picture is the whole frame, at its own pixels (at most 1280 on its long side)', () => {
    const loaded = (w: number, h: number) => {
      const img = document.createElement('img')
      Object.defineProperty(img, 'complete', { value: true })
      Object.defineProperty(img, 'naturalWidth', { value: w })
      Object.defineProperty(img, 'naturalHeight', { value: h })
      return img
    }
    expect(imageThumb(loaded(1920, 1080))).toBe('data:image/png;base64,1280x720')
    expect(made[0].draws[0].slice(1)).toEqual([0, 0, 1280, 720])
    expect(imageThumb(loaded(640, 360))).toBe('data:image/png;base64,640x360')
    // not loaded yet: none
    expect(imageThumb(document.createElement('img'))).toBeNull()
    expect(imageThumb(null)).toBeNull()
  })

  it('frameThumb loads the frame by its ref from the daemon, as the viewer does, and cuts the whole of it', async () => {
    const srcs: string[] = []
    class Loads {
      complete = true
      naturalWidth = 640
      naturalHeight = 360
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      set src(v: string) {
        srcs.push(v)
        queueMicrotask(() => this.onload?.())
      }
    }
    vi.stubGlobal('Image', Loads)
    onTestFinished(() => void vi.unstubAllGlobals())
    expect(await frameThumb('run/toy-0001/abc')).toBe('data:image/png;base64,640x360')
    expect(srcs).toEqual(['/frames/run/toy-0001/abc'])
  })

  it('frameThumb is null for a frame that is gone (the daemon cannot serve it)', async () => {
    class Fails {
      complete = false
      naturalWidth = 0
      naturalHeight = 0
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      set src(_v: string) {
        queueMicrotask(() => this.onerror?.())
      }
    }
    vi.stubGlobal('Image', Fails)
    onTestFinished(() => void vi.unstubAllGlobals())
    expect(await frameThumb('run/toy-0001/gone')).toBeNull()
  })

  it('shotScale is the pixel ratio, at least 1 and at most 2', () => {
    dpr(1.25)
    expect(shotScale()).toBe(1.25)
    dpr(3)
    expect(shotScale()).toBe(2)
    dpr(0.5)
    expect(shotScale()).toBe(1)
  })

  it('a canvas thing 240 css px wide at DPR 2 is cut at least 480 device px wide, from the backing store', async () => {
    dpr(2)
    pageCanvas({ x: 0, y: 0, w: 1000, h: 600 }, 2)
    const url = await thumbOf({ x: 100, y: 50, width: 240, height: 80 })
    const [w, h] = url!.split(',')[1].split('x').map(Number)
    expect(w).toBeGreaterThanOrEqual(480)
    expect(h).toBeGreaterThanOrEqual(160)
    // the source rectangle is in backing px: 2 per css px
    expect(made[0].draws[0].slice(1, 5)).toEqual([200, 100, 480, 160])
  })

  it('a backing store finer than the cap is scaled down only to the shown size x 2', async () => {
    dpr(3)
    pageCanvas({ x: 0, y: 0, w: 1000, h: 600 }, 3)
    const url = await thumbOf({ x: 100, y: 50, width: 300, height: 200 })
    expect(url).toBe('data:image/png;base64,600x400')
  })

  it('thumbOf never makes a picture smaller than the box it is shown in (the peek, 預覽, the gone note) x DPR', async () => {
    dpr(1.25)
    pageCanvas({ x: 0, y: 0, w: 1000, h: 600 }, 1.25)
    for (const r of [
      { x: 10, y: 10, width: 30, height: 12 },
      { x: 10, y: 10, width: 160, height: 40 },
      { x: 10, y: 10, width: 60, height: 200 },
      { x: 10, y: 10, width: 600, height: 300 },
    ]) {
      const [w, h] = (await thumbOf(r))!.split(',')[1].split('x').map(Number)
      for (const box of SHOWN.peek ? [SHOWN.peek, SHOWN.pv, SHOWN.lost] : []) {
        // shown with object-fit: contain in the box
        const fit = Math.min(box.w / r.width, box.h / r.height)
        expect(w + 1).toBeGreaterThanOrEqual(r.width * fit * 1.25)
        expect(h + 1).toBeGreaterThanOrEqual(r.height * fit * 1.25)
      }
      // and never smaller than the thing itself (the zoom shows it at its own size)
      expect(w + 1).toBeGreaterThanOrEqual(r.width * 1.25)
    }
  })
})

// plm2-handoff-noshot: no picture of the whole panel is ever drawn; a part of the panel is drawn
// alone by html-to-image, a canvas item and a frame mark are cut from their own pixels
describe('a mark\'s own picture is that thing alone, never the whole panel', () => {
  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      () => ({ drawImage: () => {}, fillRect: () => {}, strokeRect: () => {} }) as unknown as CanvasRenderingContext2D,
    )
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(function (this: HTMLCanvasElement) {
      return `data:image/png;base64,${this.width}x${this.height}`
    })
    class FakeImage {
      src = ''
      decoding = ''
      decode = () => Promise.resolve()
    }
    vi.stubGlobal('Image', FakeImage)
    toSvg.mockClear()
  })
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })
  const at = (el: HTMLElement, x: number, y: number, w: number, h: number) => (el.getBoundingClientRect = () => new DOMRect(x, y, w, h))

  it('a part of the panel is drawn by html-to-image on that element only', async () => {
    document.body.innerHTML = '<main id="app"><section id="insp"><div id="row" data-mark="rule:x@1">go</div></section></main>'
    const row = document.getElementById('row')!
    at(row, 10, 20, 200, 30)
    at(document.getElementById('insp')!, 0, 0, 400, 600)
    const url = await thumbOf({ x: 10, y: 20, width: 200, height: 30 }, row)
    expect(url).toMatch(/^data:image\/png;base64,/)
    expect(toSvg).toHaveBeenCalledTimes(1)
    expect(toSvg.mock.calls[0][0]).toBe(row)
  })

  it('a box drawn around a part is drawn with the nearest element that holds all of it', async () => {
    document.body.innerHTML = '<main id="app"><nav id="bar"><span id="bc">toy</span></nav></main>'
    const bc = document.getElementById('bc')!
    at(bc, 50, 10, 40, 20)
    at(document.getElementById('bar')!, 0, 0, 600, 40)
    await thumbOf({ x: 46, y: 6, width: 48, height: 28 }, bc)
    expect(toSvg.mock.calls[0][0]).toBe(document.getElementById('bar'))
  })

  it('what is under the composer, the marks\' layer or a tip is what is drawn, never them', async () => {
    document.body.innerHTML = '<div class="ag" id="ag"></div><div id="log"><p id="line">#3</p></div>'
    const line = document.getElementById('line')!
    at(line, 0, 100, 300, 20)
    document.elementsFromPoint = () => [document.getElementById('ag')!, line]
    onTestFinished(() => void delete (document as { elementsFromPoint?: unknown }).elementsFromPoint)
    await thumbOf({ x: 0, y: 100, width: 300, height: 20 })
    expect(toSvg.mock.calls[0][0]).toBe(line)
  })

  it('a box that spills out of its pane is drawn with that pane only, cut at its edge: never the panel around it', async () => {
    document.body.innerHTML = '<div id="shell"><header id="bar" data-region="titlebar"><b id="st">ok</b></header><main data-region="canvas"></main></div>'
    const st = document.getElementById('st')!
    at(st, 300, 10, 20, 20)
    at(document.getElementById('bar')!, 0, 0, 600, 40)
    at(document.getElementById('shell')!, 0, 0, 600, 800)
    document.elementsFromPoint = () => [st]
    onTestFinished(() => void delete (document as { elementsFromPoint?: unknown }).elementsFromPoint)
    const url = await thumbOf({ x: 280, y: 20, width: 40, height: 36 })
    expect(toSvg.mock.calls[0][0]).toBe(document.getElementById('bar'))
    // the part inside the title bar: 40 x 20 (x 1, the shown boxes grow it)
    const [w, h] = url!.split(',')[1].split('x').map(Number)
    expect(w / h).toBeCloseTo(2, 1)
  })

  it('the page itself is never drawn: nothing holds the box, so there is no picture', async () => {
    document.body.innerHTML = '<p id="p">x</p>'
    const p = document.getElementById('p')!
    at(p, 0, 0, 10, 10)
    expect(await thumbOf({ x: 0, y: 0, width: 300, height: 300 }, p)).toBeNull()
    expect(toSvg).not.toHaveBeenCalled()
  })

  it('a scrolled element is drawn as the author sees it: it is tagged too', () => {
    document.body.innerHTML = '<div id="log" style="overflow:auto"><p>a</p></div>'
    const log = document.getElementById('log')!
    log.scrollTop = 12
    const off = markScrolled(log)
    expect(log.dataset.plmScroll).toBe('12,0')
    off()
  })

  it('pngOf reads a picture\'s base64 and its size in bytes', () => {
    expect(pngOf('data:image/png;base64,iVBORw0KGgo=')).toEqual({ b64: 'iVBORw0KGgo=', bytes: 8 })
    expect(pngOf('data:image/jpeg;base64,xx')).toBeNull()
    expect(pngOf(null)).toBeNull()
  })
})
