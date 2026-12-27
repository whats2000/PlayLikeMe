import { createTestingPinia } from '@pinia/testing'
import { flushPromises, mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FrameState } from '../domain/frameRanges'
import { i18n } from '../i18n'
import { useConnection } from '../stores/connection'
import { useInspector } from '../stores/inspector'
import { useLayout } from '../stores/layout'
import { useRun } from '../stores/run'
import { useSelection } from '../stores/selection'
import { boxTarget, hitTest, rectOf, seenOf } from '../domain/markTarget'
import FrameViewer from './FrameViewer.vue'
import type { BoxTone } from '../domain/inspect'
import type { UiRun } from '../api/contract'
import toy from '../api/__fixtures__/toy-run.json'

const boxes = [{ rect: [270, 260, 100, 50] as [number, number, number, number], label: '1.00 / 0.9', tone: 'ok' as BoxTone, index: 0 }]
const mounted: { unmount(): void }[] = []

function make(props: { frameRef: string | null; frameState: FrameState; focus?: [number, number, number, number] | null; boxes?: typeof boxes; note?: string; noteSeq?: number; live?: string | null; liveStay?: boolean }) {
  const w = mount(FrameViewer, {
    attachTo: document.body,
    props: { viewport: [640, 360] as [number, number], boxes, ...props },
    global: { plugins: [createTestingPinia({ createSpy: vi.fn, stubActions: false }), i18n, PrimeVue] },
  })
  mounted.push(w)
  return w
}

// jsdom lays nothing out: the viewer is 300 x 240 css px on a 2x screen
const W = 300
const H = 240
beforeEach(() => {
  i18n.global.locale.value = 'en'
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(W)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(H)
  vi.stubGlobal('devicePixelRatio', 2)
})
afterEach(() => {
  mounted.splice(0).forEach((w) => w.unmount())
  document.body.innerHTML = ''
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})
const maxOf = (src: string | undefined) => Number(new URL(src ?? '', 'http://x').searchParams.get('max'))

