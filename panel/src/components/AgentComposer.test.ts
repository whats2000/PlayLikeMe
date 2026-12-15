import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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
async function openIt() {
  btn().click()
  await nextTick()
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

  it('closing the composer (any way) closes the note box too', async () => {
    const { agent } = await make()
    const marks = useMarks()
    await openIt()
    marks.markOnce({ kind: 'dom', ref: 'timeline', name: 'Timeline' })
    expect(marks.editing).toBe(1)
    box()!.querySelector<HTMLButtonElement>('.ag-x')!.click()
    await nextTick()
    expect(agent.open).toBe(false)
    expect(marks.editing).toBeNull()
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

  it('Tab cycles × → text → 預覽 → 📍 → send', async () => {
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
    expect(order).toEqual(['text', 'preview', 'pin', 'send', 'close', 'text'])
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
    useMarks().pick({ kind: 'dom', ref: 'timeline', name: 'Timeline' })
    const { thumbOf } = await import('../composables/markShot')
    vi.mocked(thumbOf).mockResolvedValueOnce(null)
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
  it('🤖 pressed while marking ends marking and brings the composer back, and says so', async () => {
    const { agent } = await make()
    const marks = useMarks()
    agent.text = 'stuck'
    await openIt()
    box()!.querySelector<HTMLButtonElement>('[data-a="pin"]')!.click()
    await nextTick()
    expect(box()).toBeNull()
    expect(btn().getAttribute('aria-label')).toBe(i18n.global.t('ag.endMarking'))
    btn().click()
    await nextTick()
    await flushPromises()
    expect(marks.picking).toBe(false)
    expect(box()).not.toBeNull()
    expect(agent.open).toBe(true)
  })
  it('📍 starts picking: the composer folds into it and grows back on 完成 with the new lines', async () => {
    const { agent } = await make()
    const marks = useMarks()
    agent.text = 'stuck'
    await openIt()
    box()!.querySelector<HTMLButtonElement>('[data-a="pin"]')!.click()
    await nextTick()
    expect(marks.picking).toBe(true)
    expect(box()).toBeNull()
    expect(agent.open).toBe(true)
    marks.pick({ kind: 'dom', ref: 'timeline', name: 'Timeline #2' })
    marks.stop()
    await nextTick()
    await flushPromises()
    expect(ta().value).toBe('stuck\n@image1 ')
    expect(document.activeElement).toBe(ta())
    expect(ta().selectionStart).toBe(ta().value.length)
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
    await flushPromises()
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

  it('預覽 without a page picture drawn falls back to each mark\'s own thumbnail', async () => {
    await make()
    const marks = useMarks()
    marks.pick({ kind: 'dom', ref: 'timeline', name: 'Timeline' })
    await flushPromises()
    await openIt()
    box()!.querySelector<HTMLButtonElement>('[data-a="preview"]')!.click()
    await flushPromises()
    const figs = [...box()!.querySelectorAll<HTMLElement>('.ag-pv .pv-imgs figure')]
    expect(figs.map((f) => f.querySelector('figcaption')!.textContent)).toEqual(['@image1'])
    expect(figs[0].querySelector('img')!.getAttribute('src')).toBe('data:image/png;base64,THUMB')
  })
})
