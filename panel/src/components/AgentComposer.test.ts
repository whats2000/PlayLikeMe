import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { nextTick } from 'vue'
import toy from '../api/__fixtures__/toy-run.json'
import { api } from '../api/client'
import type { UiRun } from '../api/contract'
import { handleEscape } from '../domain/escStack'
import { i18n } from '../i18n'
import { useAgent } from '../stores/agent'
import { useConnection } from '../stores/connection'
import { useMarks } from '../stores/marks'
import { useRun } from '../stores/run'
import { useSelection } from '../stores/selection'
import { useCanvas } from '../stores/canvas'
import { addSurface } from '../domain/markTarget'
import AgentComposer from './AgentComposer.vue'

vi.mock('../composables/markShot', () => ({
  thumbOf: vi.fn(async () => 'data:image/png;base64,THUMB'),
  panelShot: vi.fn(async () => null),
  cropOf: vi.fn(async (_shot: string, r: { x: number }) => `data:image/png;base64,CROP${r.x}`),
  SHOT_MAX: 8 * 1024 * 1024,
}))

const mounted: { unmount(): void }[] = []
async function make() {
  const pinia = createPinia()
  setActivePinia(pinia)
  useRun().doc = structuredClone(toy) as unknown as UiRun
  useRun().index = 2
  useConnection().state = 'online'
  vi.spyOn(api, 'handoff').mockResolvedValue({ id: 3 })
  vi.spyOn(api, 'withdrawHandoff').mockResolvedValue({ ok: true })
  const w = mount(AgentComposer, { attachTo: document.body, global: { plugins: [pinia, i18n, PrimeVue] } })
  mounted.push(w)
  const agent = useAgent()
  return { w, agent }
}
const btn = () => document.querySelector<HTMLButtonElement>('[data-agent]')!
const box = () => document.querySelector<HTMLElement>('.ag')
const ta = () => box()!.querySelector('textarea')!
/** open it (a mark may have opened it already) */
async function openIt() {
  if (!useAgent().open) btn().click()
  await nextTick()
  await flushPromises()
}
/** 預覽 open: its pictures are taken once it has unfolded (two frames after): wait till no
 * spinner is left */
async function shotsIn() {
  await flushPromises()
  await vi.waitFor(() => expect(box()?.querySelector('.ag-pv .pv-wait') ?? null).toBeNull(), { timeout: 3000, interval: 10 })
  await flushPromises()
}
function key(el: Element, k: string, o: KeyboardEventInit = {}) {
  el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...o }))
}

