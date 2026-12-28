import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { nextTick } from 'vue'
import toy from '../api/__fixtures__/toy-run.json'
import type { UiRun } from '../api/contract'
import { handleEscape, register } from '../domain/escStack'
import { addSurface, moved, type MarkTarget, type Rect, type Surface } from '../domain/markTarget'
import { estimate } from '../domain/textWidth'
import { i18n } from '../i18n'
import { useAgent } from '../stores/agent'
import { useCanvas } from '../stores/canvas'
import { useConnection } from '../stores/connection'
import { useMarks } from '../stores/marks'
import { useRun } from '../stores/run'
import MarkLayer from './MarkLayer.vue'

vi.mock('../composables/markShot', () => ({
  thumbOf: vi.fn(async () => null),
  panelShot: vi.fn(async () => null),
  SHOT_MAX: 8 * 1024 * 1024,
  shotScale: vi.fn(() => 1),
}))

const menu: MarkTarget = { kind: 'node', ref: { kind: 'state', id: 'menu' }, name: 'menu' }
const R = { x: 100, y: 100, width: 80, height: 40 }
const offs: (() => void)[] = []
const mounted: { unmount(): void }[] = []

async function make(extra: Partial<Surface> = {}) {
  const pinia = createPinia()
  setActivePinia(pinia)
  useRun().doc = structuredClone(toy) as unknown as UiRun
  useConnection().state = 'online'
  // a canvas whose one thing, "menu", sits at R
  const inR = (x: number, y: number) => x >= R.x && x <= R.x + R.width && y >= R.y && y <= R.y + R.height
  offs.push(addSurface('canvas', { hit: (x, y) => (inR(x, y) ? menu : null), rect: (t) => (t.kind === 'node' ? R : null), ...extra }))
  const w = mount(MarkLayer, { attachTo: document.body, global: { plugins: [pinia, i18n, PrimeVue] } })
  mounted.push(w)
  return { w, marks: useMarks(), agent: useAgent(), canvas: useCanvas() }
}
/** the work area the page's presses land in (the test DOM lays nothing out: every press is on it) */
function work(): HTMLElement {
  let w = document.querySelector<HTMLElement>('body > .work')
  if (!w) {
    w = document.createElement('div')
    w.className = 'work'
    document.body.appendChild(w)
  }
  return w
}
function pointer(type: string, x: number, y: number, o: PointerEventInit = {}) {
  const e = new PointerEvent(type, { clientX: x, clientY: y, button: 0, bubbles: true, cancelable: true, ...o })
  work().dispatchEvent(e)
  return e
}
async function click(x: number, y: number, o: PointerEventInit = {}) {
  const down = pointer('pointerdown', x, y, o)
  pointer('pointerup', x, y, o)
  // the click a press makes comes in the same turn; anything after is the page's again
  await new Promise((r) => setTimeout(r, 0))
  return down
}
const frame = () => new Promise((r) => requestAnimationFrame(() => r(null)))
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const overlaps = (a: DOMRect | { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
/** an element's box as its inline style puts it (the test DOM lays nothing out) */
const styleBox = (el: HTMLElement) => ({ x: parseFloat(el.style.left), y: parseFloat(el.style.top), width: parseFloat(el.style.width) || 20, height: 26 })
function stubRect(el: Element, x: number, y: number, width: number, height: number): void {
  ;(el as HTMLElement).getBoundingClientRect = () => ({ x, y, width, height, left: x, top: y, right: x + width, bottom: y + height, toJSON: () => ({}) }) as DOMRect
}

beforeEach(() => {
  i18n.global.locale.value = 'en'
})
afterEach(() => {
  // Esc layers outlive a test's pinia: none is left picking
  useMarks().picking = false
  for (const w of mounted.splice(0)) w.unmount()
  while (offs.length) offs.pop()!()
  document.body.innerHTML = ''
})

describe('MarkLayer', () => {
  it('Alt+press marks once, at the press: no marking mode, nothing moves, the click is the mark\'s', async () => {
    const { marks } = await make()
    const down = pointer('pointerdown', 120, 110, { altKey: true })
    expect(down.defaultPrevented).toBe(true)
    await nextTick()
    // a held press: whatever happens before the release, the thing pressed is the thing marked
    expect(marks.picking).toBe(false)
    expect(document.querySelector('.mk-w.on')).toBeNull()
    R.y = 300
    await wait(120)
    pointer('pointerup', 120, 110, { altKey: true })
    R.y = 100
    const clickE = new MouseEvent('click', { bubbles: true, cancelable: true })
    document.body.dispatchEvent(clickE)
    expect(clickE.defaultPrevented).toBe(true)
    expect(marks.marks.map((m) => m.target)).toEqual([menu])
    expect(marks.picking).toBe(false)
    // and again on it takes it back
    await click(120, 110, { altKey: true })
    expect(marks.marks).toEqual([])
  })

  it('Alt+drag marks a free box from the press to the release, without marking mode', async () => {
    const { marks } = await make()
    pointer('pointerdown', 10, 10, { altKey: true })
    pointer('pointermove', 60, 40, { altKey: true })
    pointer('pointerup', 60, 40, { altKey: true })
    await nextTick()
    expect(marks.picking).toBe(false)
    expect(marks.marks.map((m) => m.target)).toEqual([{ kind: 'box', rect: { x: 10, y: 10, width: 50, height: 30 } }])
  })

  it('Alt held is the store\'s (the canvas keeps its own tip away)', async () => {
    const { marks } = await make()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt', altKey: true }))
    expect(marks.alt).toBe(true)
    window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Alt', altKey: false }))
    expect(marks.alt).toBe(false)
  })

  it('the hover name sits above its outline, or below it when that would go under the bars', async () => {
    const tb = document.createElement('div')
    tb.dataset.region = 'titlebar'
    document.body.append(tb)
    stubRect(tb, 0, 0, 800, 40)
    let O = { x: 400, y: 50, width: 60, height: 30 }
    const other: MarkTarget = { kind: 'node', ref: { kind: 'state', id: 'shop' }, name: 'shop' }
    const inB = (b: Rect, x: number, y: number) => x >= b.x && x <= b.x + b.width && y >= b.y && y <= b.y + b.height
    const { marks } = await make({ hit: (x, y) => (inB(O, x, y) ? other : null), rect: (t) => (t.kind === 'node' ? O : null) })
    marks.start()
    await frame()
    await nextTick()
    pointer('pointermove', O.x + 10, O.y + 10)
    await nextTick()
    expect(document.querySelector('.mk-hl')!.textContent).toContain('shop')
    expect(document.querySelector('.mk-name')!.classList).toContain('below')
    O = { x: 400, y: 400, width: 60, height: 30 }
    pointer('pointermove', 410, 410)
    await nextTick()
    expect(document.querySelector('.mk-name')!.classList).not.toContain('below')
  })
  it('a pane that appears after the layer (the log opening) is watched for resizes too', async () => {
    const seen: Element[] = []
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe(el: Element) {
          seen.push(el)
        }
        disconnect() {}
        unobserve() {}
      },
    )
    await make()
    const pane = document.createElement('div')
    pane.dataset.region = 'log'
    document.body.append(pane)
    await wait(0)
    expect(seen).toContain(pane)
    vi.unstubAllGlobals()
  })

  it('Esc closes a menu open over marking before it ends marking', async () => {
    const { marks } = await make()
    marks.start()
    let open = true
    const hide = vi.fn(() => (open = false))
    offs.push(register('popover', () => open, hide))
    expect(handleEscape()).toBe(true)
    expect(hide).toHaveBeenCalledOnce()
    expect(marks.picking).toBe(true)
    expect(handleEscape()).toBe(true)
    expect(marks.picking).toBe(false)
  })

  it('a mark panned out of view: its badge sits at the edge, pointing at it', async () => {
    const clip = { x: 0, y: 40, width: 500, height: 400 }
    const { marks } = await make({ full: (t) => (t.kind === 'node' ? { r: { x: 900, y: 200, width: 80, height: 30 }, clip } : null) })
    marks.pick(menu)
    marks.stop()
    await frame()
    await nextTick()
    const badge = document.querySelector<HTMLElement>('[data-badge="1"]')!
    expect(badge.classList.contains('edge')).toBe(true)
    expect(badge.dataset.edge).toBe('right')
    expect(parseFloat(badge.style.left)).toBeLessThanOrEqual(clip.x + clip.width)
    expect(badge.getAttribute('aria-label')).toContain('off view')
  })

  it('away: the badge carries the short tag, its tip the whole reason; a mark made on another step says so beside its badge', async () => {
    const { marks, canvas } = await make()
    useRun().select(1)
    marks.pick(menu)
    canvas.enterState('list')
    await frame()
    await nextTick()
    const b = document.querySelector<HTMLElement>('[data-badge="1"]')!
    expect(b.querySelector('.mk-why')!.textContent).toBe(i18n.global.t('mk.level1'))
    expect(b.getAttribute('aria-label')).toContain(i18n.global.t('mk.goneL1'))
    canvas.leave()
    useRun().select(3)
    await frame()
    await nextTick()
    const seq = useRun().steps[1].seq
    expect(b.classList.contains('away')).toBe(false)
    expect(b.querySelector('.mk-step')!.textContent).toBe(`#${seq}`)
    expect(b.getAttribute('aria-label')).toContain(i18n.global.t('mk.otherStep', { n: seq }))
  })

  it('grey badges line up after the breadcrumb and wrap to a new row before the canvas edge or the zoom controls', async () => {
    const { marks, canvas } = await make()
    const cvEl = document.createElement('div')
    cvEl.dataset.region = 'canvas'
    cvEl.innerHTML = '<nav class="bc"></nav><div class="cc"></div>'
    document.body.appendChild(cvEl)
    stubRect(cvEl, 0, 40, 400, 500)
    stubRect(cvEl.querySelector('.bc')!, 8, 48, 60, 24)
    stubRect(cvEl.querySelector('.cc')!, 300, 48, 92, 28)
    for (let i = 0; i < 4; i++) marks.pick({ kind: 'node', ref: { kind: 'state', id: `s${i}` }, name: `s${i}` })
    canvas.enterState('list')
    await frame()
    await nextTick()
    const bs = [1, 2, 3, 4].map((n) => styleBox(document.querySelector<HTMLElement>(`[data-badge="${n}"]`)!))
    const cc = { x: 300, y: 48, width: 92, height: 28 }
    for (const b of bs) {
      const w = { ...b, width: document.querySelector<HTMLElement>('.mk-badge')!.offsetWidth || 70, height: 20 }
      expect(overlaps(w, cc)).toBe(false)
      expect(b.x + w.width).toBeLessThanOrEqual(400)
    }
    // the first after the breadcrumb
    expect(bs[0].x).toBeGreaterThanOrEqual(68)
    // more than one row
    expect(new Set(bs.map((b) => b.y)).size).toBeGreaterThan(1)
  })

  it('over a scenario\'s code the grey badges come after its tabs, short of the ×', async () => {
    const { marks, canvas } = await make()
    const cvEl = document.createElement('div')
    cvEl.dataset.region = 'canvas'
    cvEl.innerHTML = '<nav class="bc"></nav><div class="cc"></div><div class="cr"><div class="cr-h"><div role="tablist"></div><button class="cr-x"></button></div></div>'
    document.body.appendChild(cvEl)
    stubRect(cvEl, 0, 40, 400, 500)
    stubRect(cvEl.querySelector('.bc')!, 8, 48, 60, 24)
    stubRect(cvEl.querySelector('[role="tablist"]')!, 0, 40, 180, 36)
    stubRect(cvEl.querySelector('.cr-x')!, 368, 44, 28, 28)
    for (let i = 0; i < 4; i++) marks.pick({ kind: 'node', ref: { kind: 'state', id: `s${i}` }, name: `s${i}` })
    canvas.enterState('list')
    await frame()
    await nextTick()
    const bs = [1, 2, 3, 4].map((n) => styleBox(document.querySelector<HTMLElement>(`[data-badge="${n}"]`)!))
    expect([bs[0].x, bs[0].y]).toEqual([188, 48])
    for (const b of bs) expect(overlaps({ ...b, width: 70, height: 20 }, { x: 368, y: 44, width: 28, height: 28 })).toBe(false)
  })

  // a character of Chinese, Japanese or Korean is a whole em wide: counted as narrow, the labels lay
  // over one another
  it.each(['en', 'zh-TW', 'zh-CN', 'ja', 'ko'] as const)('grey badges side by side leave room for their whole label (%s)', async (lang) => {
    i18n.global.locale.value = lang
    onTestFinished(() => void (i18n.global.locale.value = 'en'))
    const { marks, canvas } = await make()
    const cvEl = document.createElement('div')
    cvEl.dataset.region = 'canvas'
    document.body.appendChild(cvEl)
    stubRect(cvEl, 0, 40, 1200, 500)
    for (let i = 0; i < 3; i++) marks.pick({ kind: 'node', ref: { kind: 'state', id: `s${i}` }, name: `s${i}` })
    canvas.enterState('list')
    await frame()
    await nextTick()
    const bs = [1, 2, 3].map((n) => document.querySelector<HTMLElement>(`[data-badge="${n}"]`)!)
    const label = bs[0].querySelector('.mk-why')!.textContent!
    // the number, the gap, the label at 11 px and the padding after it
    const wide = 20 + 4 + estimate(label, 11) + 7
    for (let i = 1; i < bs.length; i++) expect(parseFloat(bs[i].style.left) - parseFloat(bs[i - 1].style.left)).toBeGreaterThanOrEqual(wide)
  })

  it('the shelf sits on the breadcrumb\'s centre line: the badge and its tag centred on it, each wrapped row centred the same', async () => {
    i18n.global.locale.value = 'zh-TW'
    onTestFinished(() => void (i18n.global.locale.value = 'en'))
    const { marks, canvas } = await make()
    const cvEl = document.createElement('div')
    cvEl.dataset.region = 'canvas'
    cvEl.innerHTML = '<nav class="bc"></nav><div class="cc"></div>'
    document.body.appendChild(cvEl)
    stubRect(cvEl, 0, 40, 400, 500)
    // a breadcrumb 34 px tall: its centre at 65, not at the canvas top + 8 + 10
    stubRect(cvEl.querySelector('.bc')!, 8, 48, 60, 34)
    stubRect(cvEl.querySelector('.cc')!, 300, 48, 92, 28)
    for (let i = 0; i < 4; i++) marks.pick({ kind: 'node', ref: { kind: 'state', id: `s${i}` }, name: `s${i}` })
    canvas.enterState('list')
    await frame()
    await nextTick()
    const bs = [1, 2, 3, 4].map((n) => document.querySelector<HTMLElement>(`[data-badge="${n}"]`)!)
    expect(bs[0].querySelector('.mk-why')!.textContent).toBe('在第 1 層 →')
    const crumb = 48 + 34 / 2
    const ys = bs.map((b) => parseFloat(b.style.top) + 20 / 2)
    expect(Math.abs(ys[0] - crumb)).toBeLessThanOrEqual(1)
    // a row below keeps the same centring, one row down
    const rows = [...new Set(ys)].sort((a, b) => a - b)
    expect(rows.length).toBeGreaterThan(1)
    for (const y of rows) expect((y - crumb) % 28).toBe(0)
    // the tag is centred in its badge: a flex row centred across, one line the badge's height
    const css = (await import('./MarkLayer.vue?raw')).default as string
    const rule = (sel: string) => new RegExp(`(^|\\n)${sel.replace(/[.]/g, '\\.')}\\s*\\{([^}]*)\\}`).exec(css)?.[2] ?? ''
    expect(rule('.mk-badge')).toMatch(/align-items:\s*center/)
    expect(rule('.mk-badge')).toMatch(/height:\s*20px/)
    expect(rule('.mk-badge')).toMatch(/line-height:\s*20px/)
  })

  it('a mark whose thing is gone says so on its grey badge, to a screen reader too', async () => {
    const { marks } = await make()
    marks.pick({ kind: 'dom', ref: 'nowhere', name: 'x' })
    marks.stop()
    await frame()
    await nextTick()
    const badge = document.querySelector<HTMLElement>('[data-badge="1"]')!
    expect(badge.classList.contains('away')).toBe(true)
    expect(badge.textContent).toContain('no longer there')
    expect(badge.getAttribute('aria-label')).toContain('no longer there')
  })

  it('hovering the badge of a mark not on screen outlines where the click goes', async () => {
    const { marks, canvas } = await make()
    const cv = document.createElement('div')
    cv.dataset.region = 'canvas'
    document.body.append(cv)
    stubRect(cv, 0, 40, 600, 400)
    marks.pick(menu)
    canvas.enterState('list')
    await frame()
    await nextTick()
    document.querySelector('[data-badge="1"]')!.dispatchEvent(new MouseEvent('mouseenter'))
    await nextTick()
    const peek = document.querySelector<HTMLElement>('.mk-peek')!
    expect(peek).not.toBeNull()
    expect(peek.style.top).toBe('40px')
    expect(peek.style.width).toBe('600px')
  })

  it('a token hovered in the composer outlines its thing', async () => {
    const { marks } = await make()
    marks.pick(menu)
    marks.stop()
    await frame()
    marks.hovered = 1
    await nextTick()
    const peek = document.querySelector<HTMLElement>('.mk-peek')!
    expect(peek).not.toBeNull()
    expect(peek.style.left).toBe(`${R.x}px`)
  })

  it('badges stay below the title bar', async () => {
    const tb = document.createElement('div')
    tb.dataset.region = 'titlebar'
    document.body.append(tb)
    stubRect(tb, 0, 0, 800, 40)
    const top: MarkTarget = { kind: 'box', rect: { x: 50, y: 5, width: 40, height: 20 } }
    const { marks } = await make()
    marks.markOnce(top)
    await frame()
    await nextTick()
    expect(parseFloat(document.querySelector<HTMLElement>('[data-badge="1"]')!.style.top)).toBeGreaterThanOrEqual(40)
  })

  it('and below the bar that asks whether to trust a scenario, while it is open', async () => {
    const bar = document.createElement('div')
    bar.className = 'trb-w on'
    document.body.append(bar)
    stubRect(bar, 0, 40, 800, 36)
    const { marks } = await make()
    marks.markOnce({ kind: 'box', rect: { x: 50, y: 50, width: 40, height: 20 } })
    await frame()
    await nextTick()
    expect(parseFloat(document.querySelector<HTMLElement>('[data-badge="1"]')!.style.top)).toBe(78)
  })

  it('measuring stops once nothing changes (no loop every frame for as long as marks exist)', async () => {
    const { marks } = await make()
    marks.markOnce(menu)
    await wait(700)
    const spy = vi.spyOn(window, 'requestAnimationFrame')
    await wait(150)
    expect(spy).not.toHaveBeenCalled()
    // a change measures again
    window.dispatchEvent(new Event('resize'))
    await frame()
    expect(spy).toHaveBeenCalled()
    await wait(700)
    spy.mockClear()
    // the canvas pans or zooms: it says so
    moved()
    expect(spy).toHaveBeenCalled()
    spy.mockRestore()
  })

  it('while a surface is between two views a badge stays where it was (not called gone)', async () => {
    let busy = false
    const { marks } = await make({ busy: () => busy, rect: (t) => (busy ? null : t.kind === 'node' ? R : null) })
    marks.pick(menu)
    marks.stop()
    await frame()
    await nextTick()
    busy = true
    moved()
    await frame()
    await nextTick()
    const badge = document.querySelector<HTMLElement>('[data-badge="1"]')!
    expect(badge.classList.contains('away')).toBe(false)
    expect(badge.style.left).toBe(`${R.x - 10}px`)
  })

  it('hovering names the target; a second click takes the mark back; a drag marks a free box', async () => {
    const { marks } = await make()
    marks.start()
    await nextTick()
    pointer('pointermove', 120, 110)
    await nextTick()
    expect(document.querySelector('.mk-hl')!.textContent).toContain('menu')
    await click(120, 110)
    pointer('pointermove', 121, 111)
    await nextTick()
    expect(document.querySelector('.mk-hl')!.textContent).toContain('Click again to remove @image1')
    await click(120, 110)
    expect(marks.marks).toEqual([])
    // a press on empty space that never moves marks nothing; a drag past 5 px marks a box
    await click(10, 10)
    expect(marks.marks).toEqual([])
    pointer('pointerdown', 10, 10)
    pointer('pointermove', 60, 40)
    pointer('pointerup', 60, 40)
    await nextTick()
    expect(marks.marks.map((m) => m.target)).toEqual([{ kind: 'box', rect: { x: 10, y: 10, width: 50, height: 30 } }])
  })

  it('a mark stays outlined on its thing after the pointer leaves, follows it through a pan and a re-render, and a second click there takes it back', async () => {
    let at = { ...R }
    const { marks } = await make({ rect: (t) => (t.kind === 'node' ? at : null) })
    marks.start()
    await nextTick()
    await click(120, 110)
    pointer('pointermove', 600, 600)
    await frame()
    await nextTick()
    // the pointer is gone: no hover outline, yet the mark's own outline sits on its thing
    expect(document.querySelector('.mk-hl')).toBeNull()
    const out = () => document.querySelector<HTMLElement>('.mk-o[data-mark-n="1"]')
    expect(styleBox(out()!)).toMatchObject({ x: R.x, y: R.y, width: R.width })
    // the canvas pans (and re-renders): the outline goes with its thing
    at = { ...R, x: R.x + 30, y: R.y + 40 }
    moved()
    await frame()
    await nextTick()
    expect(styleBox(out()!)).toMatchObject({ x: R.x + 30, y: R.y + 40 })
    // a drawn box is outlined too
    marks.toggle({ kind: 'box', rect: { x: 300, y: 300, width: 50, height: 40 } })
    await frame()
    await nextTick()
    expect(styleBox(document.querySelector<HTMLElement>('.mk-o[data-mark-n="2"]')!)).toMatchObject({ x: 300, y: 300, width: 50 })
    // a second click on the thing where it is now takes its mark back, outline and badge with it
    at = { ...R }
    moved()
    await frame()
    await click(120, 110)
    await frame()
    await nextTick()
    expect(marks.marks.map((m) => m.n)).toEqual([1])
    expect(document.querySelectorAll('.mk-o')).toHaveLength(1)
    expect(document.querySelectorAll('.mk-badge')).toHaveLength(1)
  })

  it('a press inside a drawn box takes the box back (the smallest box wins), even over a thing it holds', async () => {
    const { marks } = await make()
    marks.start()
    await nextTick()
    const big = { kind: 'box', rect: { x: 90, y: 90, width: 200, height: 100 } } as const
    const small = { kind: 'box', rect: { x: 95, y: 95, width: 100, height: 60 } } as const
    marks.toggle(big)
    marks.toggle(small)
    // hovering inside both: the smaller box is outlined, and the words say a click takes it back
    pointer('pointermove', 120, 110)
    await nextTick()
    const hl = document.querySelector<HTMLElement>('.mk-hl')!
    expect(hl.textContent).toContain('Click again to remove @image2')
    expect(hl.classList).toContain('again')
    await click(120, 110)
    expect(marks.marks.map((m) => m.target)).toEqual([big])
    // inside the big box only, beside "menu": the big box goes, menu is not marked
    await click(250, 170)
    expect(marks.marks).toEqual([])
  })

  it('while marking every part of the work area is marked, a button there too, and the title bar\'s status; the rest of the title bar and the spared controls still work', async () => {
    const { marks } = await make()
    const host = document.createElement('div')
    host.innerHTML = `
      <div data-region="titlebar"><div class="st"><span class="st-tx">Running</span></div><button id="runs">runs</button></div>
      <div class="work"><div data-region="canvas"><nav class="bc"><span class="bc-tx">home</span></nav><div class="cc"><button id="zin">+</button></div></div>
      <div data-region="inspector"><div class="ib"><button class="rh" data-mark="rule:states.a.events.go@3" data-mark-name="go"><span id="rn">go</span></button><div id="blank"></div></div></div></div>`
    document.body.appendChild(host)
    marks.start()
    await nextTick()
    /** a press and release on `el`, as the page's own pointer events */
    const on = async (id: string) => {
      const el = document.querySelector(id)!
      document.elementFromPoint = () => el
      const o = { clientX: 500, clientY: 500, button: 0, bubbles: true, cancelable: true }
      const down = new PointerEvent('pointerdown', o)
      el.dispatchEvent(down)
      el.dispatchEvent(new PointerEvent('pointerup', o))
      await new Promise((r) => setTimeout(r, 0))
      return down.defaultPrevented
    }
    expect(await on('.bc-tx')).toBe(true)
    // a rule row's button is marked, not pressed
    expect(await on('#rn')).toBe(true)
    // blank pane space: the press is marking's, but marks nothing
    expect(await on('#blank')).toBe(true)
    expect(marks.marks.map((m) => m.target)).toEqual([
      { kind: 'dom', ref: 'breadcrumb', name: 'home' },
      { kind: 'dom', ref: 'rule:states.a.events.go@3', name: 'go' },
    ])
    // the rest of the title bar and the zoom controls still do what they do
    expect(await on('#runs')).toBe(false)
    expect(await on('#zin')).toBe(false)
    expect(marks.marks).toHaveLength(2)
    // the title bar's status is marked (it says what it is about)
    expect(await on('.st-tx')).toBe(true)
    expect(marks.marks.at(-1)!.target).toEqual({ kind: 'dom', ref: 'status', name: 'Running' })
  })

  it('Ctrl+Z / Ctrl+Shift+Z outside the composer step its history while there are marks: an Alt+click mark is taken back from the page', async () => {
    const { marks } = await make()
    const z = (o: KeyboardEventInit = {}, el: Element = work()) => {
      const e = new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true, ...o })
      el.dispatchEvent(e)
      return e.defaultPrevented
    }
    // nothing marked: the key is not marking's (the canvas says what it says)
    expect(z()).toBe(false)
    await click(120, 110, { altKey: true })
    expect(marks.marks).toHaveLength(1)
    expect(z()).toBe(true)
    expect(marks.marks).toHaveLength(0)
    // picking with nothing marked yet: still marking's; Ctrl+Shift+Z brings it back
    marks.start()
    expect(z({ shiftKey: true })).toBe(true)
    expect(marks.marks).toHaveLength(1)
    // typing in a field is the field's own
    const input = document.createElement('input')
    work().appendChild(input)
    expect(z({}, input)).toBe(false)
    expect(marks.marks).toHaveLength(1)
  })

  it('Esc ends picking first', async () => {
    const { marks } = await make()
    marks.start()
    expect(handleEscape()).toBe(true)
    expect(marks.picking).toBe(false)
  })

  it('badges: hovering shows a dashed outline only; a click or Enter goes to the mark', async () => {
    const { marks, canvas } = await make()
    marks.pick(menu)
    marks.stop()
    await frame()
    await nextTick()
    const badge = document.querySelector<HTMLButtonElement>('[data-badge="1"]')!
    expect(badge).not.toBeNull()
    badge.dispatchEvent(new MouseEvent('mouseenter'))
    await nextTick()
    expect(document.querySelector('.mk-peek')).not.toBeNull()
    // the canvas does not move for a hover
    expect(canvas.reveal).toBeNull()
    const go = vi.spyOn(marks, 'goTo').mockResolvedValue()
    badge.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    expect(go).toHaveBeenCalledWith(1)
    badge.click()
    expect(go).toHaveBeenCalledTimes(2)
    await flushPromises()
  })

  it('a mark not on screen shows its badge grey with why', async () => {
    const { marks, canvas } = await make()
    marks.pick(menu)
    canvas.enterState('list')
    await frame()
    await nextTick()
    const badge = document.querySelector<HTMLElement>('[data-badge="1"]')!
    expect(badge.classList.contains('away')).toBe(true)
    expect(badge.textContent).toContain('level 1')
  })
})

