import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import toy from '../api/__fixtures__/toy-run.json'
import type { UiRun } from '../api/contract'
import { handleEscape, register } from '../domain/escStack'
import { addSurface, moved, type MarkTarget, type Rect, type Surface } from '../domain/markTarget'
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

  it('the marking bar says what was added; 完成 ends marking', async () => {
    const { marks } = await make()
    marks.start()
    await click(120, 110)
    const bar = document.querySelector('.mk-bar')!
    expect(bar.textContent).toContain('1 line added to the message')
    // it says how: a click adds, a second takes back, a drag boxes
    expect(bar.querySelector('.mk-how')!.textContent).toContain(i18n.global.t('mk.how'))
    bar.querySelector<HTMLButtonElement>('[data-a="done"]')!.click()
    await nextTick()
    expect(marks.picking).toBe(false)
  })

  it('Alt held is the store\'s (the canvas keeps its own tip away)', async () => {
    const { marks } = await make()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt', altKey: true }))
    expect(marks.alt).toBe(true)
    window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Alt', altKey: false }))
    expect(marks.alt).toBe(false)
  })

  it('the note box opens after an Alt mark too, keeps off other marks, and a click elsewhere closes it', async () => {
    const other: MarkTarget = { kind: 'box', rect: { x: R.x + R.width + 4, y: R.y - 10, width: 240, height: 50 } }
    const { marks } = await make()
    marks.markOnce(other)
    marks.editing = null
    await click(120, 110, { altKey: true })
    await frame()
    await nextTick()
    const note = document.querySelector<HTMLElement>('.mk-nb')
    expect(note).not.toBeNull()
    expect(overlaps(styleBox(note!), other.rect)).toBe(false)
    expect(overlaps(styleBox(note!), R)).toBe(false)
    await click(600, 600)
    await nextTick()
    expect(marks.editing).toBeNull()
    expect(document.querySelector('.mk-note')).toBeNull()
  })

  it('the note box is one row: the mark\'s chip, the field, and × (Enter) that closes it, the mark and its note kept, the keys back in the prompt', async () => {
    const { marks, agent } = await make()
    const ag = document.createElement('div')
    ag.className = 'ag'
    ag.innerHTML = '<textarea></textarea>'
    document.body.appendChild(ag)
    await click(120, 110, { altKey: true })
    await frame()
    await nextTick()
    const nb = document.querySelector<HTMLElement>('.mk-nb')!
    expect(nb.querySelector('.mk-chip')!.textContent).toBe('@image1')
    const input = nb.querySelector<HTMLInputElement>('input.mk-note')!
    expect(input.placeholder).toBe(i18n.global.t('mk.notePh'))
    expect(document.activeElement).toBe(input)
    input.value = 'too dark'
    input.dispatchEvent(new Event('input'))
    await nextTick()
    const x = nb.querySelector<HTMLButtonElement>('.mk-nb-x')!
    expect(x.getAttribute('aria-label')).toBe(i18n.global.t('mk.noteClose'))
    x.click()
    await nextTick()
    expect(document.querySelector('.mk-nb')).toBeNull()
    expect(marks.marks.map((m) => [m.n, m.text])).toEqual([[1, 'too dark']])
    expect(agent.text).toBe('@image1 too dark')
    expect(document.activeElement).toBe(ag.querySelector('textarea'))
  })

  it('the note box sits right beside its mark, clear of it and of the composer, and follows the mark as it moves', async () => {
    let at = { ...R }
    const { marks } = await make({ rect: (t) => (t.kind === 'node' ? at : null) })
    // the composer stands right of the mark: the box goes elsewhere
    const ag = document.createElement('div')
    ag.className = 'ag'
    document.body.appendChild(ag)
    stubRect(ag, 300, 0, 400, 400)
    await click(120, 110, { altKey: true })
    await frame()
    await nextTick()
    const nb = () => styleBox(document.querySelector<HTMLElement>('.mk-nb')!)
    const b = nb()
    expect(overlaps(b, R)).toBe(false)
    expect(overlaps(b, { x: 300, y: 0, width: 400, height: 400 })).toBe(false)
    // beside it: within a small gap of one of its sides
    const gap = Math.max(b.x - (R.x + R.width), R.x - (b.x + b.width), b.y - (R.y + R.height), R.y - (b.y + b.height))
    expect(gap).toBeGreaterThanOrEqual(0)
    expect(gap).toBeLessThanOrEqual(12)
    // the canvas pans: the box keeps its place beside the mark
    at = { ...R, x: R.x + 30, y: R.y + 40 }
    moved()
    await frame()
    await nextTick()
    const c = nb()
    expect([c.x - b.x, c.y - b.y]).toEqual([30, 40])
    expect(marks.editing).toBe(1)
  })

  it('the hover name sits above its outline, or below it when that would go under the bars or over the open note box', async () => {
    const other: MarkTarget = { kind: 'node', ref: { kind: 'state', id: 'shop' }, name: 'shop' }
    let O = { x: 0, y: 0, width: 0, height: 0 }
    const inB = (b: Rect, x: number, y: number) => x >= b.x && x <= b.x + b.width && y >= b.y && y <= b.y + b.height
    const { marks } = await make({
      hit: (x, y) => (inB(O, x, y) ? other : inB(R, x, y) ? menu : null),
      rect: (t) => (t.kind !== 'node' ? null : t.name === 'shop' ? O : R),
    })
    await click(120, 110, { altKey: true })
    await frame()
    await nextTick()
    const nb = styleBox(document.querySelector<HTMLElement>('.mk-nb')!)
    // a thing right under the open note box: its name would cover the box, so it goes below
    O = { x: nb.x, y: nb.y + nb.height + 4, width: 60, height: 30 }
    marks.start()
    await nextTick()
    pointer('pointermove', O.x + 10, O.y + 10)
    await nextTick()
    expect(document.querySelector('.mk-hl')!.textContent).toContain('shop')
    expect(document.querySelector('.mk-name')!.classList).toContain('below')
    // a thing well clear of everything: its name sits above
    O = { x: 400, y: 400, width: 60, height: 30 }
    pointer('pointermove', 410, 410)
    await nextTick()
    expect(document.querySelector('.mk-name')!.classList).not.toContain('below')
  })

  it('the note box keeps the spaces typed in it', async () => {
    const { marks, agent } = await make()
    await click(120, 110, { altKey: true })
    await frame()
    await nextTick()
    const note = document.querySelector<HTMLInputElement>('.mk-note')!
    for (const v of ['kept', 'kept ', 'kept over']) {
      note.value = v
      note.dispatchEvent(new Event('input'))
      await nextTick()
      expect(note.value).toBe(v)
    }
    expect(agent.text).toBe('@image1 kept over')
    expect(marks.marks[0].text).toBe('kept over')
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

  it('the note box closes when its mark leaves the screen', async () => {
    const { marks, canvas } = await make()
    await click(120, 110, { altKey: true })
    await frame()
    await nextTick()
    expect(document.querySelector('.mk-note')).not.toBeNull()
    canvas.enterState('list')
    await frame()
    await nextTick()
    expect(marks.editing).toBeNull()
    expect(document.querySelector('.mk-note')).toBeNull()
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

  it('while marking every part of the work area is marked, a button there too; the title bar and the spared controls still work', async () => {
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
    // the title bar (its status too) and the zoom controls still do what they do
    expect(await on('.st-tx')).toBe(false)
    expect(await on('#runs')).toBe(false)
    expect(await on('#zin')).toBe(false)
    expect(marks.marks).toHaveLength(2)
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
    marks.editing = null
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