beforeEach(() => {
  i18n.global.locale.value = 'en'
})
afterEach(() => {
  for (const w of mounted.splice(0)) w.unmount()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('AgentComposer', () => {
  it('grows out of the icon with the focus in its text field', async () => {
    await make()
    expect(box()).toBeNull()
    await openIt()
    expect(box()).not.toBeNull()
    expect(document.activeElement).toBe(ta())
    expect(btn().getAttribute('aria-expanded')).toBe('true')
  })

  it('its header holds where you are and the ×', async () => {
    const { agent } = await make()
    await openIt()
    const h = box()!.querySelector('.ag-h')!
    expect(h.querySelector('.ag-where')!.textContent).toBe(agent.where)
    expect(h.querySelector('.ag-x')).not.toBeNull()
  })

  it('×, Esc and (only when empty) a click outside collapse it; the words stay', async () => {
    const { agent } = await make()
    await openIt()
    agent.text = 'half a thought'
    key(ta(), 'Escape')
    await nextTick()
    expect(agent.open).toBe(false)
    expect(document.activeElement).toBe(btn())
    await openIt()
    expect(ta().value).toBe('half a thought')
    box()!.querySelector<HTMLButtonElement>('.ag-x')!.click()
    await nextTick()
    expect(agent.open).toBe(false)
    await openIt()
    // with words in it, a click outside (selecting a node, a step) leaves it open
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    await nextTick()
    expect(agent.open).toBe(true)
    expect(agent.text).toBe('half a thought')
    // empty, it folds
    agent.text = ''
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    await nextTick()
    expect(agent.open).toBe(false)
  })

  it('the chips lie on their tokens: the overlay takes the field\'s own metrics and scrolls with it', async () => {
    await make()
    await openIt()
    const el = ta()
    Object.assign(el.style, { fontSize: '13px', lineHeight: '18.75px', letterSpacing: '0.2px', fontFamily: 'serif', padding: '7px 9px 5px 9px', whiteSpace: 'pre-wrap' })
    vi.spyOn(el, 'clientWidth', 'get').mockReturnValue(300)
    vi.spyOn(el, 'clientHeight', 'get').mockReturnValue(120)
    el.scrollTop = 64
    el.dispatchEvent(new Event('scroll'))
    await nextTick()
    await nextTick()
    const m = box()!.querySelector<HTMLElement>('.ag-mirror')!
    expect(m.style.lineHeight).toBe('18.75px')
    expect(m.style.fontSize).toBe('13px')
    expect(m.style.letterSpacing).toBe('0.2px')
    expect(m.style.fontFamily).toBe('serif')
    expect(m.style.paddingTop).toBe('7px')
    expect(m.style.paddingLeft).toBe('9px')
    expect(m.style.paddingRight).toBe('9px')
    // the wrap width is the field's (no scrollbar), and it can scroll as far as the field
    expect(m.style.width).toBe('300px')
    expect(m.style.boxSizing).toBe('border-box')
    expect(parseFloat(m.style.paddingBottom)).toBeGreaterThanOrEqual(5 + 120)
    expect(m.scrollTop).toBe(64)
  })

  it('Esc from a button inside it is the popover layer: it does not clear the selection', async () => {
    const { agent } = await make()
    useSelection().set([{ kind: 'state', id: 'menu' }], { kind: 'state', id: 'menu' })
    await openIt()
    box()!.querySelector<HTMLButtonElement>('.ag-x')!.focus()
    expect(handleEscape()).toBe(true)
    expect(agent.open).toBe(false)
    expect(useSelection().items).toHaveLength(1)
  })

  it('Tab cycles × → text → 預覽 → 標記 → send', async () => {
    const { agent } = await make()
    agent.text = 'x'
    await openIt()
    const order: string[] = []
    const name = (el: Element | null) => (el?.tagName === 'TEXTAREA' ? 'text' : (el?.getAttribute('data-a') ?? '?'))
    for (let i = 0; i < 6; i++) {
      order.push(name(document.activeElement))
      key(document.activeElement!, 'Tab')
      await nextTick()
    }
    expect(order).toEqual(['text', 'preview', 'mark', 'send', 'close', 'text'])
    // now on 預覽: Shift+Tab goes back up, through the text to ×
    key(document.activeElement!, 'Tab', { shiftKey: true })
    key(document.activeElement!, 'Tab', { shiftKey: true })
    expect(name(document.activeElement)).toBe('close')
  })

  it('預覽 shows the exact text the agent will receive, numbers kept whole', async () => {
    const { agent } = await make()
    await openIt()
    agent.text = 'see #2'
    box()!.querySelector<HTMLButtonElement>('[data-a="preview"]')!.click()
    await nextTick()
    const pre = box()!.querySelector('pre')!
    expect(pre.textContent).toBe(agent.preview)
    expect([...pre.querySelectorAll('.nb')].map((x) => x.textContent)).toContain('2')
  })

  it('Ctrl+Enter sends; the composer collapses', async () => {
    const { agent } = await make()
    await openIt()
    agent.text = 'go'
    await nextTick()
    key(ta(), 'Enter', { ctrlKey: true })
    await flushPromises()
    expect(api.handoff).toHaveBeenCalledTimes(1)
    expect(agent.open).toBe(false)
  })

  it('while it is being handed over, 交給 agent is a disabled spinner that says so', async () => {
    const { agent } = await make()
    let done!: (v: { id: number }) => void
    vi.mocked(api.handoff).mockImplementationOnce(() => new Promise((r) => (done = r)))
    await openIt()
    agent.text = 'go'
    await nextTick()
    box()!.querySelector<HTMLButtonElement>('[data-a="send"]')!.click()
    await flushPromises()
    const b = box()!.querySelector<HTMLButtonElement>('[data-a="send"]')!
    expect(b.disabled).toBe(true)
    expect(b.getAttribute('aria-busy')).toBe('true')
    expect(b.querySelector('.ag-spin')).not.toBeNull()
    expect(b.textContent).toContain(i18n.global.t('ag.sending'))
    done({ id: 9 })
    await flushPromises()
    expect(agent.open).toBe(false)
  })

  it('send is disabled with nothing to say', async () => {
    await make()
    await openIt()
    expect(box()!.querySelector<HTMLButtonElement>('[data-a="send"]')!.disabled).toBe(true)
  })

  it('the judgements are listed, each removable', async () => {
    const { agent } = await make()
    agent.judge('menu')
    await openIt()
    const rows = box()!.querySelectorAll('.ag-jr')
    expect(rows).toHaveLength(1)
    expect(rows[0].textContent).toContain('Step #2 is really: menu')
    rows[0].querySelector<HTMLButtonElement>('button')!.click()
    await nextTick()
    expect(agent.judgements).toEqual([])
  })

  it('the judgements block says they go with the handoff; a chip whose mark has no picture says so', async () => {
    const { agent } = await make()
    agent.judge('menu')
    const { thumbOf } = await import('../composables/markShot')
    vi.mocked(thumbOf).mockResolvedValueOnce(null)
    useMarks().pick({ kind: 'dom', ref: 'timeline', name: 'Timeline' })
    await flushPromises()
    await openIt()
    expect(box()!.querySelector('.ag-j')!.getAttribute('aria-description')).toBe(i18n.global.t('ag.chipsTip'))
    useMarks().kept[0].thumb = null
    box()!.querySelector<HTMLElement>('.ag-chip[data-n="1"]')!.dispatchEvent(new PointerEvent('pointerenter'))
    await nextTick()
    expect(document.querySelector('.ag-card .ag-card-none')!.textContent).toBe(i18n.global.t('mk.peekNone'))
  })

  it('the agent button is named in the panel\'s language', async () => {
    await make()
    i18n.global.locale.value = 'zh-TW'
    await nextTick()
    expect(btn().getAttribute('aria-label')).not.toBe('Agent')
    expect(btn().getAttribute('aria-label')).toBe(i18n.global.t('ag.aria'))
    i18n.global.locale.value = 'en'
  })

  it('the icon counts the judgements that go with the next handoff', async () => {
    const { agent } = await make()
    agent.judge('menu')
    await nextTick()
    expect(btn().querySelector('.ag-n')!.textContent).toBe('1')
  })

  it('hands the store the title bar\'s status, so the handoff says what the bar says', async () => {
    const { agent } = await make()
    expect(agent.runStatus?.kind).toBe('stopped')
  })
  it('beside a mark: the caret goes to the end of its line; a gone target shows its thumbnail and says so', async () => {
    const { agent } = await make()
    const marks = useMarks()
    marks.pick({ kind: 'dom', ref: 'nowhere', name: 'Gone' })
    marks.setNote(1, 'here')
    agent.text = agent.text + '\nmore words'
    await marks.goTo(1, 0)
    await nextTick()
    await flushPromises()
    expect(agent.beside).toBe(1)
    expect(document.activeElement).toBe(ta())
    expect(ta().selectionStart).toBe('@image1 here'.length)
    const lost = box()!.querySelector('[data-lost]')!
    expect(lost.textContent).toContain('Its place is no longer there')
    expect(lost.querySelector('img')!.getAttribute('src')).toBe('data:image/png;base64,THUMB')
    // Esc folds it; the next open is in the usual place again
    key(ta(), 'Escape')
    await nextTick()
    expect(agent.beside).toBeNull()
  })
  it('its usual place never covers a mark: it goes to a free corner of the canvas instead', async () => {
    const { agent } = await make()
    const marks = useMarks()
    // the icon at the top right of a 1200 x 800 window; the canvas below the title bar
    btn().getBoundingClientRect = () => new DOMRect(1100, 8, 28, 28)
    const region = document.createElement('div')
    region.dataset.region = 'canvas'
    region.getBoundingClientRect = () => new DOMRect(0, 40, 800, 700)
    document.body.appendChild(region)
    vi.stubGlobal('innerWidth', 1200)
    vi.stubGlobal('innerHeight', 800)
    // a marked node right under where the composer usually opens
    const off = addSurface('canvas', { hit: () => null, rect: () => ({ x: 900, y: 60, width: 120, height: 60 }) })
    try {
      marks.pick({ kind: 'node', ref: { kind: 'state', id: 'menu' }, name: 'menu' })
      await openIt()
      const st = box()!.style
      const r = { x: parseFloat(st.left), y: parseFloat(st.top), w: parseFloat(st.width) }
      const covers = r.x < 1020 && r.x + r.w > 900 && r.y < 120 && r.y + 240 > 60
      expect(covers).toBe(false)
      expect(r.x).toBeLessThan(800)
    } finally {
      off()
      vi.unstubAllGlobals()
      void agent
    }
  })

  it('when every place touches a mark, it takes the one covering least, never the zoom controls or the breadcrumb', async () => {
    await make()
    const marks = useMarks()
    btn().getBoundingClientRect = () => new DOMRect(1100, 8, 28, 28)
    const region = document.createElement('div')
    region.dataset.region = 'canvas'
    region.innerHTML = '<nav class="bc"></nav><div class="cc"></div>'
    region.getBoundingClientRect = () => new DOMRect(0, 40, 800, 700)
    ;(region.querySelector('.bc') as HTMLElement).getBoundingClientRect = () => new DOMRect(8, 48, 200, 24)
    ;(region.querySelector('.cc') as HTMLElement).getBoundingClientRect = () => new DOMRect(600, 48, 192, 28)
    document.body.appendChild(region)
    vi.stubGlobal('innerWidth', 1200)
    vi.stubGlobal('innerHeight', 800)
    // big marks under the usual place and every corner; the bottom left one is the smallest overlap
    const rects = [
      { x: 860, y: 40, width: 340, height: 300 },
      { x: 400, y: 420, width: 400, height: 320 },
      { x: 300, y: 600, width: 60, height: 60 },
      { x: 0, y: 60, width: 800, height: 280 },
    ]
    const offs = rects.map((r, i) => addSurface('canvas', { hit: () => null, rect: (t) => (t.kind === 'node' && t.name === `n${i}` ? r : null) }))
    try {
      rects.forEach((_, i) => marks.pick({ kind: 'node', ref: { kind: 'state', id: `n${i}` }, name: `n${i}` }))
      await openIt()
      const st = box()!.style
      expect([parseFloat(st.left), parseFloat(st.top)]).toEqual([8, 800 - 240 - 6 - 6 < 40 + 700 - 240 - 8 ? 800 - 240 - 6 : 40 + 700 - 240 - 8])
    } finally {
      offs.forEach((f) => f())
      vi.unstubAllGlobals()
    }
  })

  it('beside a mark it takes the nearest side that covers no other mark', async () => {
    const { agent } = await make()
    const marks = useMarks()
    vi.stubGlobal('innerWidth', 1200)
    vi.stubGlobal('innerHeight', 800)
    const a = { x: 400, y: 300, width: 100, height: 40 }
    const b = { x: 510, y: 200, width: 400, height: 300 }
    const offs = [
      addSurface('canvas', { hit: () => null, rect: (t) => (t.kind === 'node' && t.name === 'a' ? a : null) }),
      addSurface('canvas', { hit: () => null, rect: (t) => (t.kind === 'node' && t.name === 'b' ? b : null) }),
    ]
    try {
      marks.pick({ kind: 'node', ref: { kind: 'state', id: 'a' }, name: 'a' })
      marks.pick({ kind: 'node', ref: { kind: 'state', id: 'b' }, name: 'b' })
      agent.beside = 1
      await openIt()
      const st = box()!.style
      const left = parseFloat(st.left)
      // not to its right (over b): to its left
      expect(left + parseFloat(st.width)).toBeLessThanOrEqual(a.x)
    } finally {
      offs.forEach((f) => f())
      vi.unstubAllGlobals()
    }
  })

  it('beside a mark it follows the mark as it moves', async () => {
    const { agent } = await make()
    const marks = useMarks()
    vi.stubGlobal('innerWidth', 1200)
    vi.stubGlobal('innerHeight', 800)
    let at = { x: 100, y: 100, width: 80, height: 40 }
    const off = addSurface('canvas', { hit: () => null, rect: () => at })
    try {
      marks.pick({ kind: 'node', ref: { kind: 'state', id: 'menu' }, name: 'menu' })
      await marks.goTo(1, 0)
      await nextTick()
      await flushPromises()
      expect(parseFloat(box()!.style.left)).toBe(196)
      at = { x: 300, y: 200, width: 80, height: 40 }
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
      await nextTick()
      expect(parseFloat(box()!.style.left)).toBe(396)
      expect(parseFloat(box()!.style.top)).toBe(200)
    } finally {
      off()
      vi.unstubAllGlobals()
      void agent
    }
  })
  /** the textarea edited as the browser would: its value and caret, then an input event */
  async function typeInto(value: string, caret: number) {
    ta().value = value
    ta().setSelectionRange(caret, caret)
    ta().dispatchEvent(new InputEvent('input', { bubbles: true }))
    await nextTick()
  }

  it('Backspace at the end of @image12 takes the whole token and mark 12, nothing else', async () => {
    const { agent } = await make()
    const marks = useMarks()
    for (let i = 1; i <= 12; i++) marks.pick({ kind: 'dom', ref: `log:${i}`, name: `row ${i}` })
    marks.setNote(12, 'last')
    await openIt()
    const v = ta().value
    const end = v.indexOf('@image12') + '@image12'.length
    await typeInto(v.slice(0, end - 1) + v.slice(end), end - 1)
    expect(marks.marks).toHaveLength(11)
    expect(ta().value).toBe(agent.text)
    expect(ta().value.endsWith('\nlast')).toBe(true)
    expect(ta().selectionStart).toBe(ta().value.length - 'last'.length)
  })

  it('Ctrl+Z and Ctrl+Y go through the composer\'s own history, marks included', async () => {
    const { agent } = await make()
    const marks = useMarks()
    await openIt()
    await typeInto('hi', 2)
    marks.pick({ kind: 'dom', ref: 'timeline', name: 'Timeline' })
    await nextTick()
    const z = new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true })
    ta().dispatchEvent(z)
    await nextTick()
    expect(z.defaultPrevented).toBe(true)
    expect(ta().value).toBe('hi')
    expect(marks.marks).toEqual([])
    key(ta(), 'y', { ctrlKey: true })
    await nextTick()
    expect(ta().value).toBe('hi\n@image1 ')
    expect(marks.marks).toHaveLength(1)
    void agent
  })

  it('the caret never stops inside a token', async () => {
    await make()
    const marks = useMarks()
    marks.pick({ kind: 'dom', ref: 'timeline', name: 'Timeline' })
    await openIt()
    ta().setSelectionRange(2, 2)
    document.dispatchEvent(new Event('selectionchange'))
    await nextTick()
    expect(ta().selectionStart).toBe(0)
    ta().setSelectionRange(6, 6)
    document.dispatchEvent(new Event('selectionchange'))
    await nextTick()
    expect(ta().selectionStart).toBe('@image1'.length)
  })

  it('tokens are drawn as chips; over one, its mark lights and its picture, name and keys show', async () => {
    await make()
    const marks = useMarks()
    marks.pick({ kind: 'dom', ref: 'timeline', name: 'Timeline' })
    await flushPromises()
    await openIt()
    const chip = box()!.querySelector<HTMLElement>('.ag-chip[data-n="1"]')!
    expect(chip.textContent).toBe('@image1')
    chip.dispatchEvent(new PointerEvent('pointerenter'))
    await nextTick()
    expect(marks.hovered).toBe(1)
    const card = document.querySelector('.ag-card')!
    expect(card.textContent).toContain('Timeline')
    expect(card.textContent).toContain('Drag to move · Backspace deletes')
    expect(card.querySelector('img')!.getAttribute('src')).toBe('data:image/png;base64,THUMB')
    chip.dispatchEvent(new PointerEvent('pointerleave'))
    await nextTick()
    expect(marks.hovered).toBeNull()
  })

  it('預覽 shows what the agent gets: the whole page (整頁), then each mark\'s picture under its token, a note, then the text', async () => {
    await make()
    const { panelShot } = await import('../composables/markShot')
    vi.mocked(panelShot).mockResolvedValueOnce('PAGE')
    const marks = useMarks()
    marks.pick({ kind: 'box', rect: { x: 40, y: 50, width: 30, height: 20 } })
    await flushPromises()
    await openIt()
    box()!.querySelector<HTMLButtonElement>('[data-a="preview"]')!.click()
    await shotsIn()
    const figs = [...box()!.querySelectorAll<HTMLElement>('.ag-pv .pv-imgs figure')]
    expect(figs.map((f) => f.querySelector('figcaption')!.textContent)).toEqual(['Whole page', '@image1'])
    expect(figs.map((f) => f.querySelector('img')!.getAttribute('src'))).toEqual(['data:image/png;base64,PAGE', 'data:image/png;base64,CROP40'])
    // the note says the pictures are the author's; the agent reads the ones it wants
    expect(box()!.querySelector('.ag-pv .pv-note')!.textContent).toBe(i18n.global.t('mk.shotNote'))
    // the token in the text links to its picture
    const a = box()!.querySelector<HTMLAnchorElement>('.ag-pv pre a.pv-tok')!
    expect(a.textContent).toBe('@image1')
    expect(box()!.querySelector(a.getAttribute('href')!)).toBe(figs[1])
    // the text is still exactly what the agent receives
    expect(box()!.querySelector('.ag-pv pre')!.textContent).toBe(useAgent().preview)
  })

  it('a mark taken out of the prompt leaves 預覽 and the handoff at once; Ctrl+Z brings it back to both', async () => {
    await make()
    const { panelShot } = await import('../composables/markShot')
    vi.mocked(panelShot).mockResolvedValue('PAGE')
    onTestFinished(() => void vi.mocked(panelShot).mockImplementation(async () => null))
    const marks = useMarks()
    const agent = useAgent()
    marks.pick({ kind: 'box', rect: { x: 40, y: 50, width: 30, height: 20 } })
    await flushPromises()
    await openIt()
    box()!.querySelector<HTMLButtonElement>('[data-a="preview"]')!.click()
    await shotsIn()
    const caps = () => [...box()!.querySelectorAll('.ag-pv .pv-imgs figcaption')].map((f) => f.textContent)
    expect(caps()).toEqual(['Whole page', '@image1'])
    // the chip is deleted: the prompt is empty, and no picture of the mark is left in 預覽
    ta().value = ''
    ta().dispatchEvent(new Event('input'))
    await nextTick()
    expect(agent.text).toBe('')
    expect(marks.marks).toEqual([])
    expect(caps()).toEqual(['Whole page'])
    await flushPromises()
    expect(caps()).toEqual(['Whole page'])
    // Ctrl+Z: the chip and its mark come back, and so does its picture
    key(ta(), 'z', { ctrlKey: true })
    await flushPromises()
    expect(agent.text).toContain('@image1')
    expect(marks.marks.map((m) => m.n)).toEqual([1])
    expect(caps()).toEqual(['Whole page', '@image1'])
    // the chip deleted again and words written instead: the handoff carries no mark
    ta().value = 'make it faster'
    ta().dispatchEvent(new Event('input'))
    await nextTick()
    await agent.send()
    const body = vi.mocked(api.handoff).mock.calls[0][0]
    expect(body.context?.marks).toEqual([])
    expect(body.prompt).not.toMatch(/@image|\[\[mark/)
  })

  it('an edit never captures inside the keystroke: typing draws nothing; a deleted chip leaves the pictures in the same paint and is drawn again only after it', async () => {
    await make()
    const shot = await import('../composables/markShot')
    vi.mocked(shot.panelShot).mockResolvedValue('PAGE')
    onTestFinished(() => void vi.mocked(shot.panelShot).mockImplementation(async () => null))
    const marks = useMarks()
    marks.pick({ kind: 'box', rect: { x: 40, y: 50, width: 30, height: 20 } })
    marks.pick({ kind: 'box', rect: { x: 90, y: 50, width: 30, height: 20 } })
    await flushPromises()
    await openIt()
    box()!.querySelector<HTMLButtonElement>('[data-a="preview"]')!.click()
    await shotsIn()
    await new Promise((r) => setTimeout(r, 5))
    await flushPromises()
    vi.mocked(shot.panelShot).mockClear()
    vi.mocked(shot.cropOf).mockClear()
    vi.mocked(shot.thumbOf).mockClear()
    // words typed: nothing is drawn
    const t0 = useAgent().text
    ta().value = `${t0}more`
    ta().setSelectionRange(ta().value.length, ta().value.length)
    ta().dispatchEvent(new Event('input'))
    await flushPromises()
    await new Promise((r) => setTimeout(r, 5))
    expect(vi.mocked(shot.panelShot)).not.toHaveBeenCalled()
    // the caret right after @image1, its token deleted: the store has one mark before any render
    const t1 = useAgent().text
    const at = t1.indexOf('@image1')
    ta().value = t1.slice(0, at) + t1.slice(at + '@image1'.length)
    ta().setSelectionRange(at, at)
    ta().dispatchEvent(new Event('input'))
    expect(marks.marks.map((m) => m.target)).toEqual([{ kind: 'box', rect: { x: 90, y: 50, width: 30, height: 20 } }])
    await nextTick()
    // its picture went in the same paint; the other's crop was reused, under its new token; nothing
    // was drawn or cut inside the edit
    const figs = [...box()!.querySelectorAll<HTMLElement>('.ag-pv .pv-imgs figure')]
    expect(figs.map((f) => f.querySelector('figcaption')!.textContent)).toEqual(['Whole page', '@image1'])
    expect(figs[1].querySelector('img')!.getAttribute('src')).toBe('data:image/png;base64,CROP90')
    expect(vi.mocked(shot.panelShot)).not.toHaveBeenCalled()
    expect(vi.mocked(shot.cropOf)).not.toHaveBeenCalled()
    expect(vi.mocked(shot.thumbOf)).not.toHaveBeenCalled()
    // Ctrl+Z puts it back with its own picture at once
    key(ta(), 'z', { ctrlKey: true })
    await nextTick()
    expect(box()!.querySelectorAll('.ag-pv .pv-imgs figure')).toHaveLength(3)
    expect(box()!.querySelectorAll('.ag-pv .pv-imgs img')).toHaveLength(3)
  })

  it('預覽 without a page picture drawn falls back to each mark\'s own thumbnail', async () => {
    await make()
    const marks = useMarks()
    marks.pick({ kind: 'dom', ref: 'timeline', name: 'Timeline' })
    await flushPromises()
    await openIt()
    box()!.querySelector<HTMLButtonElement>('[data-a="preview"]')!.click()
    await shotsIn()
    const figs = [...box()!.querySelectorAll<HTMLElement>('.ag-pv .pv-imgs figure')]
    expect(figs.map((f) => f.querySelector('figcaption')!.textContent)).toEqual(['@image1'])
    expect(figs[0].querySelector('img')!.getAttribute('src')).toBe('data:image/png;base64,THUMB')
  })
})

const toggleBtn = () => box()!.querySelector<HTMLButtonElement>('[data-a="mark"]')!
function stubBox(el: Element, x: number, y: number, w: number, h: number) {
  ;(el as HTMLElement).getBoundingClientRect = () => ({ x, y, width: w, height: h, left: x, top: y, right: x + w, bottom: y + h, toJSON: () => ({}) }) as DOMRect
}
function drag(el: Element, from: [number, number], to: [number, number]) {
  el.dispatchEvent(new PointerEvent('pointerdown', { clientX: from[0], clientY: from[1], button: 0, bubbles: true, cancelable: true }))
  window.dispatchEvent(new PointerEvent('pointermove', { clientX: (from[0] + to[0]) / 2, clientY: (from[1] + to[1]) / 2, bubbles: true }))
  window.dispatchEvent(new PointerEvent('pointermove', { clientX: to[0], clientY: to[1], bubbles: true }))
  window.dispatchEvent(new PointerEvent('pointerup', { clientX: to[0], clientY: to[1], bubbles: true }))
}

describe('AgentComposer, marking v2', () => {
  beforeEach(() => sessionStorage.clear())

  it('標記 is off at first; a press turns it on (標記中, pressed) with the composer still open, a second press ends it', async () => {
    i18n.global.locale.value = 'zh-TW'
    await make()
    const marks = useMarks()
    await openIt()
    expect(toggleBtn().textContent!.trim()).toBe('標記')
    expect(toggleBtn().getAttribute('aria-pressed')).toBe('false')
    toggleBtn().click()
    await nextTick()
    expect(marks.picking).toBe(true)
    expect(box()).not.toBeNull()
    expect(toggleBtn().textContent!.trim()).toBe('標記中')
    expect(toggleBtn().getAttribute('aria-pressed')).toBe('true')
    expect(toggleBtn().classList.contains('on')).toBe(true)
    toggleBtn().click()
    await nextTick()
    expect(marks.picking).toBe(false)
    expect(box()).not.toBeNull()
  })

  it('its tip says how, that Alt+click works without it, and counts the marks; on, that Esc ends it', async () => {
    i18n.global.locale.value = 'zh-TW'
    await make()
    const marks = useMarks()
    await openIt()
    expect(toggleBtn().getAttribute('aria-description')).toContain('Alt')
    marks.pick({ kind: 'dom', ref: 'timeline', name: 'Timeline' })
    marks.pick({ kind: 'dom', ref: 'log:1', name: 'row' })
    await nextTick()
    expect(toggleBtn().getAttribute('aria-description')).toContain('已標 2 個')
    toggleBtn().click()
    await nextTick()
    expect(toggleBtn().getAttribute('aria-description')).toContain('Esc')
  })

  it('Esc ends marking first and the composer stays; the next Esc closes it', async () => {
    const { agent } = await make()
    const marks = useMarks()
    await openIt()
    toggleBtn().click()
    await nextTick()
    key(ta(), 'Escape')
    await nextTick()
    expect(marks.picking).toBe(false)
    expect(agent.open).toBe(true)
    key(ta(), 'Escape')
    await nextTick()
    expect(agent.open).toBe(false)
  })

  it('closing the composer ends marking, and it opens again with marking off', async () => {
    const { agent } = await make()
    const marks = useMarks()
    await openIt()
    toggleBtn().click()
    await nextTick()
    box()!.querySelector<HTMLButtonElement>('.ag-x')!.click()
    await nextTick()
    expect(agent.open).toBe(false)
    expect(marks.picking).toBe(false)
    await openIt()
    expect(toggleBtn().getAttribute('aria-pressed')).toBe('false')
  })

  it('a mark puts the caret right after its new chip, focus in the prompt; typing goes there', async () => {
    const { agent } = await make()
    const marks = useMarks()
    agent.text = 'look'
    await openIt()
    marks.pick({ kind: 'dom', ref: 'timeline', name: 'Timeline' })
    await nextTick()
    await flushPromises()
    expect(ta().value).toBe('look\n@image1 ')
    expect(document.activeElement).toBe(ta())
    expect(ta().selectionStart).toBe('look\n@image1 '.length)
  })

  it('while a box is drawn the composer fades out and lets the pointer through; it comes back after', async () => {
    await make()
    const marks = useMarks()
    await openIt()
    marks.drawing = true
    await nextTick()
    expect(box()!.classList.contains('ghost')).toBe(true)
    marks.drawing = false
    await nextTick()
    expect(box()!.classList.contains('ghost')).toBe(false)
  })

  it('its title bar drags it, the prompt does not; it stays there across a close, a reopen and new marks, and a double-click gives it back', async () => {
    await make()
    const marks = useMarks()
    await openIt()
    const before = { left: box()!.style.left, top: box()!.style.top }
    const h = box()!.querySelector('.ag-h')!
    stubBox(box()!, parseFloat(before.left), parseFloat(before.top), 360, 240)
    drag(h, [500, 60], [700, 300])
    await nextTick()
    const at = { left: box()!.style.left, top: box()!.style.top }
    expect(parseFloat(at.left)).toBeCloseTo(parseFloat(before.left) + 200, 0)
    expect(parseFloat(at.top)).toBeCloseTo(parseFloat(before.top) + 240, 0)
    expect(sessionStorage.getItem('plm.composerAt')).not.toBeNull()
    // the prompt is not a handle
    drag(ta(), [600, 400], [300, 500])
    await nextTick()
    expect(box()!.style.left).toBe(at.left)
    // closed and opened again: where the author put it
    box()!.querySelector<HTMLButtonElement>('.ag-x')!.click()
    await nextTick()
    await openIt()
    expect([box()!.style.left, box()!.style.top]).toEqual([at.left, at.top])
    // a new mark never moves it
    marks.pick({ kind: 'box', rect: { x: parseFloat(at.left) + 10, y: parseFloat(at.top) + 10, width: 20, height: 20 } })
    await nextTick()
    await flushPromises()
    expect([box()!.style.left, box()!.style.top]).toEqual([at.left, at.top])
    // a double-click on the title bar: back to its own place
    box()!.querySelector('.ag-h')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }))
    await nextTick()
    expect(sessionStorage.getItem('plm.composerAt')).toBeNull()
    expect(box()!.style.left).not.toBe(at.left)
  })

  it('a dragged composer is kept on screen when the window shrinks, and goes back to its spot when there is room', async () => {
    sessionStorage.setItem('plm.composerAt', JSON.stringify([900, 500]))
    await make()
    const w0 = window.innerWidth
    const h0 = window.innerHeight
    onTestFinished(() => void Object.assign(window, { innerWidth: w0, innerHeight: h0 }))
    Object.assign(window, { innerWidth: 1600, innerHeight: 1000 })
    await openIt()
    stubBox(box()!, 900, 500, 360, 240)
    Object.defineProperty(box()!, 'offsetWidth', { value: 360, configurable: true })
    Object.defineProperty(box()!, 'offsetHeight', { value: 240, configurable: true })
    window.dispatchEvent(new Event('resize'))
    await nextTick()
    expect(box()!.style.left).toBe('900px')
    Object.assign(window, { innerWidth: 700, innerHeight: 600 })
    window.dispatchEvent(new Event('resize'))
    await nextTick()
    expect(parseFloat(box()!.style.left) + 360).toBeLessThanOrEqual(700 - 8)
    expect(parseFloat(box()!.style.top) + 240).toBeLessThanOrEqual(600 - 8)
    Object.assign(window, { innerWidth: 1600, innerHeight: 1000 })
    window.dispatchEvent(new Event('resize'))
    await nextTick()
    expect(box()!.style.left).toBe('900px')
  })

  it('a thing under a dragged composer is brought out from under it: the canvas pans, the composer stays', async () => {
    sessionStorage.setItem('plm.composerAt', JSON.stringify([300, 100]))
    await make()
    await openIt()
    stubBox(box()!, 300, 100, 360, 240)
    const marks = useMarks()
    const canvas = useCanvas()
    await marks.revealer!({ kind: 'area', level: 'states', box: [0, 0, 10, 10] }).catch(() => {})
    expect(canvas.pan).toBeNull()
    const off = addSurface('canvas', { hit: () => null, rect: (t) => (t.kind === 'node' ? { x: 320, y: 110, width: 40, height: 20 } : null) })
    await marks.revealer!({ kind: 'node', ref: { kind: 'state', id: 'menu' }, name: 'menu' })
    off()
    expect(canvas.pan).not.toBeNull()
    expect(box()!.style.left).toBe('300px')
  })

  it('a chip click goes to its mark; a mark that is gone says why in a toast and the composer stays', async () => {
    await make()
    const marks = useMarks()
    marks.pick({ kind: 'dom', ref: 'nowhere', name: 'Gone' })
    await flushPromises()
    await openIt()
    const go = vi.spyOn(marks, 'goTo').mockResolvedValue()
    const chip = box()!.querySelector<HTMLElement>('.ag-chip[data-n="1"]')!
    chip.dispatchEvent(new PointerEvent('pointerdown', { button: 0, clientX: 5, clientY: 5, bubbles: true, cancelable: true }))
    chip.dispatchEvent(new PointerEvent('pointerup', { button: 0, clientX: 5, clientY: 5, bubbles: true, cancelable: true }))
    await nextTick()
    expect(go).toHaveBeenCalledWith(1, undefined, true)
    // arrow keys pass over a chip without going anywhere
    go.mockClear()
    ta().focus()
    ta().setSelectionRange(0, 0)
    key(ta(), 'ArrowRight')
    key(ta(), 'ArrowRight')
    expect(go).not.toHaveBeenCalled()
  })

  it('預覽 opens at once with the text, a spinner for each picture not drawn yet, and the composer never leaves the page', async () => {
    await make()
    const { panelShot } = await import('../composables/markShot')
    let done: ((v: string | null) => void) | null = null
    vi.mocked(panelShot).mockImplementationOnce(() => new Promise((r) => (done = r)))
    const marks = useMarks()
    marks.pick({ kind: 'box', rect: { x: 40, y: 50, width: 30, height: 20 } })
    marks.kept[0].thumb = null
    await flushPromises()
    marks.kept = marks.kept.map((k) => ({ ...k, thumb: null }))
    await openIt()
    const el = box()
    box()!.querySelector<HTMLButtonElement>('[data-a="preview"]')!.click()
    await nextTick()
    expect(box()!.querySelector('.ag-pv pre')!.textContent).toBe(useAgent().preview)
    const waits = () => box()!.querySelectorAll('.ag-pv .pv-imgs .pv-wait').length
    expect(waits()).toBe(2)
    expect(box()).toBe(el)
    // the page is drawn once 預覽 has unfolded
    await vi.waitFor(() => expect(done).not.toBeNull(), { timeout: 3000, interval: 10 })
    done!('PAGE')
    await flushPromises()
    expect(waits()).toBe(0)
    expect([...box()!.querySelectorAll('.ag-pv .pv-imgs img')].map((i) => i.getAttribute('src'))).toEqual(['data:image/png;base64,PAGE', 'data:image/png;base64,CROP40'])
    expect(box()).toBe(el)
  })

  it('預覽 open: a new mark shows in the pictures at once (a spinner until drawn); its chip deleted, its picture goes', async () => {
    await make()
    const { panelShot } = await import('../composables/markShot')
    vi.mocked(panelShot).mockResolvedValue('PAGE')
    onTestFinished(() => void vi.mocked(panelShot).mockImplementation(async () => null))
    const marks = useMarks()
    await openIt()
    box()!.querySelector<HTMLButtonElement>('[data-a="preview"]')!.click()
    await shotsIn()
    const caps = () => [...box()!.querySelectorAll('.ag-pv .pv-imgs figcaption')].map((f) => f.textContent)
    expect(caps()).toEqual(['Whole page'])
    marks.pick({ kind: 'box', rect: { x: 70, y: 50, width: 30, height: 20 } })
    await nextTick()
    expect(caps()).toEqual(['Whole page', '@image1'])
    await vi.waitFor(() => expect(box()!.querySelector('#pv-mark-1 img')?.getAttribute('src')).toBe('data:image/png;base64,CROP70'), { timeout: 3000, interval: 10 })
    ta().value = ''
    ta().dispatchEvent(new Event('input'))
    await nextTick()
    expect(caps()).toEqual(['Whole page'])
  })

  it('a drawn thumbnail in 預覽 opens at its own size over everything (click, Enter or Space); a click or Esc closes it, focus back on it, the composer stays', async () => {
    i18n.global.locale.value = 'zh-TW'
    const { agent } = await make()
    const { panelShot } = await import('../composables/markShot')
    vi.mocked(panelShot).mockResolvedValue('PAGE')
    onTestFinished(() => void vi.mocked(panelShot).mockImplementation(async () => null))
    const marks = useMarks()
    marks.pick({ kind: 'box', rect: { x: 40, y: 50, width: 30, height: 20 } })
    await flushPromises()
    await openIt()
    box()!.querySelector<HTMLButtonElement>('[data-a="preview"]')!.click()
    await shotsIn()
    const fig = box()!.querySelector<HTMLElement>('.pv-imgs figure')!
    expect(fig.getAttribute('role')).toBe('button')
    expect(fig.tabIndex).toBe(0)
    expect(fig.getAttribute('aria-description')).toContain('點一下看原尺寸（Esc 關閉）')
    fig.click()
    await nextTick()
    const z = document.querySelector<HTMLElement>('.pv-zoom')!
    expect(z).not.toBeNull()
    expect(z.hasAttribute('data-mark-skip')).toBe(true)
    expect(z.querySelector('img')!.getAttribute('src')).toBe('data:image/png;base64,PAGE')
    expect(marks.marks).toHaveLength(1)
    // Esc closes the picture only
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await nextTick()
    expect(document.querySelector('.pv-zoom')).toBeNull()
    expect(agent.open).toBe(true)
    expect(document.activeElement).toBe(fig)
    // Enter on the focused thumbnail opens it; a click anywhere closes it
    key(fig, 'Enter')
    await nextTick()
    expect(document.querySelector('.pv-zoom')).not.toBeNull()
    document.querySelector<HTMLElement>('.pv-zoom')!.click()
    await nextTick()
    expect(document.querySelector('.pv-zoom')).toBeNull()
    key(fig, ' ')
    await nextTick()
    expect(document.querySelector('.pv-zoom')).not.toBeNull()
  })

  it('a spinner placeholder in 預覽 is not a button', async () => {
    await make()
    await openIt()
    // (right after the click: the pictures are taken once 預覽 has unfolded)
    box()!.querySelector<HTMLButtonElement>('[data-a="preview"]')!.click()
    await nextTick()
    const fig = box()!.querySelector<HTMLElement>('.pv-imgs figure')!
    expect(fig.querySelector('.pv-wait')).not.toBeNull()
    expect(fig.getAttribute('role')).toBeNull()
    fig.click()
    await nextTick()
    expect(document.querySelector('.pv-zoom')).toBeNull()
  })

  it('預覽 scrolls as one box: the pictures, the note and the text in one bordered scroller inside the unfolding part; the text has no scroll of its own', async () => {
    await make()
    const { panelShot } = await import('../composables/markShot')
    vi.mocked(panelShot).mockResolvedValueOnce('PAGE')
    useMarks().pick({ kind: 'box', rect: { x: 40, y: 50, width: 30, height: 20 } })
    await flushPromises()
    await openIt()
    box()!.querySelector<HTMLButtonElement>('[data-a="preview"]')!.click()
    await flushPromises()
    const scroller = box()!.querySelector<HTMLElement>('.ag-pv .pv-box')!
    expect(scroller).not.toBeNull()
    expect(scroller.querySelector('.pv-imgs')).not.toBeNull()
    expect(scroller.querySelector('.pv-note')).not.toBeNull()
    expect(scroller.querySelector('pre[data-preview]')).not.toBeNull()
    // inside the grid child that unfolds, not on it
    expect(scroller.parentElement!.parentElement!.classList.contains('ag-pv')).toBe(true)
    // the one rule that scrolls is the box's; the text's own scroll is gone
    const css = (await import('./AgentComposer.vue?raw')).default as string
    const rule = (sel: string) => new RegExp(`(^|\\n)${sel.replace(/[.[\]]/g, (c) => `\\${c}`)}\\s*\\{([^}]*)\\}`).exec(css)?.[2] ?? ''
    expect(rule('.ag-pv .pv-box')).toMatch(/overflow:\s*auto/)
    expect(rule('.ag-pv .pv-box')).toMatch(/max-height:\s*46vh/)
    expect(rule('.ag-pv .pv-box')).toMatch(/border:/)
    expect(rule('.ag-pv pre')).not.toMatch(/overflow(-[xy])?:\s*(auto|scroll)|max-height|border/)
  })

  it('a chip shows room inside it without moving a character: its box is the token\'s own, its word drawn smaller in the middle, its ring 1 px out', async () => {
    await make()
    const marks = useMarks()
    marks.pick({ kind: 'dom', ref: 'timeline', name: 'Timeline' })
    marks.pick({ kind: 'dom', ref: 'log:1', name: 'row' })
    await flushPromises()
    await openIt()
    const chips = [...box()!.querySelectorAll<HTMLElement>('.ag-chip')]
    // the mirror's text is still exactly the field's: the chip holds its token, nothing added
    expect(box()!.querySelector('.ag-mirror')!.textContent!.replace('​', '')).toBe(ta().value)
    expect(chips.map((c) => [c.textContent, c.dataset.label])).toEqual([
      ['@image1', '@image1'],
      ['@image2', '@image2'],
    ])
    const css = (await import('./AgentComposer.vue?raw')).default as string
    const rule = (sel: string) => new RegExp(`(^|\\n)${sel.replace(/[.:[\]()]/g, (c) => `\\${c}`)}\\s*\\{([^}]*)\\}`).exec(css)?.[2] ?? ''
    // nothing that changes where characters fall
    expect(rule('.ag-chip')).not.toMatch(/padding|margin|border(-width)?:|letter-spacing|font|word-spacing/)
    // the ring reaches 1 px past the token's box: a space (wider) is left between two chips
    const spreads = [...rule('.ag-chip').matchAll(/0 0 0 (\d+(?:\.\d+)?)px/g)].map((m) => Number(m[1]))
    expect(Math.max(...spreads)).toBeLessThanOrEqual(1)
    // the word is drawn from the label, smaller, in the middle of the token's box
    expect(rule('.ag-chip::after')).toMatch(/content:\s*attr\(data-label\)/)
    expect(rule('.ag-chip::after')).toMatch(/font-size/)
    // a token the field wraps over two lines shows its own text instead
    chips[1].getClientRects = () => [new DOMRect(0, 0, 10, 10), new DOMRect(0, 20, 10, 10)] as unknown as DOMRectList
    ta().dispatchEvent(new Event('scroll'))
    await nextTick()
    await nextTick()
    expect(chips[1].classList.contains('split')).toBe(true)
    expect(chips[0].classList.contains('split')).toBe(false)
  })
})