describe('MarkLayer, marking v2', () => {
  it('there is no marking bar or note box: marking shows only on the page and in the composer\'s toggle', async () => {
    const { marks } = await make()
    marks.start()
    await click(120, 110)
    await frame()
    await nextTick()
    expect(marks.marks).toHaveLength(1)
    expect(document.querySelector('.mk-w, .mk-bar, .mk-nb, .mk-note')).toBeNull()
  })

  it('a box being drawn: from 4 px the composer is told to fade; on release it comes back with the new mark', async () => {
    const { marks } = await make()
    marks.start()
    pointer('pointerdown', 300, 300)
    pointer('pointermove', 302, 302)
    expect(marks.drawing).toBe(false)
    pointer('pointermove', 304, 300)
    expect(marks.drawing).toBe(true)
    pointer('pointermove', 400, 380)
    pointer('pointerup', 400, 380)
    expect(marks.drawing).toBe(false)
    expect(marks.marks.map((m) => m.target)).toEqual([{ kind: 'box', rect: { x: 300, y: 300, width: 100, height: 80 } }])
  })

  it('a single click mark never fades the composer', async () => {
    const { marks } = await make()
    marks.start()
    pointer('pointerdown', 120, 110)
    expect(marks.drawing).toBe(false)
    pointer('pointerup', 120, 110)
    expect(marks.drawing).toBe(false)
    expect(marks.marks).toHaveLength(1)
  })

  it('Esc mid-drag drops the box: the composer comes back, marking stays on, and the release marks nothing and reaches nothing', async () => {
    const { marks } = await make()
    marks.start()
    pointer('pointerdown', 300, 300)
    pointer('pointermove', 360, 350)
    expect(marks.drawing).toBe(true)
    const esc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    window.dispatchEvent(esc)
    expect(esc.defaultPrevented).toBe(true)
    expect(marks.drawing).toBe(false)
    expect(marks.picking).toBe(true)
    await nextTick()
    expect(document.querySelector('.mk-drag')).toBeNull()
    const up = pointer('pointerup', 380, 360)
    expect(up.defaultPrevented).toBe(true)
    expect(marks.marks).toEqual([])
  })

  it('the composer, its full-size picture and a toast are never mark targets', async () => {
    const { marks } = await make()
    marks.start()
    for (const cls of ['ag', 'pv-zoom', 'p-toast-message']) {
      const el = document.createElement('div')
      el.className = cls
      if (cls === 'p-toast-message') {
        // a toast on the panel's one stack (a notice, its button)
        const stack = document.createElement('div')
        stack.className = 'p-toast'
        stack.appendChild(el)
        work().appendChild(stack)
      } else work().appendChild(el)
      const e = new PointerEvent('pointerdown', { clientX: 120, clientY: 110, button: 0, bubbles: true, cancelable: true })
      el.dispatchEvent(e)
      el.dispatchEvent(new PointerEvent('pointerup', { clientX: 120, clientY: 110, button: 0, bubbles: true, cancelable: true }))
      expect(e.defaultPrevented).toBe(false)
    }
    expect(marks.marks).toEqual([])
  })

  it('while marking, a marked thing\'s hover says a click takes it back, and the click does', async () => {
    const { marks } = await make()
    marks.start()
    await click(120, 110)
    pointer('pointermove', 125, 112)
    await nextTick()
    expect(document.querySelector('.mk-hl .mk-name')!.textContent).toBe(i18n.global.t('mk.again', { tok: '@image1' }))
    await click(125, 112)
    expect(marks.marks).toEqual([])
  })
})