describe('FrameViewer', () => {
  it('answers marks in frame pixels: a click marks a point (or the labelled box under it), a drag a box on it', async () => {
    const w = make({ frameRef: 'run/r/abc', frameState: 'kept' })
    await flushPromises()
    const el = w.get('.fv').element as HTMLElement
    el.getBoundingClientRect = () => new DOMRect(100, 50, W, H)
    document.elementFromPoint = () => el
    // fitted: 640 x 360 into 300 x 240 less 4 px each side is 292/640 a px, centred
    const k = (W - 8) / 640
    const y0 = 50 + (H - 360 * k) / 2
    // a point in frame pixels, shown as a 16 px square on it
    const pt = hitTest(104 + 100 * k, y0 + 50 * k)!
    expect(pt).toMatchObject({ kind: 'frame', frame: 'run/r/abc', at: [100, 50] })
    const pr = rectOf(pt)!
    expect([Math.round(pr.x + pr.width / 2), Math.round(pr.y + pr.height / 2), pr.width, pr.height]).toEqual([Math.round(104 + 100 * k), Math.round(y0 + 50 * k), 16, 16])
    // on a labelled box: that box, with its label
    expect(hitTest(104 + 300 * k, y0 + 280 * k)).toEqual({ kind: 'frame', frame: 'run/r/abc', box: [270, 260, 100, 50], label: '1.00 / 0.9' })
    const t = boxTarget({ x: 104 + 64 * k, y: y0 + 36 * k, width: 128 * k, height: 72 * k })
    expect(t).toEqual({ kind: 'frame', frame: 'run/r/abc', box: [64, 36, 128, 72] })
    const r = rectOf(t)!
    expect(Math.round(r.width)).toBe(Math.round(128 * k))
    // off the image (the margin above it): no frame pixel, the whole frame
    expect(hitTest(104 + 1, 50 + 1)).toMatchObject({ kind: 'frame', whole: true })
    // where the box is, whole, and the viewer it is seen through (an edge arrow when zoomed off it)
    const seen = seenOf(t)!
    expect(seen.clip).toEqual({ x: 100, y: 50, width: W, height: H })
    expect(Math.round(seen.r.x)).toBe(Math.round(104 + 64 * k))
    expect(Math.round(seen.r.width)).toBe(Math.round(128 * k))
    // the viewer is no part of its own: off the picture it is the whole frame
    expect(w.get('.fvw').attributes('data-mark')).toBeUndefined()
  })

  it('a point off the picture marks the whole frame (the border, the letterbox, the note), not the zoom tools; each frame mark says its step', async () => {
    const w = make({ frameRef: 'run/r/abc', frameState: 'kept', boxes: [], note: 'from #5' })
    useRun().doc = {
      scenario: { id: 'toy' },
      run: { id: 'r', steps: [{ seq: 4, frame: 'run/r/old' }, { seq: 5, frame: 'run/r/abc' }, { seq: 6, frame: null }] },
    } as never
    await flushPromises()
    const el = w.get('.fv').element as HTMLElement
    el.getBoundingClientRect = () => new DOMRect(100, 50, W, H)
    const k = (W - 8) / 640
    const y0 = 50 + (H - 360 * k) / 2
    document.elementFromPoint = () => el
    // the letterbox above the picture: the whole frame, of step #5, outlined as the viewer
    const wh = hitTest(104 + 1, 50 + 1)!
    expect(wh).toEqual({ kind: 'frame', frame: 'run/r/abc', box: [0, 0, 640, 360], whole: true, step: 5 })
    expect(rectOf(wh)).toEqual({ x: 100, y: 50, width: W, height: H })
    // the note strip too, even where it lies over the picture
    const note = w.get('.fv-note').element
    document.elementFromPoint = () => note
    expect(hitTest(104 + 10 * k, y0 + 350 * k)).toMatchObject({ kind: 'frame', whole: true })
    // the zoom tools are not
    const zoom = w.get('.fv-zoom').element
    document.elementFromPoint = () => zoom
    expect(hitTest(104 + 600 * k, y0 + 5 * k)).toBeNull()
    // inside the picture a click is still a point, and says its step
    document.elementFromPoint = () => el
    const pt = hitTest(104 + 100 * k, y0 + 50 * k)!
    expect(pt).toMatchObject({ kind: 'frame', frame: 'run/r/abc', at: [100, 50], step: 5 })
    expect(pt).not.toHaveProperty('whole')
    // a drag is still a box
    expect(boxTarget({ x: 104 + 64 * k, y: y0 + 36 * k, width: 128 * k, height: 72 * k })).toEqual({ kind: 'frame', frame: 'run/r/abc', box: [64, 36, 128, 72], step: 5 })
    // frames are kept by content, so two steps may share one: the step shown when it is its own,
    // else the nearest earlier one that has it
    const run = useRun()
    run.doc = {
      scenario: { id: 'toy' },
      run: { id: 'r', steps: [{ seq: 4, frame: 'run/r/abc' }, { seq: 5, frame: 'run/r/x' }, { seq: 6, frame: 'run/r/abc' }, { seq: 7, frame: null }] },
    } as never
    run.index = 2
    expect(hitTest(104 + 1, 50 + 1)).toMatchObject({ whole: true, step: 6 })
    run.index = 3
    expect(hitTest(104 + 1, 50 + 1)).toMatchObject({ whole: true, step: 6 })
    run.index = 1
    expect(hitTest(104 + 1, 50 + 1)).toMatchObject({ whole: true, step: 4 })
  })

  it('a frame of no step of this run is another run\'s; zoomed in, a frame mark says the part shown', async () => {
    const w = make({ frameRef: 'run/q/zzz', frameState: 'kept', boxes: [] })
    useRun().doc = { scenario: { id: 'toy' }, run: { id: 'r', steps: [{ seq: 1, frame: 'run/r/abc' }] } } as never
    await flushPromises()
    const el = w.get('.fv').element as HTMLElement
    el.getBoundingClientRect = () => new DOMRect(0, 0, W, H)
    document.elementFromPoint = () => el
    expect(hitTest(1, 1)).toEqual({ kind: 'frame', frame: 'run/q/zzz', box: [0, 0, 640, 360], whole: true, step: null })
    // zoomed in 2x about the top left corner: 150 x 120 frame px of it show
    useInspector().view = { scale: 2, x: 0, y: 0 }
    await flushPromises()
    expect(hitTest(20, 20)).toMatchObject({ at: [10, 10], step: null, view: [0, 0, 150, 120] })
    // panned so the picture's right part shows, the rest letterbox: the whole frame, with the part shown
    useInspector().view = { scale: 1, x: -400, y: 0 }
    await flushPromises()
    expect(hitTest(280, 200)).toMatchObject({ whole: true, view: [400, 0, 240, 240] })
  })

  it('viewer shows no-frame label without fetching', () => {
    const w = make({ frameRef: 'run/r/abc', frameState: 'none' })
    // nothing asks /frames: no image at all
    expect(w.find('img').exists()).toBe(false)
    expect(w.find('.fv-ph').exists()).toBe(true)
    expect(w.find('.fv-note').text()).toBe('No frame')
    expect(w.find('.fv-note').attributes('aria-description')).toBe("No frame was saved for this step\nRecording had not started. Nothing was cleared")
    // no zoom: no percentage, no boxes
    expect(w.find('.fv-zoom').exists()).toBe(false)
    expect(w.findAll('rect.bx')).toHaveLength(0)
  })

  it('a kept frame at fit loads scaled to the viewer (its px x dpr) with its boxes', async () => {
    const w = make({ frameRef: 'run/r/abc', frameState: 'kept' })
    await flushPromises()
    const src = w.find('img').attributes('src')
    expect(src).toMatch(/^\/frames\/run\/r\/abc\?max=\d+$/)
    // enough for the viewer on this screen, not much more
    expect(maxOf(src)).toBeGreaterThanOrEqual(W * 2)
    expect(maxOf(src)).toBeLessThan(W * 2 + 200)
    expect(w.findAll('rect.bx')).toHaveLength(1)
    expect(w.find('rect.bx').attributes('x')).toBe('270')
    expect(w.find('.fv-zoom').exists()).toBe(true)
  })

  it('cleared shows the recorded frame faint, labelled, without boxes, and cannot zoom', async () => {
    const w = make({ frameRef: 'run/old/xyz', frameState: 'cleared' })
    await flushPromises()
    expect(w.find('img').attributes('src')).toMatch(/^\/frames\/run\/old\/xyz\?max=\d+$/)
    expect(w.find('.fv').classes()).toContain('faint')
    expect(w.find('.fv-note').text()).toBe('Cleared')
    expect(w.find('.fv-note').attributes('aria-description')).toBe("Kept: each warning's frame, the frames around a stall, and the newest frames")
    expect(w.findAll('rect.bx')).toHaveLength(0)
    expect(w.find('.fv-zoom').exists()).toBe(false)
    const ins = useInspector()
    await w.find('.fv').trigger('wheel', { deltaY: -100, clientX: 10, clientY: 10 })
    expect(ins.view).toBeNull()
  })

  it('cleared with no recorded frame shows the placeholder, and fetches nothing', () => {
    const w = make({ frameRef: null, frameState: 'cleared' })
    expect(w.find('img').exists()).toBe(false)
    expect(w.find('.fv-note').text()).toBe('Cleared')
  })

  it('cleared by the storage limit says so, and where to change it', async () => {
    const w = make({ frameRef: null, frameState: 'cleared' })
    const run = useRun()
    const doc = structuredClone(toy) as unknown as UiRun
    doc.run!.limit_cut = true
    run.doc = doc
    await flushPromises()
    expect(w.find('.fv-note').text()).toBe('Cleared · storage limit')
    expect(w.find('.fv-note').attributes('aria-description')).toBe('The storage limit cleared these frames. Change it in Settings > Advanced')
  })

  it('full size loads only after a settle, and only when zoomed past fit', async () => {
    vi.useFakeTimers()
    const w = make({ frameRef: 'run/r/abc', frameState: 'kept' })
    await flushPromises()
    const fitted = w.find('img').attributes('src')
    // a long wait at fit never asks the full frame
    vi.advanceTimersByTime(2000)
    await flushPromises()
    expect(w.find('img').attributes('src')).toBe(fitted)
    // zoomed in: still the scaled one until the view settles
    await w.find('.fv').trigger('wheel', { deltaY: -300, clientX: 100, clientY: 100 })
    expect(useInspector().view).not.toBeNull()
    vi.advanceTimersByTime(100)
    await flushPromises()
    expect(w.find('img').attributes('src')).toBe(fitted)
    vi.advanceTimersByTime(400)
    await flushPromises()
    expect(w.find('img').attributes('src')).toBe('/frames/run/r/abc')
    // another step while zoomed: scaled first, full again after the settle
    await w.setProps({ frameRef: 'run/r/def' })
    expect(w.find('img').attributes('src')).toMatch(/^\/frames\/run\/r\/def\?max=/)
    vi.advanceTimersByTime(500)
    await flushPromises()
    expect(w.find('img').attributes('src')).toBe('/frames/run/r/def')
  })

  it('a frame that fails to load says so, and is asked again on the next snapshot', async () => {
    const w = make({ frameRef: 'run/r/abc', frameState: 'kept' })
    await flushPromises()
    await w.find('img').trigger('error')
    // no broken image: a message instead
    expect(w.find('img').exists()).toBe(false)
    expect(w.find('.fv-note').text()).toBe('Frame could not be loaded')
    useConnection().receive({ type: 'snapshot' })
    await flushPromises()
    expect(w.find('img').exists()).toBe(true)
    expect(w.find('.fv-note').exists()).toBe(false)
  })

  it('a frame that fails to load is told to the run, which checks whether the daemon removed it', async () => {
    const w = make({ frameRef: 'run/r/abc', frameState: 'kept' })
    const gone = vi.spyOn(useRun(), 'frameGone').mockImplementation(() => {})
    await flushPromises()
    await w.find('img').trigger('error')
    expect(gone).toHaveBeenCalledWith('run/r/abc')
  })

  it('without a height of its own the viewer takes half the body, at most 360', async () => {
    const tall = make({ frameRef: 'run/r/abc', frameState: 'kept' })
    await flushPromises()
    // no body height provided: the cap
    expect(tall.find('.fv').attributes('style')).toContain('height: 360px')
    const layout = useLayout()
    layout.frameHeight(200)
    await flushPromises()
    expect(tall.find('.fv').attributes('style')).toContain('height: 200px')
  })

  it('an evidence focus is a zoom past fit: the full frame loads after the settle', async () => {
    vi.useFakeTimers()
    // a small box: its focus fit is several times the whole frame's
    const w = make({ frameRef: 'run/r/abc', frameState: 'kept', focus: [270, 260, 100, 50] })
    await flushPromises()
    expect(useInspector().view).toBeNull()
    expect(w.find('img').attributes('src')).toMatch(/\?max=/)
    vi.advanceTimersByTime(400)
    await flushPromises()
    expect(w.find('img').attributes('src')).toBe('/frames/run/r/abc')
  })

  it('the settle starts again while the wheel keeps going', async () => {
    vi.useFakeTimers()
    const w = make({ frameRef: 'run/r/abc', frameState: 'kept' })
    await flushPromises()
    const fitted = w.find('img').attributes('src')
    for (let i = 0; i < 4; i++) {
      await w.find('.fv').trigger('wheel', { deltaY: -100, clientX: 100, clientY: 100 })
      vi.advanceTimersByTime(200)
      await flushPromises()
      expect(w.find('img').attributes('src')).toBe(fitted)
    }
    vi.advanceTimersByTime(200)
    await flushPromises()
    expect(w.find('img').attributes('src')).toBe('/frames/run/r/abc')
  })

  it('draws each box and its label in its tone: held, not held, failed, could not tell', async () => {
    const four = (['ok', 'no', 'bad', 'unk'] as const).map((tone, i) => ({ rect: [20 + i * 150, 100, 60, 40] as [number, number, number, number], label: tone, tone, index: i }))
    const w = make({ frameRef: 'run/r/abc', frameState: 'kept', boxes: four })
    await flushPromises()
    expect(w.findAll('rect.bx').map((r) => r.classes().find((c) => c !== 'bx'))).toEqual(['ok', 'no', 'bad', 'unk'])
    expect(w.findAll('.fv-lbl').map((l) => l.classes().find((c) => c !== 'fv-lbl'))).toEqual(['ok', 'no', 'bad', 'unk'])
  })

  it('a label with no room clear of the others becomes a dot that says it on hover', async () => {
    // a box over the whole frame with another inside it: the big one's label has nowhere to go
    const crowd = [
      { rect: [0, 0, 640, 360] as [number, number, number, number], label: 'all of it', tone: 'no' as const, index: 0 },
      { rect: [10, 10, 620, 340] as [number, number, number, number], label: 'inner', tone: 'ok' as const, index: 1 },
    ]
    const w = make({ frameRef: 'run/r/abc', frameState: 'kept', boxes: crowd })
    await flushPromises()
    const dot = w.find('.fv-lbl.dot')
    expect(dot.exists()).toBe(true)
    expect(dot.text()).toBe('')
    dot.element.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }))
    await new Promise((r) => setTimeout(r, 500))
    expect(document.querySelector('[role="tooltip"]')?.textContent).toContain('all of it')
  })

  it('a new evidence focus frames it again even after the author zoomed', async () => {
    const w = make({ frameRef: 'run/r/abc', frameState: 'kept', focus: [270, 260, 100, 50] })
    await flushPromises()
    await w.find('.fv').trigger('wheel', { deltaY: -100, clientX: 100, clientY: 100 })
    expect(useInspector().view).not.toBeNull()
    await w.setProps({ focus: [20, 20, 40, 40] })
    expect(useInspector().view).toBeNull()
  })

  it('the wheel zooms at the pointer: the pixel under it stays under it, within the limits', async () => {
    const w = make({ frameRef: 'run/r/abc', frameState: 'kept' })
    await flushPromises()
    const ins = useInspector()
    const before = (w.vm as unknown as { view: { scale: number; x: number; y: number } }).view
    const under = (v: { scale: number; x: number; y: number }) => [(120 - v.x) / v.scale, (90 - v.y) / v.scale]
    const u0 = under(before)
    await w.find('.fv').trigger('wheel', { deltaY: -100, clientX: 120, clientY: 90 })
    const v = ins.view!
    expect(v.scale).toBeCloseTo(before.scale * Math.exp(0.18), 6)
    under(v).forEach((c, i) => expect(c).toBeCloseTo(u0[i], 6))
    // far in: never past 8x; far out: never under half the fit
    for (let i = 0; i < 40; i++) await w.find('.fv').trigger('wheel', { deltaY: -400, clientX: 120, clientY: 90 })
    expect(ins.view!.scale).toBeCloseTo(8, 6)
    for (let i = 0; i < 60; i++) await w.find('.fv').trigger('wheel', { deltaY: 400, clientX: 120, clientY: 90 })
    expect(ins.view!.scale).toBeCloseTo(before.scale * 0.5, 6)
  })

  it('a drag pans (a press that moves under 3 px stays a click); a double-click fits again', async () => {
    const w = make({ frameRef: 'run/r/abc', frameState: 'kept' })
    await flushPromises()
    const ins = useInspector()
    const fv = w.find('.fv')
    const start = (w.vm as unknown as { view: { scale: number; x: number; y: number } }).view
    const pe = (type: string, x: number, y: number) => new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1, clientX: x, clientY: y })
    fv.element.dispatchEvent(pe('pointerdown', 100, 100))
    fv.element.dispatchEvent(pe('pointermove', 102, 101))
    expect(ins.view).toBeNull()
    expect(fv.classes()).not.toContain('grab')
    fv.element.dispatchEvent(pe('pointermove', 120, 90))
    await flushPromises()
    expect(fv.classes()).toContain('grab')
    expect(ins.view).toEqual({ scale: start.scale, x: start.x + 20, y: start.y - 10 })
    fv.element.dispatchEvent(pe('pointerup', 120, 90))
    await flushPromises()
    expect(fv.classes()).not.toContain('grab')
    // the next drag goes on from where this one left the frame
    fv.element.dispatchEvent(pe('pointerdown', 50, 50))
    fv.element.dispatchEvent(pe('pointermove', 40, 50))
    fv.element.dispatchEvent(pe('pointerup', 40, 50))
    expect(ins.view).toEqual({ scale: start.scale, x: start.x + 10, y: start.y - 10 })
    // panzoom never takes the stage's transition (the fit animates)
    await new Promise((r) => requestAnimationFrame(() => r(null)))
    expect(w.find<HTMLElement>('.fv-stage').element.style.transition).toBe('')
    await fv.trigger('dblclick')
    expect(ins.view).toBeNull()
  })

  it('two fingers moving apart on a touchscreen zoom about their midpoint: what is under it stays put', async () => {
    const w = make({ frameRef: 'run/r/abc', frameState: 'kept' })
    await flushPromises()
    const ins = useInspector()
    const fv = w.find('.fv').element
    const start = (w.vm as unknown as { view: { scale: number; x: number; y: number } }).view
    const touch = (type: string, id: number, x: number, y: number) =>
      new PointerEvent(type, { bubbles: true, button: 0, pointerId: id, pointerType: 'touch', clientX: x, clientY: y })
    const at = new Map<number, number>()
    const view = () => ins.view ?? start
    /** move finger `id` to x; the pixel under the fingers' midpoint stays under it */
    const move = (id: number, x: number) => {
      at.set(id, x)
      const mid = ([...at.values()].reduce((a, b) => a + b, 0)) / 2
      const before = view()
      const u = [(mid - before.x) / before.scale, (100 - before.y) / before.scale]
      fv.dispatchEvent(touch('pointermove', id, x, 100))
      const after = view()
      expect((mid - after.x) / after.scale).toBeCloseTo(u[0], 6)
      expect((100 - after.y) / after.scale).toBeCloseTo(u[1], 6)
    }
    at.set(1, 130).set(2, 170)
    fv.dispatchEvent(touch('pointerdown', 1, 130, 100))
    fv.dispatchEvent(touch('pointerdown', 2, 170, 100))
    // the spread 40 -> 60 -> 80: the scale follows it
    move(1, 120)
    move(2, 180)
    expect(ins.view!.scale).toBeCloseTo(start.scale * 1.5, 6)
    move(1, 110)
    move(2, 190)
    const v = ins.view!
    expect(v.scale).toBeCloseTo(start.scale * 2, 6)
    // pinching is not a pan, and lifting the fingers leaves the zoom
    expect(w.find('.fv').classes()).not.toContain('grab')
    fv.dispatchEvent(touch('pointerup', 1, 110, 100))
    fv.dispatchEvent(touch('pointerup', 2, 190, 100))
    expect(ins.view).toEqual(v)
    // one finger after it pans again, as a drag
    fv.dispatchEvent(touch('pointerdown', 3, 100, 100))
    fv.dispatchEvent(touch('pointermove', 3, 120, 100))
    fv.dispatchEvent(touch('pointerup', 3, 120, 100))
    expect(ins.view!.scale).toBeCloseTo(v.scale, 6)
    expect(ins.view!.x).toBeCloseTo(v.x + 20, 6)
  })

  it('a pan never loses the frame: at least 40 px of it stays in the viewer', async () => {
    const w = make({ frameRef: 'run/r/abc', frameState: 'kept' })
    await flushPromises()
    const fv = w.find('.fv').element
    const pe = (type: string, x: number, y: number) => new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1, clientX: x, clientY: y })
    fv.dispatchEvent(pe('pointerdown', 100, 100))
    fv.dispatchEvent(pe('pointermove', 2000, 100))
    fv.dispatchEvent(pe('pointerup', 2000, 100))
    expect(useInspector().view!.x).toBe(W - 40)
  })

  it('with the keyboard: + and - zoom about the middle, 0 fits', async () => {
    const w = make({ frameRef: 'run/r/abc', frameState: 'kept' })
    await flushPromises()
    const ins = useInspector()
    const start = (w.vm as unknown as { view: { scale: number } }).view.scale
    await w.find('.fv').trigger('keydown', { key: '+' })
    expect(ins.view!.scale).toBeCloseTo(start * 1.25, 6)
    await w.find('.fv').trigger('keydown', { key: '-' })
    expect(ins.view!.scale).toBeCloseTo(start, 6)
    await w.find('.fv').trigger('keydown', { key: '0' })
    expect(ins.view).toBeNull()
  })

  it('an empty viewer says on hover that there is nothing to zoom', async () => {
    const w = make({ frameRef: null, frameState: 'kept' })
    w.find('.fv').element.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }))
    await new Promise((r) => setTimeout(r, 800))
    expect(document.querySelector('[role="tooltip"]')?.textContent).toBe('No frame to zoom')
  })

  it('the note that names a step goes there, and tells the selection to stay', async () => {
    const w = make({ frameRef: 'run/toy-0001/abc', frameState: 'kept', note: 'Frame from #1' })
    const run = useRun()
    run.doc = structuredClone(toy) as unknown as UiRun
    run.index = 4
    await flushPromises()
    expect(w.get('.fv-note').element.tagName).toBe('SPAN')
    await w.setProps({ noteSeq: run.steps[1].seq })
    const b = w.get('button.fv-note')
    await b.trigger('click')
    expect(run.index).toBe(1)
    expect(useSelection().stay).toBe(true)
  })

  it('live: what the step did or would do shows on it, also on a step that saved no frame', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Blob(['x']), { status: 200 })))
    URL.createObjectURL = vi.fn(() => 'blob:live')
    URL.revokeObjectURL = vi.fn()
    const op = { key: 'scan:0', event: 'scan', index: 0, n: 0, kind: 'wheel' as const, at: [320, 180] as const, to: null, notches: 4, press: '', how: 'would' as const }
    const w = make({ frameRef: 'run/r/abc', frameState: 'kept', live: 'r' })
    // the step has no frame of its own: the one kept is an earlier step's
    await w.setProps({ faint: true, ops: [op] })
    await flushPromises()
    await vi.waitFor(() => expect(w.findComponent({ name: 'OpMarks' }).props('ops')).toEqual([op]))
    // not live: the earlier step's picture does not get this step's marks
    await w.setProps({ live: null })
    await flushPromises()
    expect(w.findComponent({ name: 'OpMarks' }).exists() ? w.findComponent({ name: 'OpMarks' }).props('ops') : []).toEqual([])
  })

  it('live: what the run sees now, with no boxes, no note and nothing to mark; offline it says so', async () => {
    let n = 0
    URL.createObjectURL = () => `blob:${++n}`
    URL.revokeObjectURL = () => {}
    const fetched = vi.fn(async (_: string) => ({ status: 200, blob: async () => new Blob(['x']) }))
    vi.stubGlobal('fetch', fetched)
    const w = make({ frameRef: 'run/r/abc', frameState: 'kept', note: 'Frame from #1', noteSeq: 1, live: 'r' })
    await flushPromises()
    const el = w.get('.fv').element as HTMLElement
    el.getBoundingClientRect = () => new DOMRect(100, 50, W, H)
    document.elementFromPoint = () => el
    expect(fetched.mock.calls[0][0]).toMatch(/^\/frames\/live\/r\?max=\d+$/)
    expect(w.get('img').attributes('src')).toBe('blob:1')
    expect(w.findAll('.fv-lbls *')).toHaveLength(0)
    expect(w.find('.fv-note').exists()).toBe(false)
    expect(hitTest(250, 170)?.kind).not.toBe('frame')
    useConnection().state = 'offline'
    await flushPromises()
    expect(w.get('.fv-note').text()).toBe('Offline · last picture')
    useConnection().state = 'online'
    // held: the last one until the frame it kept has come
    await w.setProps({ live: null, liveStay: true })
    expect(w.get('img').attributes('src')).toBe('blob:1')
    await w.setProps({ liveStay: false, frameRef: 'run/r/held', note: undefined, noteSeq: undefined })
    await flushPromises()
    expect(w.get('img').attributes('src')).toContain('run/r/held')
  })

  it('one view takes over from another: its picture stays over the new one until that is drawn, then fades', async () => {
    document.documentElement.style.setProperty('--motion', '180ms')
    vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(true)
    vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(640)
    const anim = { cancel: vi.fn(), onfinish: null as null | (() => void) }
    const animate = vi.fn(() => anim)
    ;(HTMLElement.prototype as unknown as { animate: unknown }).animate = animate
    try {
      const a = make({ frameRef: 'run/r/a', frameState: 'kept' })
      await flushPromises()
      a.unmount()
      const b = make({ frameRef: 'run/r/b', frameState: 'kept' })
      await flushPromises()
      expect(b.classes()).toContain('cross')
      expect(b.get('.fv-was img').attributes('src')).toContain('run/r/a')
      expect(animate).not.toHaveBeenCalled()
      await b.get('.fv > .fv-stage img').trigger('load')
      expect(animate).toHaveBeenCalledTimes(1)
      anim.onfinish!()
      await flushPromises()
      expect(b.find('.fv-was img').exists()).toBe(false)
      expect(b.classes()).not.toContain('cross')
    } finally {
      document.documentElement.style.removeProperty('--motion')
      delete (HTMLElement.prototype as unknown as { animate?: unknown }).animate
    }
  })
})