describe('AgentComposer, 預覽 makes room before it unfolds', () => {
  /** the box measures as it is placed (its top from its style), `h` tall folded; the preview part
   * is `need` tall unfolded; the motion time is `ms` */
  function room(h: number, need: number, ms = 40) {
    const root = document.documentElement
    root.style.setProperty('--motion', `${ms}ms`)
    onTestFinished(() => void root.style.removeProperty('--motion'))
    const b = box()!
    b.getBoundingClientRect = () => {
      const y = parseFloat(b.style.top) || 0
      const x = parseFloat(b.style.left) || 0
      return { x, y, left: x, top: y, width: 360, height: h, right: x + 360, bottom: y + h, toJSON: () => ({}) } as DOMRect
    }
    Object.defineProperty(b, 'offsetWidth', { value: 360, configurable: true })
    Object.defineProperty(b, 'offsetHeight', { get: () => h, configurable: true })
    const part = b.querySelector<HTMLElement>('.ag-pv')!
    Object.defineProperty(part, 'offsetHeight', { get: () => (part.classList.contains('on') ? need : 0), configurable: true })
    return part
  }
  const preview = () => box()!.querySelector<HTMLButtonElement>('[data-a="preview"]')!.click()
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
  function sized(w: number, h: number) {
    const w0 = window.innerWidth
    const h0 = window.innerHeight
    onTestFinished(() => void Object.assign(window, { innerWidth: w0, innerHeight: h0 }))
    Object.assign(window, { innerWidth: w, innerHeight: h })
  }

  it('with no room below, the box moves up first and the preview unfolds only once it is there', async () => {
    sized(1600, 800)
    sessionStorage.setItem('plm.composerAt', JSON.stringify([300, 500]))
    await make()
    await openIt()
    const part = room(200, 300)
    preview()
    await nextTick()
    await nextTick()
    // the text is there at once; the box has gone up (800 - 8 - 500), the preview is still folded
    expect(box()!.querySelector('.ag-pv pre')).not.toBeNull()
    expect(box()!.style.top).toBe('292px')
    expect(part.classList.contains('on')).toBe(false)
    await wait(60)
    await nextTick()
    expect(part.classList.contains('on')).toBe(true)
    // the author's spot is not the moved one
    expect(JSON.parse(sessionStorage.getItem('plm.composerAt')!)).toEqual([300, 500])
  })

  it('never higher than just under the title bar', async () => {
    sized(1600, 500)
    sessionStorage.setItem('plm.composerAt', JSON.stringify([300, 250]))
    await make()
    await openIt()
    room(200, 400)
    preview()
    await nextTick()
    await nextTick()
    expect(parseFloat(box()!.style.top)).toBeGreaterThanOrEqual(4)
    expect(parseFloat(box()!.style.top)).toBeLessThan(250)
  })

  it('with room below nothing moves, and the preview unfolds at once', async () => {
    sized(1600, 1000)
    sessionStorage.setItem('plm.composerAt', JSON.stringify([300, 100]))
    await make()
    await openIt()
    const part = room(200, 300)
    preview()
    await flushPromises()
    await nextTick()
    expect(box()!.style.top).toBe('100px')
    expect(part.classList.contains('on')).toBe(true)
  })

  it('nothing re-places the box while it unfolds', async () => {
    sized(1600, 800)
    sessionStorage.setItem('plm.composerAt', JSON.stringify([300, 500]))
    await make()
    await openIt()
    const part = room(200, 300, 300)
    preview()
    // the move up takes the motion time; the unfold starts after it
    await vi.waitFor(() => expect(part.classList.contains('on')).toBe(true), { timeout: 3000, interval: 5 })
    expect(box()!.style.top).toBe('292px')
    // mid-unfold: a resize, a new mark - the box stays where the move put it
    window.dispatchEvent(new Event('resize'))
    useMarks().pick({ kind: 'box', rect: { x: 40, y: 50, width: 30, height: 20 } })
    await nextTick()
    await nextTick()
    expect(box()!.style.top).toBe('292px')
  })

  it("closing 預覽 takes the box back to the author's spot", async () => {
    sized(1600, 800)
    sessionStorage.setItem('plm.composerAt', JSON.stringify([300, 500]))
    await make()
    await openIt()
    const part = room(200, 300)
    preview()
    await wait(60)
    await nextTick()
    expect(box()!.style.top).toBe('292px')
    preview()
    await nextTick()
    expect(part.classList.contains('on')).toBe(false)
    await wait(60)
    await nextTick()
    expect(box()!.style.top).toBe('500px')
  })

  it('a picture not drawn yet holds the room a picture takes: 64 px tall, border included', async () => {
    const { default: src } = await import('./AgentComposer.vue?raw')
    const rule = /\.pv-wait\s*\{([^}]*)\}/.exec(src)![1]
    expect(rule).toMatch(/height:\s*64px/)
    expect(rule).toMatch(/box-sizing:\s*border-box/)
  })
})

