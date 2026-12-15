import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { cropOf, markScrolled, SHOWN, shotScale, thumbOf, unscroll, within } from './markShot'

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

  it('cropOf cuts a 2x screenshot in device px: a thing 240 css px wide is at least 480 px wide', async () => {
    dpr(2)
    class FakeImage {
      naturalWidth = 2000
      naturalHeight = 1200
      src = ''
      decode = () => Promise.resolve()
    }
    vi.stubGlobal('Image', FakeImage)
    onTestFinished(() => void vi.unstubAllGlobals())
    const url = await cropOf('PNG', { x: 100, y: 100, width: 240, height: 60 })
    const [w] = url!.split(',')[1].split('x').map(Number)
    expect(w).toBeGreaterThanOrEqual(480)
    // the source rectangle is the thing and its room, in the screenshot's px
    expect(made[0].draws[0].slice(1, 5)).toEqual([152, 152, 576, 216])
  })
})