describe('AgentComposer, 預覽 takes its pictures after it has unfolded', () => {
  it('the capture starts only once the preview has unfolded and its motion time has passed, the spinners showing', async () => {
    const root = document.documentElement
    root.style.setProperty('--motion', '40ms')
    onTestFinished(() => void root.style.removeProperty('--motion'))
    await make()
    const { panelShot } = await import('../composables/markShot')
    const seen: { on: boolean; waits: number; t: number }[] = []
    let t0 = 0
    // (no answer queued by another test)
    vi.mocked(panelShot).mockReset()
    vi.mocked(panelShot).mockImplementation(async () => {
      const b = box()!
      seen.push({ on: b.querySelector('.ag-pv')!.classList.contains('on'), waits: b.querySelectorAll('.pv-wait').length, t: performance.now() - t0 })
      return null
    })
    onTestFinished(() => void vi.mocked(panelShot).mockImplementation(async () => null))
    useMarks().pick({ kind: 'box', rect: { x: 40, y: 50, width: 30, height: 20 } })
    await flushPromises()
    useMarks().kept = useMarks().kept.map((k) => ({ ...k, thumb: null }))
    await openIt()
    vi.mocked(panelShot).mockClear()
    seen.length = 0
    t0 = performance.now()
    box()!.querySelector<HTMLButtonElement>('[data-a="preview"]')!.click()
    await flushPromises()
    await nextTick()
    // unfolded, spinners in, no capture yet
    expect(box()!.querySelector('.ag-pv')!.classList.contains('on')).toBe(true)
    expect(box()!.querySelectorAll('.pv-wait').length).toBe(2)
    expect(panelShot).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(panelShot).toHaveBeenCalledTimes(1), { timeout: 3000, interval: 10 })
    expect(seen[0].on).toBe(true)
    expect(seen[0].waits).toBe(2)
    expect(seen[0].t).toBeGreaterThanOrEqual(40)
  })

  it('closing 預覽 before the capture starts drops it', async () => {
    const root = document.documentElement
    root.style.setProperty('--motion', '40ms')
    onTestFinished(() => void root.style.removeProperty('--motion'))
    await make()
    const { panelShot } = await import('../composables/markShot')
    await openIt()
    vi.mocked(panelShot).mockClear()
    const pv = () => box()!.querySelector<HTMLButtonElement>('[data-a="preview"]')!.click()
    pv()
    await flushPromises()
    pv()
    await new Promise((r) => setTimeout(r, 150))
    expect(panelShot).not.toHaveBeenCalled()
  })
})

describe('AgentComposer, 預覽 gives way so the box never scrolls', () => {
  /** a window `w` x `h`; the box `full` tall in all (scrollHeight), its preview part `part` tall */
  async function fit(h: number, full: number, part: number) {
    const w0 = window.innerWidth
    const h0 = window.innerHeight
    onTestFinished(() => void Object.assign(window, { innerWidth: w0, innerHeight: h0 }))
    Object.assign(window, { innerWidth: 1600, innerHeight: h })
    const b = box()!
    Object.defineProperty(b, 'scrollHeight', { get: () => full, configurable: true })
    Object.defineProperty(b.querySelector('.ag-pv')!, 'offsetHeight', { get: () => part, configurable: true })
    window.dispatchEvent(new Event('resize'))
    await nextTick()
    return b.querySelector<HTMLElement>('.pv-box')!
  }
  async function opened() {
    await make()
    await openIt()
    box()!.querySelector<HTMLButtonElement>('[data-a="preview"]')!.click()
    await flushPromises()
    await new Promise((r) => setTimeout(r, 60))
  }

  it("the preview's max-height is min(46vh, the window less the rest of the box), at least 80 px", async () => {
    await opened()
    // the rest of the box: 500 + 2 (its border) - 300 = 202; no title bar here (top 0 + 4)
    expect((await fit(800, 500, 300)).style.maxHeight).toBe(`${Math.round(Math.min(800 * 0.46, 800 - 8 - 4 - 202 - 6))}px`)
    expect((await fit(600, 500, 300)).style.maxHeight).toBe(`${Math.round(Math.min(600 * 0.46, 600 - 8 - 4 - 202 - 6))}px`)
    // little room: the window less the rest, not 46vh
    expect((await fit(600, 600, 100)).style.maxHeight).toBe(`${600 - 8 - 4 - 502 - 6}px`)
    // no room at all: 80 px
    expect((await fit(600, 800, 100)).style.maxHeight).toBe('80px')
  })

  it('the box does not scroll: the rest of it, the preview at its most and the gaps fit in the window (800 and 600 px)', async () => {
    await opened()
    for (const h of [800, 600]) {
      const full = 520
      const part = 330
      const pvb = await fit(h, full, part)
      const rest = full + 2 - part
      const top = 4
      expect(top + rest + parseFloat(pvb.style.maxHeight) + 6).toBeLessThanOrEqual(h - 8)
    }
  })
})

describe('AgentComposer, opened with 預覽 already on, it is placed whole', () => {
  /** a box 200 px tall without its preview, the preview 400 px of content; every box the page makes
   * (a reopen makes a new one) measures so */
  function model() {
    const P = HTMLElement.prototype
    const keep = (k: string) => Object.getOwnPropertyDescriptor(P, k) ?? Object.getOwnPropertyDescriptor(Element.prototype, k)
    const was = { sh: keep('scrollHeight'), oh: keep('offsetHeight'), ow: keep('offsetWidth'), r: P.getBoundingClientRect }
    onTestFinished(() => {
      for (const [k, d] of [['scrollHeight', was.sh], ['offsetHeight', was.oh], ['offsetWidth', was.ow]] as const) if (d) Object.defineProperty(P, k, d)
      P.getBoundingClientRect = was.r
    })
    const pvH = (ag: Element) => {
      const sc = ag.querySelector<HTMLElement>('.pv-box')
      const part = ag.querySelector('.ag-pv')
      if (!sc || !part?.classList.contains('on')) return 0
      return Math.min(400, parseFloat(sc.style.maxHeight) || window.innerHeight * 0.46) + 6
    }
    const full = (ag: Element) => 200 + pvH(ag)
    Object.defineProperty(P, 'scrollHeight', { configurable: true, get(this: HTMLElement) { return this.classList.contains('ag') ? full(this) : 0 } })
    Object.defineProperty(P, 'offsetWidth', { configurable: true, get(this: HTMLElement) { return this.classList.contains('ag') ? 360 : 0 } })
    Object.defineProperty(P, 'offsetHeight', {
      configurable: true,
      get(this: HTMLElement) {
        if (this.classList.contains('ag')) return Math.min(full(this) + 2, parseFloat(this.style.maxHeight) || Infinity)
        if (this.classList.contains('ag-pv')) return pvH(this.closest('.ag')!)
        return 0
      },
    })
    P.getBoundingClientRect = function (this: HTMLElement) {
      if (!this.classList.contains('ag')) return was.r.call(this)
      const x = parseFloat(this.style.left) || 0
      const y = parseFloat(this.style.top) || 0
      const h = this.offsetHeight
      return { x, y, left: x, top: y, width: 360, height: h, right: x + 360, bottom: y + h, toJSON: () => ({}) } as DOMRect
    }
  }
  const sized = (h: number) => {
    const h0 = window.innerHeight
    const w0 = window.innerWidth
    onTestFinished(() => void Object.assign(window, { innerWidth: w0, innerHeight: h0 }))
    Object.assign(window, { innerWidth: 1600, innerHeight: h })
  }
  /** the box's bottom is in the window and it does not scroll */
  function whole(h: number) {
    const b = box()!
    const top = parseFloat(b.style.top)
    const need = b.scrollHeight + 2
    expect(top + need).toBeLessThanOrEqual(h - 8)
    expect(need).toBeLessThanOrEqual(parseFloat(b.style.maxHeight))
    expect(b.querySelector<HTMLElement>('.pv-box')!.style.maxHeight).not.toBe('')
  }
  async function previewOn() {
    box()!.querySelector<HTMLButtonElement>('[data-a="preview"]')!.click()
    await vi.waitFor(() => expect(box()!.querySelector('.ag-pv')!.classList.contains('on')).toBe(true), { timeout: 3000, interval: 5 })
    await new Promise((r) => setTimeout(r, 80))
  }

  it('opened again near the window bottom with 預覽 on: its bottom in the window, its preview fitted, no scroll of its own', async () => {
    sized(800)
    model()
    sessionStorage.setItem('plm.composerAt', JSON.stringify([300, 560]))
    await make()
    await openIt()
    await previewOn()
    whole(800)
    useAgent().open = false
    await nextTick()
    await openIt()
    await nextTick()
    whole(800)
    // and once more, in a smaller window
    useAgent().open = false
    await nextTick()
    sized(600)
    await openIt()
    await nextTick()
    whole(600)
  })

  it('placed under its icon (no spot of its own), opened with 預覽 on: whole in the window', async () => {
    sized(700)
    model()
    await make()
    await openIt()
    await previewOn()
    useAgent().open = false
    await nextTick()
    btn().getBoundingClientRect = () => new DOMRect(1100, 400, 28, 28)
    await openIt()
    await nextTick()
    whole(700)
  })
})

describe('AgentComposer, the prompt field grows: the preview gives the room, the box stays', () => {
  it('at a 600 px window: a 160 px field changes nothing; at 240 px the preview goes 276 → 228, the top stays at 44, the bottom at 592, no scroll', async () => {
    // every ResizeObserver watching the prompt field, fired by hand
    const all: { cb: () => void; els: Element[] }[] = []
    class RO {
      o: { cb: () => void; els: Element[] }
      constructor(cb: () => void) {
        this.o = { cb, els: [] }
        all.push(this.o)
      }
      observe(el: Element) {
        this.o.els.push(el)
      }
      disconnect() {
        this.o.els = []
      }
      unobserve() {}
    }
    vi.stubGlobal('ResizeObserver', RO)
    onTestFinished(() => void vi.unstubAllGlobals())
    const h0 = window.innerHeight
    const w0 = window.innerWidth
    onTestFinished(() => void Object.assign(window, { innerWidth: w0, innerHeight: h0 }))
    Object.assign(window, { innerWidth: 1600, innerHeight: 600 })
    sessionStorage.setItem('plm.composerAt', JSON.stringify([300, 44]))
    await make()
    // the title bar ends at 40
    const bar = document.createElement('div')
    bar.dataset.region = 'titlebar'
    bar.getBoundingClientRect = () => new DOMRect(0, 0, 1600, 40)
    document.body.appendChild(bar)
    await openIt()
    let field = 160
    const b = box()!
    const sc = () => b.querySelector<HTMLElement>('.pv-box')!
    const part = () => b.querySelector<HTMLElement>('.ag-pv')!
    const pvH = () => (part().classList.contains('on') ? Math.min(400, parseFloat(sc().style.maxHeight) || 276) + 6 : 0)
    const full = () => 72 + field + pvH()
    Object.defineProperty(b, 'scrollHeight', { configurable: true, get: full })
    Object.defineProperty(b, 'offsetWidth', { configurable: true, value: 360 })
    Object.defineProperty(b, 'offsetHeight', { configurable: true, get: () => Math.min(full() + 2, parseFloat(b.style.maxHeight) || Infinity) })
    Object.defineProperty(part(), 'offsetHeight', { configurable: true, get: pvH })
    b.getBoundingClientRect = () => {
      const y = parseFloat(b.style.top) || 0
      const x = parseFloat(b.style.left) || 0
      return { x, y, left: x, top: y, width: 360, height: b.offsetHeight, right: x + 360, bottom: y + b.offsetHeight, toJSON: () => ({}) } as DOMRect
    }
    b.querySelector<HTMLButtonElement>('[data-a="preview"]')!.click()
    await vi.waitFor(() => expect(part().classList.contains('on')).toBe(true), { timeout: 3000, interval: 5 })
    await new Promise((r) => setTimeout(r, 80))
    await nextTick()
    const resized = async () => {
      for (const o of all) if (o.els.some((e) => e.tagName === 'TEXTAREA')) o.cb()
      await nextTick()
    }
    await resized()
    expect(sc().style.maxHeight).toBe('276px')
    expect(b.style.top).toBe('44px')
    field = 240
    await resized()
    expect(sc().style.maxHeight).toBe('228px')
    expect(b.style.top).toBe('44px')
    expect(parseFloat(b.style.top) + full() + 2).toBe(592)
    // the box does not scroll: all of it fits under its max-height
    expect(full() + 2).toBeLessThanOrEqual(parseFloat(b.style.maxHeight))
  })
})
