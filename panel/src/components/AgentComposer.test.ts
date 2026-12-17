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
import PromptField from './PromptField.vue'
import type { Editor } from '@tiptap/core'
import type { VueWrapper } from '@vue/test-utils'
import { plainAt, plainOf, posAt, toContent } from '../domain/promptDoc'

// floating-ui as it is, but a test can hold its answers back (a place still being worked out)
const fui = vi.hoisted(() => ({ hold: null as Promise<void> | null }))
vi.mock('@floating-ui/dom', async (importOriginal) => {
  const m = await importOriginal<typeof import('@floating-ui/dom')>()
  return {
    ...m,
    computePosition: vi.fn(async (...a: Parameters<typeof m.computePosition>) => {
      const held = fui.hold
      const r = m.computePosition(...a)
      if (held) await held
      return r
    }),
  }
})

vi.mock('../composables/markShot', async (orig) => ({
  ...(await orig<typeof import('../composables/markShot')>()),
  thumbOf: vi.fn(async () => 'data:image/png;base64,THUMB'),
  shotScale: vi.fn(() => 1),
}))

const mounted: { unmount(): void }[] = []
/** a place worked out (floating-ui answers in promises) and drawn */
async function placed() {
  await flushPromises()
  await nextTick()
  await flushPromises()
}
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
/** the prompt field (Tiptap's editable element) */
const ta = () => box()!.querySelector<HTMLElement>('[data-field]')!
/** the field's editor */
function ed(): Editor {
  const w = mounted.at(-1) as VueWrapper
  return (w.findComponent(PromptField).vm as unknown as { editor(): Editor }).editor()
}
/** what the field shows, as plain text (each chip its token, each break \n) */
const shownText = () => plainOf(ed().state.doc)
/** the caret in the field, as a text offset */
const caretOf = () => plainAt(ed().state.doc, ed().state.selection.head)
/** the field edited to hold `next` (tokens still chips), the caret at `caret`: as an edit by hand */
function fieldTo(next: string, caret = next.length) {
  const e = ed()
  const doc = e.schema.nodeFromJSON(toContent(next))
  e.chain().setContent(toContent(next), { emitUpdate: true }).setTextSelection(posAt(doc, caret)).run()
}
/** the caret put at a text offset (no edit) */
function caretTo(off: number) {
  const e = ed()
  e.commands.setTextSelection(posAt(e.state.doc, off))
}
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
    expect(shownText()).toBe('half a thought')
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

  it('a click on a toast (PrimeVue Toast: .p-toast > .p-toast-message) or the zoom is not outside: an empty composer stays open', async () => {
    const { agent } = await make()
    await openIt()
    agent.text = ''
    const stack = document.createElement('div')
    stack.className = 'p-toast'
    const msg = document.createElement('div')
    msg.className = 'p-toast-message'
    const b = document.createElement('button')
    msg.appendChild(b)
    stack.appendChild(msg)
    document.body.appendChild(stack)
    b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    await nextTick()
    expect(agent.open).toBe(true)
    stack.remove()
  })

  it('the field is one editable box (no overlay): its chips are real inline elements in it, one per token', async () => {
    await make()
    const marks = useMarks()
    marks.pick({ kind: 'box', rect: { x: 40, y: 50, width: 30, height: 20 } })
    await openIt()
    expect(box()!.querySelector('.ag-mirror, textarea')).toBeNull()
    const f = ta()
    expect(f.getAttribute('contenteditable')).toBe('true')
    expect(f.getAttribute('role')).toBe('textbox')
    expect(f.getAttribute('aria-multiline')).toBe('true')
    expect(f.getAttribute('spellcheck')).toBe('false')
    const chip = f.querySelector<HTMLElement>('.ag-chip[data-n="1"]')!
    expect(chip.textContent).toBe('@image1')
    expect(chip.getAttribute('contenteditable')).toBe('false')
    expect(chip.getAttribute('draggable')).toBe('true')
    expect(shownText()).toBe(useAgent().text)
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

  // (the Tab loop itself needs a real Tab: e2e/agent.spec.ts 'Tab goes round the composer')
  it('Tab stays in the box by PrimeVue\'s FocusTrap: its two hidden ends round one stable child, so a part that comes (the peek card) never pulls the focus off the page', async () => {
    const { agent } = await make()
    agent.text = 'x'
    await openIt()
    const b = box()!
    const kids = [...b.children]
    expect(b.hasAttribute('data-pd-focustrap')).toBe(true)
    expect(kids).toHaveLength(3)
    expect(kids[0].getAttribute('data-pc-section')).toBe('firstfocusableelement')
    expect(kids[2].getAttribute('data-pc-section')).toBe('lastfocusableelement')
    expect(kids[1].classList.contains('ag-in')).toBe(true)
    // the composer's own Tab handler is gone: a Tab is the browser's
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    ta().dispatchEvent(tab)
    expect(tab.defaultPrevented).toBe(false)
    // the focus on the page; a mark's card appears in the box: the focus stays on the page
    const out = document.createElement('button')
    document.body.append(out)
    out.focus()
    useMarks().pick({ kind: 'box', rect: { x: 40, y: 50, width: 30, height: 20 } })
    await flushPromises()
    out.focus()
    const chip = box()!.querySelector<HTMLElement>('.ag-chip')!
    chip.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    await flushPromises()
    expect(document.querySelector('.ag-card')).not.toBeNull()
    expect(document.activeElement).toBe(out)
    out.remove()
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
    box()!.querySelector<HTMLElement>('.ag-chip[data-n="1"]')!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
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
    expect(caretOf()).toBe('@image1 here'.length)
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

  it('a window resize the canvas refits after: it is placed once, when the refit is done, never at the resize', async () => {
    await make()
    const marks = useMarks()
    const canvas = useCanvas()
    btn().getBoundingClientRect = () => new DOMRect(1100, 8, 28, 28)
    const region = document.createElement('div')
    region.dataset.region = 'canvas'
    region.getBoundingClientRect = () => new DOMRect(0, 40, 800, 700)
    document.body.appendChild(region)
    vi.stubGlobal('innerWidth', 1200)
    vi.stubGlobal('innerHeight', 800)
    // the mark clear of the usual place: it opens under the icon
    let at = { x: 100, y: 400, width: 120, height: 60 }
    const off = addSurface('canvas', { hit: () => null, rect: () => at })
    const frames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))))
    try {
      marks.pick({ kind: 'node', ref: { kind: 'state', id: 'menu' }, name: 'menu' })
      await openIt()
      await placed()
      const where = () => [parseFloat(box()!.style.left), parseFloat(box()!.style.top)]
      const usual = where()
      // the window resizes; the canvas says a refit is due, the mark has not moved yet
      canvas.refitStart()
      window.dispatchEvent(new Event('resize'))
      await frames()
      await placed()
      expect(where()).toEqual(usual)
      // the refit moves the mark under the usual place: still nothing until the refit is done
      at = { x: 900, y: 60, width: 120, height: 60 }
      await frames()
      await placed()
      expect(where()).toEqual(usual)
      canvas.refitEnd()
      await placed()
      const after = where()
      expect(after).not.toEqual(usual)
      expect(after[0]).toBeLessThan(800)
    } finally {
      off()
      vi.unstubAllGlobals()
    }
  })

  it('a window resize that leaves part of it outside the window: kept inside at once, then still until the refit, then one move', async () => {
    await make()
    const marks = useMarks()
    const canvas = useCanvas()
    btn().getBoundingClientRect = () => new DOMRect(1100, 8, 28, 28)
    const region = document.createElement('div')
    region.dataset.region = 'canvas'
    region.getBoundingClientRect = () => new DOMRect(0, 40, 800, 700)
    document.body.appendChild(region)
    vi.stubGlobal('innerWidth', 1200)
    vi.stubGlobal('innerHeight', 800)
    let at = { x: 100, y: 400, width: 120, height: 60 }
    const off = addSurface('canvas', { hit: () => null, rect: () => at })
    const frames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))))
    try {
      marks.pick({ kind: 'node', ref: { kind: 'state', id: 'menu' }, name: 'menu' })
      await openIt()
      await placed()
      const where = () => [parseFloat(box()!.style.left), parseFloat(box()!.style.top)]
      const usual = where()
      expect(usual[0] + 360).toBeGreaterThan(900)
      // narrowed to 900: its right side would be outside, so it is kept inside at once, at its height
      vi.stubGlobal('innerWidth', 900)
      canvas.refitStart()
      window.dispatchEvent(new Event('resize'))
      await nextTick()
      const kept = where()
      expect(kept[0] + 360).toBeLessThanOrEqual(900 - 8)
      expect(kept[1]).toBe(usual[1])
      // still through the refit's wait, though the mark moves under it
      at = { x: 500, y: 60, width: 120, height: 60 }
      await frames()
      await placed()
      expect(where()).toEqual(kept)
      // the refit done: one move
      canvas.refitEnd()
      await placed()
      expect(where()).not.toEqual(kept)
    } finally {
      off()
      vi.unstubAllGlobals()
    }
  })

  it('a window resize with no refit due places it after the canvas has had the resize', async () => {
    await make()
    const marks = useMarks()
    btn().getBoundingClientRect = () => new DOMRect(1100, 8, 28, 28)
    const region = document.createElement('div')
    region.dataset.region = 'canvas'
    region.getBoundingClientRect = () => new DOMRect(0, 40, 800, 700)
    document.body.appendChild(region)
    vi.stubGlobal('innerWidth', 1200)
    vi.stubGlobal('innerHeight', 800)
    let at = { x: 100, y: 400, width: 120, height: 60 }
    const off = addSurface('canvas', { hit: () => null, rect: () => at })
    try {
      marks.pick({ kind: 'node', ref: { kind: 'state', id: 'menu' }, name: 'menu' })
      await openIt()
      await placed()
      const usual = [parseFloat(box()!.style.left), parseFloat(box()!.style.top)]
      at = { x: 900, y: 60, width: 120, height: 60 }
      window.dispatchEvent(new Event('resize'))
      await vi.waitFor(() => expect([parseFloat(box()!.style.left), parseFloat(box()!.style.top)]).not.toEqual(usual), { timeout: 1000, interval: 10 })
    } finally {
      off()
      vi.unstubAllGlobals()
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
  /** the field edited by hand to hold `value`, the caret at `caret` */
  async function typeInto(value: string, caret: number) {
    fieldTo(value, caret)
    await nextTick()
  }

  it('Backspace at the end of @image12 takes the whole token and mark 12, nothing else', async () => {
    const { agent } = await make()
    const marks = useMarks()
    for (let i = 1; i <= 12; i++) marks.pick({ kind: 'dom', ref: `log:${i}`, name: `row ${i}` })
    marks.setNote(12, 'last')
    await openIt()
    const v = shownText()
    const end = v.indexOf('@image12') + '@image12'.length
    caretTo(end)
    // the chip is one character to Backspace
    const bs = new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true })
    ta().dispatchEvent(bs)
    await nextTick()
    expect(bs.defaultPrevented).toBe(true)
    expect(marks.marks).toHaveLength(11)
    expect(shownText()).toBe(agent.text)
    expect(shownText().endsWith('\nlast')).toBe(true)
    expect(ta().querySelector('.ag-chip[data-n="12"]')).toBeNull()
    expect(caretOf()).toBe(shownText().length - 'last'.length)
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
    expect(shownText()).toBe('hi')
    expect(marks.marks).toEqual([])
    key(ta(), 'y', { ctrlKey: true })
    await nextTick()
    expect(shownText()).toBe('hi\n@image1 ')
    expect(ta().querySelector('.ag-chip[data-n="1"]')).not.toBeNull()
    expect(marks.marks).toHaveLength(1)
    void agent
  })

  it('the caret never stands inside a chip: the field has one place before it and one after', async () => {
    await make()
    const marks = useMarks()
    marks.pick({ kind: 'dom', ref: 'timeline', name: 'Timeline' })
    await openIt()
    const e = ed()
    const p = e.state.doc.firstChild!
    expect(p.firstChild!.type.name).toBe('markChip')
    expect(p.firstChild!.nodeSize).toBe(1)
    for (const off of [1, 2, 6]) {
      caretTo(off)
      expect(caretOf()).toBe('@image1'.length)
    }
    caretTo(0)
    expect(caretOf()).toBe(0)
  })

  it('tokens are drawn as chips; over one, its mark lights and its picture, name and keys show', async () => {
    await make()
    const marks = useMarks()
    marks.pick({ kind: 'dom', ref: 'timeline', name: 'Timeline' })
    await flushPromises()
    await openIt()
    const chip = box()!.querySelector<HTMLElement>('.ag-chip[data-n="1"]')!
    expect(chip.textContent).toBe('@image1')
    chip.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    await nextTick()
    expect(marks.hovered).toBe(1)
    const card = document.querySelector('.ag-card')!
    expect(card.textContent).toContain('Timeline')
    expect(card.textContent).toContain('Drag to move · Backspace deletes')
    expect(card.querySelector('img')!.getAttribute('src')).toBe('data:image/png;base64,THUMB')
    chip.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }))
    await nextTick()
    expect(marks.hovered).toBeNull()
  })

  it('預覽 shows what the agent can read: each mark\'s own picture under its token (no whole page), a note, then the text', async () => {
    await make()
    const { thumbOf } = await import('../composables/markShot')
    vi.mocked(thumbOf).mockResolvedValueOnce('data:image/png;base64,BOX40')
    const marks = useMarks()
    marks.pick({ kind: 'box', rect: { x: 40, y: 50, width: 30, height: 20 } })
    await flushPromises()
    await openIt()
    box()!.querySelector<HTMLButtonElement>('[data-a="preview"]')!.click()
    await shotsIn()
    const figs = [...box()!.querySelectorAll<HTMLElement>('.ag-pv .pv-imgs figure')]
    expect(figs.map((f) => f.querySelector('figcaption')!.textContent)).toEqual(['@image1'])
    expect(figs.map((f) => f.querySelector('img')!.getAttribute('src'))).toEqual(['data:image/png;base64,BOX40'])
    // the note says each mark carries where it is; the agent reads a picture only when it needs it
    expect(box()!.querySelector('.ag-pv .pv-note')!.textContent).toBe(i18n.global.t('mk.shotNote'))
    // the token in the text links to its picture
    const a = box()!.querySelector<HTMLAnchorElement>('.ag-pv pre a.pv-tok')!
    expect(a.textContent).toBe('@image1')
    expect(box()!.querySelector(a.getAttribute('href')!)).toBe(figs[0])
    // the text is still exactly what the agent receives
    expect(box()!.querySelector('.ag-pv pre')!.textContent).toBe(useAgent().preview)
  })

  it('預覽 marks the <id> of each picture call, with a tip that the handoff\'s number goes there once sent', async () => {
    const { agent } = await make()
    useMarks().pick({ kind: 'box', rect: { x: 40, y: 50, width: 30, height: 20 } })
    await flushPromises()
    agent.text = `${agent.text} keep get_handoff_image(<id> mine`
    await openIt()
    box()!.querySelector<HTMLButtonElement>('[data-a="preview"]')!.click()
    await flushPromises()
    const pre = box()!.querySelector<HTMLElement>('.ag-pv pre')!
    expect(pre.textContent).toBe(agent.preview)
    const ids = [...pre.querySelectorAll<HTMLElement>('.pv-id')]
    // the image section's call is marked; the author's words never are
    expect(ids.length).toBe(1)
    expect(ids[0].textContent).toBe('<id>')
    expect(ids[0].closest('pre')).toBe(pre)
    // (Vue's fragment anchors are empty text: skip them)
    let before = ids[0].previousSibling
    while (before && !before.textContent) before = before.previousSibling
    expect(before?.textContent).toBe('get_handoff_image(')
    expect(ids[0].getAttribute('aria-description')).toBe(i18n.global.t('ag.idTip'))
  })

  it('預覽 colours the handoff\'s tags (name, attribute, value) and never the author\'s words; @mark links and numbers still work', async () => {
    const { agent } = await make()
    useMarks().pick({ kind: 'box', rect: { x: 40, y: 50, width: 30, height: 20 } })
    await flushPromises()
    agent.text = `${agent.text}</author_request> <where> <b x="1"> 42`
    await openIt()
    box()!.querySelector<HTMLButtonElement>('[data-a="preview"]')!.click()
    await flushPromises()
    const pre = box()!.querySelector<HTMLElement>('.ag-pv pre')!
    expect(pre.textContent).toBe(agent.preview)
    const xt = [...pre.querySelectorAll('.xt')].map((e) => e.textContent)
    expect(xt).toContain('<handoff')
    expect(xt).toContain('</author_request')
    expect(xt.filter((x) => x === '</author_request')).toHaveLength(1)
    expect([...pre.querySelectorAll('.xa')].map((e) => e.textContent)).toEqual(expect.arrayContaining(['scenario', 'at', 'seq', 'note']))
    expect([...pre.querySelectorAll('.xv')].every((e) => /^".*"$/.test(e.textContent!))).toBe(true)
    // the author's line: no tag colour anywhere in it
    const req = [...pre.childNodes]
    const from = req.findIndex((n) => n.textContent === '<author_request')
    const to = req.findIndex((n, i) => i > from && n.textContent === '</author_request')
    // (after the tag's closing bracket; Vue's fragment anchors are empty text)
    const start = req.findIndex((n, i) => i > from && n.textContent === '>')
    const inside = req.slice(start + 1, to)
    expect(inside.map((n) => n.textContent).join('')).toContain('&lt;/author_request> &lt;where> <b x="1"> 42')
    expect(inside.some((n) => n instanceof HTMLElement && /\bx[tav]\b/.test(n.className))).toBe(false)
    // the mark's link and the number are still there
    expect(inside.some((n) => n instanceof HTMLAnchorElement && n.classList.contains('pv-tok'))).toBe(true)
    expect(inside.some((n) => n instanceof HTMLElement && n.classList.contains('nb') && n.textContent === '42')).toBe(true)
    // the colours are the theme's
    const css = (await import('./AgentComposer.vue?raw')).default as string
    expect(css).toMatch(/\.ag-pv pre \.xt \{\s*color: var\(--past\)/)
    expect(css).toMatch(/\.ag-pv pre \.xa \{\s*color: var\(--review\)/)
    expect(css).toMatch(/\.ag-pv pre \.xv \{\s*color: var\(--ok\)/)
  })

  it('a mark taken out of the prompt leaves 預覽 and the handoff at once; Ctrl+Z brings it back to both', async () => {
    await make()
    const marks = useMarks()
    const agent = useAgent()
    marks.pick({ kind: 'box', rect: { x: 40, y: 50, width: 30, height: 20 } })
    await flushPromises()
    await openIt()
    box()!.querySelector<HTMLButtonElement>('[data-a="preview"]')!.click()
    await shotsIn()
    const caps = () => [...box()!.querySelectorAll('.ag-pv .pv-imgs figcaption')].map((f) => f.textContent)
    expect(caps()).toEqual(['@image1'])
    // the chip is deleted: the prompt is empty, and no picture of the mark is left in 預覽
    fieldTo('')
    await nextTick()
    expect(agent.text).toBe('')
    expect(marks.marks).toEqual([])
    expect(caps()).toEqual([])
    await flushPromises()
    expect(caps()).toEqual([])
    // Ctrl+Z: the chip and its mark come back, and so does its picture
    key(ta(), 'z', { ctrlKey: true })
    await flushPromises()
    expect(agent.text).toContain('@image1')
    expect(marks.marks.map((m) => m.n)).toEqual([1])
    expect(caps()).toEqual(['@image1'])
    // the chip deleted again and words written instead: the handoff carries no mark
    fieldTo('make it faster')
    await nextTick()
    await agent.send()
    const body = vi.mocked(api.handoff).mock.calls[0][0]
    expect(body.context?.marks).toEqual([])
    expect(body.prompt).not.toMatch(/@image|\[\[mark/)
  })

  it('an edit never draws: typing cuts nothing; a deleted chip leaves the pictures in the same paint, the other mark keeping its own', async () => {
    await make()
    const shot = await import('../composables/markShot')
    vi.mocked(shot.thumbOf).mockResolvedValueOnce('data:image/png;base64,A40').mockResolvedValueOnce('data:image/png;base64,A90')
    const marks = useMarks()
    marks.pick({ kind: 'box', rect: { x: 40, y: 50, width: 30, height: 20 } })
    marks.pick({ kind: 'box', rect: { x: 90, y: 50, width: 30, height: 20 } })
    await flushPromises()
    await openIt()
    box()!.querySelector<HTMLButtonElement>('[data-a="preview"]')!.click()
    await shotsIn()
    vi.mocked(shot.thumbOf).mockClear()
    // words typed: nothing is drawn
    const t0 = useAgent().text
    fieldTo(`${t0}more`)
    await flushPromises()
    await new Promise((r) => setTimeout(r, 5))
    expect(vi.mocked(shot.thumbOf)).not.toHaveBeenCalled()
    // the caret right after @image1, its token deleted: the store has one mark before any render
    const t1 = useAgent().text
    const at = t1.indexOf('@image1')
    fieldTo(t1.slice(0, at) + t1.slice(at + '@image1'.length), at)
    expect(marks.marks.map((m) => m.target)).toEqual([{ kind: 'box', rect: { x: 90, y: 50, width: 30, height: 20 } }])
    await nextTick()
    // its picture went in the same paint; the other kept its own, under its new token
    const figs = [...box()!.querySelectorAll<HTMLElement>('.ag-pv .pv-imgs figure')]
    expect(figs.map((f) => f.querySelector('figcaption')!.textContent)).toEqual(['@image1'])
    expect(figs[0].querySelector('img')!.getAttribute('src')).toBe('data:image/png;base64,A90')
    expect(vi.mocked(shot.thumbOf)).not.toHaveBeenCalled()
    // Ctrl+Z puts it back with its own picture at once
    key(ta(), 'z', { ctrlKey: true })
    await nextTick()
    expect([...box()!.querySelectorAll('.ag-pv .pv-imgs img')].map((i) => i.getAttribute('src'))).toEqual(['data:image/png;base64,A40', 'data:image/png;base64,A90'])
    expect(vi.mocked(shot.thumbOf)).not.toHaveBeenCalled()
  })

  it('a mark with no picture is cut again when 預覽 opens; one that still has none says so', async () => {
    await make()
    const shot = await import('../composables/markShot')
    vi.mocked(shot.thumbOf).mockResolvedValue(null)
    onTestFinished(() => void vi.mocked(shot.thumbOf).mockImplementation(async () => 'data:image/png;base64,THUMB'))
    const marks = useMarks()
    marks.pick({ kind: 'dom', ref: 'timeline', name: 'Timeline' })
    await flushPromises()
    await openIt()
    vi.mocked(shot.thumbOf).mockClear()
    box()!.querySelector<HTMLButtonElement>('[data-a="preview"]')!.click()
    await shotsIn()
    expect(vi.mocked(shot.thumbOf)).toHaveBeenCalledTimes(1)
    const figs = [...box()!.querySelectorAll<HTMLElement>('.ag-pv .pv-imgs figure')]
    expect(figs.map((f) => f.querySelector('figcaption')!.textContent)).toEqual(['@image1'])
    expect(figs[0].querySelector('img')).toBeNull()
    expect(figs[0].querySelector('.pv-none')!.textContent).toBe(i18n.global.t('mk.peekNone'))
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

  it('is on while Alt is held, off again once it is let go; pressed on before, it stays on', async () => {
    i18n.global.locale.value = 'zh-TW'
    await make()
    const marks = useMarks()
    await openIt()
    const look = () => [toggleBtn().classList.contains('on'), toggleBtn().getAttribute('aria-pressed'), toggleBtn().textContent?.trim()]
    expect(look()).toEqual([false, 'false', '標記'])
    marks.alt = true
    await nextTick()
    expect(look()).toEqual([true, 'true', '標記中'])
    marks.alt = false
    await nextTick()
    expect(look()).toEqual([false, 'false', '標記'])
    toggleBtn().click()
    marks.alt = true
    await nextTick()
    marks.alt = false
    await nextTick()
    expect(look()).toEqual([true, 'true', '標記中'])
  })

  it('its tip says how, that holding Alt does it too, and counts the marks; on, that Esc ends it', async () => {
    i18n.global.locale.value = 'zh-TW'
    await make()
    const marks = useMarks()
    await openIt()
    expect(toggleBtn().getAttribute('aria-description')).toBe('在畫面上指出要 Agent 看的地方\n按下後，點一下東西，或拖曳框出一塊\n按住 Alt 也可以，放開就結束')
    marks.pick({ kind: 'dom', ref: 'timeline', name: 'Timeline' })
    marks.pick({ kind: 'dom', ref: 'log:1', name: 'row' })
    await nextTick()
    expect(toggleBtn().getAttribute('aria-description')).toContain('已標 2 個')
    toggleBtn().click()
    await nextTick()
    expect(toggleBtn().getAttribute('aria-description')).toBe('點一下就標記，再點一次取消\n拖曳可以框出一塊\n已標 2 個\n結束標記 · Esc')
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
    expect(shownText()).toBe('look\n@image1 ')
    expect(document.activeElement).toBe(ta())
    expect(caretOf()).toBe('look\n@image1 '.length)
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

  it('the title bar drag (VueUse useDraggable): under 3 px is a click and moves nothing; a press on its × never drags', async () => {
    await make()
    await openIt()
    const before = { left: box()!.style.left, top: box()!.style.top }
    stubBox(box()!, parseFloat(before.left), parseFloat(before.top), 360, 240)
    drag(box()!.querySelector('.ag-h')!, [500, 60], [502, 61])
    await nextTick()
    expect({ left: box()!.style.left, top: box()!.style.top }).toEqual(before)
    expect(sessionStorage.getItem('plm.composerAt')).toBeNull()
    drag(box()!.querySelector('.ag-x')!, [500, 60], [700, 300])
    await nextTick()
    expect({ left: box()!.style.left, top: box()!.style.top }).toEqual(before)
    expect(sessionStorage.getItem('plm.composerAt')).toBeNull()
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
    await placed()
    expect(sessionStorage.getItem('plm.composerAt')).toBeNull()
    expect(box()!.style.left).not.toBe(at.left)
  })

  it('placed by floating-ui: hidden until its first place is worked out, so it never shows off the window first; a place worked out for an older call is dropped', async () => {
    sessionStorage.setItem('plm.composerAt', JSON.stringify([300, 100]))
    await make()
    const w0 = window.innerWidth
    const h0 = window.innerHeight
    onTestFinished(() => {
      fui.hold = null
      Object.assign(window, { innerWidth: w0, innerHeight: h0 })
    })
    Object.assign(window, { innerWidth: 1600, innerHeight: 1000 })
    let release!: () => void
    fui.hold = new Promise((r) => (release = r))
    btn().click()
    await nextTick()
    await flushPromises()
    expect(box()!.style.visibility).toBe('hidden')
    fui.hold = null
    release()
    await placed()
    expect(box()!.style.visibility).toBe('')
    expect(box()!.style.left).toBe('300px')
    Object.defineProperty(box()!, 'offsetWidth', { value: 360, configurable: true })
    Object.defineProperty(box()!, 'offsetHeight', { value: 240, configurable: true })
    // a resize to a small window, its place held back; then back to a large one, placed at once
    let late!: () => void
    fui.hold = new Promise((r) => (late = r))
    Object.assign(window, { innerWidth: 500, innerHeight: 400 })
    window.dispatchEvent(new Event('resize'))
    await flushPromises()
    fui.hold = null
    Object.assign(window, { innerWidth: 1600, innerHeight: 1000 })
    window.dispatchEvent(new Event('resize'))
    await placed()
    expect(box()!.style.left).toBe('300px')
    // the older answer comes in last: dropped, the box stays
    late()
    await placed()
    expect(box()!.style.left).toBe('300px')
    expect(box()!.style.top).toBe('100px')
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
    await placed()
    expect(box()!.style.left).toBe('900px')
    Object.assign(window, { innerWidth: 700, innerHeight: 600 })
    window.dispatchEvent(new Event('resize'))
    await placed()
    expect(parseFloat(box()!.style.left) + 360).toBeLessThanOrEqual(700 - 8)
    expect(parseFloat(box()!.style.top) + 240).toBeLessThanOrEqual(600 - 8)
    Object.assign(window, { innerWidth: 1600, innerHeight: 1000 })
    window.dispatchEvent(new Event('resize'))
    await placed()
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
    chip.dispatchEvent(new MouseEvent('click', { button: 0, clientX: 5, clientY: 5, bubbles: true, cancelable: true }))
    await nextTick()
    expect(go).toHaveBeenCalledWith(1, undefined, true)
    // the caret stays beside it
    expect(caretOf()).toBe('@image1'.length)
    // arrow keys pass over a chip without going anywhere
    go.mockClear()
    ta().focus()
    caretTo(0)
    key(ta(), 'ArrowRight')
    key(ta(), 'ArrowRight')
    expect(go).not.toHaveBeenCalled()
  })

  it('預覽 opens at once with the text and the thumbnails; a picture still being cut is a spinner; the composer never leaves the page', async () => {
    await make()
    const { thumbOf } = await import('../composables/markShot')
    let done: ((v: string | null) => void) | null = null
    vi.mocked(thumbOf).mockImplementationOnce(() => new Promise((r) => (done = r)))
    const marks = useMarks()
    marks.pick({ kind: 'box', rect: { x: 40, y: 50, width: 30, height: 20 } })
    marks.pick({ kind: 'box', rect: { x: 90, y: 50, width: 30, height: 20 } })
    await flushPromises()
    await openIt()
    const el = box()
    box()!.querySelector<HTMLButtonElement>('[data-a="preview"]')!.click()
    await nextTick()
    expect(box()!.querySelector('.ag-pv pre')!.textContent).toBe(useAgent().preview)
    const waits = () => box()!.querySelectorAll('.ag-pv .pv-imgs .pv-wait').length
    // the second mark's picture is there in the first paint; the first one's is still being cut
    expect(waits()).toBe(1)
    expect([...box()!.querySelectorAll('.ag-pv .pv-imgs img')].map((i) => i.getAttribute('src'))).toEqual(['data:image/png;base64,THUMB'])
    expect(box()).toBe(el)
    done!('data:image/png;base64,FIRST')
    await flushPromises()
    expect(waits()).toBe(0)
    expect([...box()!.querySelectorAll('.ag-pv .pv-imgs img')].map((i) => i.getAttribute('src'))).toEqual(['data:image/png;base64,FIRST', 'data:image/png;base64,THUMB'])
    expect(box()).toBe(el)
  })

  it('預覽 open: a new mark shows in the pictures at once (a spinner until cut); its chip deleted, its picture goes', async () => {
    await make()
    const { thumbOf } = await import('../composables/markShot')
    const marks = useMarks()
    await openIt()
    box()!.querySelector<HTMLButtonElement>('[data-a="preview"]')!.click()
    await shotsIn()
    const caps = () => [...box()!.querySelectorAll('.ag-pv .pv-imgs figcaption')].map((f) => f.textContent)
    expect(caps()).toEqual([])
    let done: ((v: string | null) => void) | null = null
    vi.mocked(thumbOf).mockImplementationOnce(() => new Promise((r) => (done = r)))
    marks.pick({ kind: 'box', rect: { x: 70, y: 50, width: 30, height: 20 } })
    await nextTick()
    expect(caps()).toEqual(['@image1'])
    expect(box()!.querySelector('#pv-mark-1 .pv-wait')).not.toBeNull()
    done!('data:image/png;base64,NEW70')
    await flushPromises()
    expect(box()!.querySelector('#pv-mark-1 img')?.getAttribute('src')).toBe('data:image/png;base64,NEW70')
    fieldTo('')
    await nextTick()
    expect(caps()).toEqual([])
  })

  it('a drawn thumbnail in 預覽 opens at its own size over everything (PrimeVue Image; its button takes a click, Enter or Space); Esc or a click closes only it, focus back on the thumbnail, no mark made, the composer stays', async () => {
    i18n.global.locale.value = 'zh-TW'
    const { agent } = await make()
    const marks = useMarks()
    marks.pick({ kind: 'box', rect: { x: 40, y: 50, width: 30, height: 20 } })
    await flushPromises()
    await openIt()
    box()!.querySelector<HTMLButtonElement>('[data-a="preview"]')!.click()
    await shotsIn()
    const fig = box()!.querySelector<HTMLElement>('.pv-imgs figure')!
    // the thumbnail's button: a real button (Enter and Space click it), named with what a click does
    const open = fig.querySelector<HTMLButtonElement>('button.p-image-preview-mask')!
    expect(open).not.toBeNull()
    expect(open.getAttribute('aria-label')).toContain('點一下看原尺寸 · Esc 關閉')
    const shown = async () => {
      await flushPromises()
      await new Promise((r) => setTimeout(r, 40))
      await flushPromises()
    }
    open.click()
    await shown()
    const z = document.querySelector<HTMLElement>('.p-image-mask.pv-zoom')!
    expect(z).not.toBeNull()
    expect(z.hasAttribute('data-mark-skip')).toBe(true)
    expect(z.querySelector('img.pv-zoom-img')!.getAttribute('src')).toBe('data:image/png;base64,THUMB')
    // no rotate or zoom buttons: the demo has none; its × is there for the keyboard only
    for (const sec of ['rotaterightbutton', 'rotateleftbutton', 'zoominbutton', 'zoomoutbutton'])
      expect(z.querySelector<HTMLElement>(`[data-pc-section="${sec}"]`)!.style.display).toBe('none')
    // a click inside is not outside: the composer stays; a pointerdown in it marks nothing (MarkLayer
    // lists .pv-zoom as panel UI)
    z.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    await nextTick()
    expect(agent.open).toBe(true)
    expect(marks.marks).toHaveLength(1)
    // Esc (on the preview, which holds the focus) closes the picture only
    const esc = new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true })
    ;(document.activeElement && z.contains(document.activeElement) ? document.activeElement : z).dispatchEvent(esc)
    expect(esc.defaultPrevented).toBe(true)
    await shown()
    await new Promise((r) => setTimeout(r, 220))
    await flushPromises()
    expect(document.querySelector('.p-image-mask .pv-zoom-img')).toBeNull()
    expect(agent.open).toBe(true)
    expect(document.activeElement).toBe(open)
    // opened again, a click anywhere on it (the picture too) closes it, and the focus is back
    open.click()
    await shown()
    document.querySelector<HTMLElement>('.pv-zoom-img')!.click()
    await shown()
    await new Promise((r) => setTimeout(r, 220))
    await flushPromises()
    expect(document.querySelector('.p-image-mask .pv-zoom-img')).toBeNull()
    expect(document.activeElement).toBe(open)
  })

  it('a picture is stored at device px: the zoom shows it at its own css size (natural / scale), and each small box shows it with contain at the size its picture was made for', async () => {
    await make()
    const shot = await import('../composables/markShot')
    vi.mocked(shot.shotScale).mockReturnValue(2)
    onTestFinished(() => void vi.mocked(shot.shotScale).mockReturnValue(1))
    useMarks().pick({ kind: 'box', rect: { x: 40, y: 50, width: 30, height: 20 } })
    await flushPromises()
    await openIt()
    box()!.querySelector<HTMLButtonElement>('[data-a="preview"]')!.click()
    await shotsIn()
    box()!.querySelector<HTMLButtonElement>('.pv-imgs button.p-image-preview-mask')!.click()
    await flushPromises()
    await new Promise((r) => setTimeout(r, 40))
    await flushPromises()
    const img = document.querySelector<HTMLImageElement>('.pv-zoom-img')!
    Object.defineProperty(img, 'naturalWidth', { configurable: true, value: 2400 })
    img.dispatchEvent(new Event('load'))
    expect(img.style.width).toBe('1200px')
    // (jsdom applies no stylesheet: the rules are read as written)
    const css = (await import('./AgentComposer.vue?raw')).default as string
    const rule = (sel: string) => new RegExp(`(^|\\n)${sel.replace(/[.[\]]/g, (c) => `\\${c}`)}\\s*\\{([^}]*)\\}`).exec(css)?.[2] ?? ''
    // the peek fills its card's width (180 - 2 x 6 padding - 2 x 1 border = SHOWN.peek.w) up to 110 high
    expect(rule('.ag-card img')).toMatch(/width:\s*100%/)
    expect(rule('.ag-card img')).toMatch(new RegExp(`max-height:\\s*${shot.SHOWN.peek.h}px`))
    expect(rule('.ag-card img')).toMatch(/object-fit:\s*contain/)
    expect(rule('.pv-th img')).toMatch(new RegExp(`height:\\s*${shot.SHOWN.pv.h}px`))
    expect(rule('.pv-th img')).toMatch(new RegExp(`max-width:\\s*${shot.SHOWN.pv.w}px`))
    expect(rule('.pv-th img')).toMatch(/object-fit:\s*contain/)
    expect(rule('.ag-lost img')).toMatch(new RegExp(`height:\\s*${shot.SHOWN.lost.h}px`))
    expect(rule('.ag-lost img')).toMatch(new RegExp(`max-width:\\s*${shot.SHOWN.lost.w}px`))
    expect(rule('.ag-lost img')).toMatch(/object-fit:\s*contain/)
  })

  it('a spinner placeholder in 預覽 is not a button', async () => {
    await make()
    const { thumbOf } = await import('../composables/markShot')
    // a picture still being cut
    vi.mocked(thumbOf).mockImplementationOnce(() => new Promise(() => {}))
    useMarks().pick({ kind: 'box', rect: { x: 40, y: 50, width: 30, height: 20 } })
    await openIt()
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

  it("a chip is the demo's mention: full-size 12 px label, 5 px room each side, no ring at rest; ring and 28% on hover, hot and anchored; shorter than the line, so stacked chips keep a gap", async () => {
    await make()
    const marks = useMarks()
    marks.pick({ kind: 'dom', ref: 'timeline', name: 'Timeline' })
    marks.pick({ kind: 'dom', ref: 'log:1', name: 'row' })
    await flushPromises()
    await openIt()
    const chips = [...box()!.querySelectorAll<HTMLElement>('.ag-chip')]
    expect(chips.map((c) => c.textContent)).toEqual(['@image1', '@image2'])
    // (jsdom applies no stylesheet: the rules are read as written)
    const css = (await import('./AgentComposer.vue?raw')).default as string
    const rule = (sel: string) => new RegExp(`(^|\\n)${sel.replace(/[.:[\]()]/g, (c) => `\\${c}`)}\\s*\\{([^}]*)\\}`).exec(css)?.[2] ?? ''
    const chip = rule('.ag-chip')
    expect(chip).toMatch(/display:\s*inline-block/)
    expect(chip).toMatch(/padding:\s*0 5px/)
    expect(chip).toMatch(/margin:\s*0 1px/)
    expect(chip).toMatch(/font-size:\s*12px/)
    expect(chip).toMatch(/font-weight:\s*600/)
    expect(chip).toMatch(/line-height:\s*1\.35/)
    expect(chip).toMatch(/background:\s*color-mix\(in srgb, var\(--review\) 16%, transparent\)/)
    // no ring at rest
    expect(chip).not.toMatch(/box-shadow:\s*0 0 0/)
    const lit = /\.ag-chip:hover,\s*\.ag-chip\.hot,\s*\.ag-chip\.anchored\s*\{([^}]*)\}/.exec(css)![1]
    expect(lit).toMatch(/box-shadow:\s*0 0 0 1px var\(--review\)/)
    expect(lit).toMatch(/28%, transparent/)
    // stacked one per line: the chip (12 px x 1.35) is shorter than the line (12.5 px x 1.6), by
    // more than 1 px; its ring (1 px) is inside that gap
    const field = rule('.ag-field')
    expect(field).toMatch(/font-size:\s*12\.5px/)
    expect(field).toMatch(/line-height:\s*1\.6/)
    expect(12.5 * 1.6 - 12 * 1.35 - 2 * 1).toBeGreaterThanOrEqual(1)
    // hot (its badge hovered on the page) and anchored (the composer beside it)
    marks.hovered = 2
    useAgent().beside = 1
    await nextTick()
    expect(chips[1].classList.contains('hot')).toBe(true)
    expect(chips[0].classList.contains('anchored')).toBe(true)
    expect(chips[0].classList.contains('hot')).toBe(false)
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
    await placed()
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
    await placed()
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

  it('a picture not drawn yet (or a mark with none) holds the room a picture takes: 64 px tall, border included', async () => {
    const { default: src } = await import('./AgentComposer.vue?raw')
    const rule = /\.pv-wait,\s*\.pv-none\s*\{([^}]*)\}/.exec(src)![1]
    expect(rule).toMatch(/height:\s*64px/)
    expect(rule).toMatch(/box-sizing:\s*border-box/)
  })
})

describe('AgentComposer, 預覽 never draws the whole panel', () => {
  it('opening 預覽 cuts no picture again: the marks\' own are shown as they are', async () => {
    await make()
    const { thumbOf } = await import('../composables/markShot')
    useMarks().pick({ kind: 'box', rect: { x: 40, y: 50, width: 30, height: 20 } })
    await flushPromises()
    await openIt()
    vi.mocked(thumbOf).mockClear()
    box()!.querySelector<HTMLButtonElement>('[data-a="preview"]')!.click()
    await nextTick()
    expect(box()!.querySelectorAll('.ag-pv .pv-imgs img')).toHaveLength(1)
    await new Promise((r) => setTimeout(r, 150))
    await flushPromises()
    expect(thumbOf).not.toHaveBeenCalled()
    // and nothing of the old whole-panel capture is left in the composer
    const src = (await import('./AgentComposer.vue?raw')).default as string
    expect(src).not.toMatch(/panelShot|cropOf|整頁|mk\.pvShot/)
  })
})

describe('AgentComposer, Tab with 預覽 open', () => {
  it('the box that scrolls 預覽 is no Tab stop of its own (a browser makes a scroller with nothing to focus one): text, the pictures, then 預覽', async () => {
    await make()
    await openIt()
    box()!.querySelector<HTMLButtonElement>('[data-a="preview"]')!.click()
    await flushPromises()
    expect(box()!.querySelectorAll('.pv-imgs')).toHaveLength(0)
    expect(box()!.querySelector<HTMLElement>('.pv-box')!.getAttribute('tabindex')).toBe('-1')
  })
  it('an @mark link in the text takes a click, not a Tab stop: after the pictures comes 預覽', async () => {
    await make()
    useMarks().pick({ kind: 'box', rect: { x: 40, y: 50, width: 30, height: 20 } })
    await flushPromises()
    await openIt()
    box()!.querySelector<HTMLButtonElement>('[data-a="preview"]')!.click()
    await flushPromises()
    const links = [...box()!.querySelectorAll<HTMLAnchorElement>('.ag-pv pre a.pv-tok')]
    expect(links.length).toBeGreaterThan(0)
    for (const a of links) expect(a.getAttribute('tabindex')).toBe('-1')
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
    // placed once the canvas has had the resize (two frames on)
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    await placed()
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
      for (const o of all) if (o.els.some((e) => e.hasAttribute('data-field'))) o.cb()
      await placed()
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

describe('AgentComposer, the prompt field (the demo\'s Cmp, on Tiptap)', () => {
  it('Enter is a line break in the words, not a new paragraph; Ctrl+Enter still sends', async () => {
    const { agent } = await make()
    await openIt()
    fieldTo('one')
    await nextTick()
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    ta().dispatchEvent(enter)
    await nextTick()
    expect(enter.defaultPrevented).toBe(true)
    expect(agent.text).toBe('one\n')
    expect(ed().state.doc.childCount).toBe(1)
    expect(ta().querySelector('br')).not.toBeNull()
  })

  it('Delete right before a chip takes it whole with its mark; the line\'s own words stay', async () => {
    const { agent } = await make()
    const marks = useMarks()
    marks.pick({ kind: 'dom', ref: 'timeline', name: 'Timeline' })
    marks.setNote(1, 'note')
    await openIt()
    caretTo(0)
    const del = new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true })
    ta().dispatchEvent(del)
    await nextTick()
    expect(del.defaultPrevented).toBe(true)
    expect(marks.marks).toEqual([])
    expect(agent.text).toBe('note')
  })

  it('a paste is plain text: its line breaks kept, a token in it is no mark', async () => {
    const { agent } = await make()
    await openIt()
    const e = new Event('paste', { bubbles: true, cancelable: true })
    Object.defineProperty(e, 'clipboardData', { value: { getData: (k: string) => (k === 'text/plain' ? 'a\n@image1 b' : '<b>a</b>'), types: ['text/plain', 'text/html'] } })
    ta().dispatchEvent(e)
    await nextTick()
    expect(e.defaultPrevented).toBe(true)
    expect(agent.text).toBe('a\n＠image1 b')
    expect(useMarks().marks).toEqual([])
    expect(ta().querySelector('b, .ag-chip')).toBeNull()
  })

  it("the browser's own undo never runs: its history events go to the composer's", async () => {
    const { agent } = await make()
    const marks = useMarks()
    await openIt()
    marks.pick({ kind: 'dom', ref: 'timeline', name: 'Timeline' })
    await nextTick()
    const u = new InputEvent('beforeinput', { inputType: 'historyUndo', bubbles: true, cancelable: true })
    ta().dispatchEvent(u)
    await nextTick()
    expect(u.defaultPrevented).toBe(true)
    expect(marks.marks).toEqual([])
    expect(agent.text).toBe('')
    ta().dispatchEvent(new InputEvent('beforeinput', { inputType: 'historyRedo', bubbles: true, cancelable: true }))
    await nextTick()
    expect(marks.marks).toHaveLength(1)
    expect(ta().querySelector('.ag-chip[data-n="1"]')).not.toBeNull()
  })

  it('typing within a second is one undo step', async () => {
    const { agent } = await make()
    await openIt()
    fieldTo('a')
    fieldTo('ab')
    fieldTo('abc')
    await nextTick()
    key(ta(), 'z', { ctrlKey: true })
    await nextTick()
    expect(agent.text).toBe('')
  })

  it('while an IME composes nothing reaches the words (no step, no redraw); its result lands at the end', async () => {
    const { agent } = await make()
    await openIt()
    ta().dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    expect(ed().view.composing).toBe(true)
    ed().commands.insertContent('ㄋㄧ')
    await nextTick()
    expect(agent.text).toBe('')
    ed().commands.setContent(toContent('你'), { emitUpdate: false })
    ta().dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '你' }))
    await new Promise((r) => setTimeout(r, 30))
    await nextTick()
    expect(agent.text).toBe('你')
  })

  it('blank, it shows the placeholder', async () => {
    await make()
    await openIt()
    const p = ta().querySelector('p')!
    expect(p.classList.contains('is-editor-empty')).toBe(true)
    expect(p.getAttribute('data-placeholder')).toBe(i18n.global.t('ag.placeholder'))
    fieldTo('x')
    await nextTick()
    expect(ta().querySelector('p')!.classList.contains('is-editor-empty')).toBe(false)
  })

  it('a new mark\'s chip pops in, named for screen readers by its mark', async () => {
    await make()
    await openIt()
    useMarks().pick({ kind: 'dom', ref: 'timeline', name: 'Timeline' })
    await nextTick()
    await nextTick()
    const c = ta().querySelector<HTMLElement>('.ag-chip[data-n="1"]')!
    expect(c.classList.contains('new')).toBe(true)
    expect(c.getAttribute('aria-label')).toContain('@image1')
    expect(c.getAttribute('aria-label')).toContain('Timeline')
  })

  it('the field grows with its words from 80 px to 40vh, then scrolls inside; a height set by its handle is the least it shrinks to', async () => {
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
    await make()
    await openIt()
    const css = (await import('./AgentComposer.vue?raw')).default as string
    const field = /(^|\n)\.ag-field\s*\{([^}]*)\}/.exec(css)![2]
    expect(field).toMatch(/min-height:\s*80px/)
    expect(field).toMatch(/max-height:\s*40vh/)
    expect(field).toMatch(/overflow:\s*auto/)
    expect(field).toMatch(/resize:\s*vertical/)
    expect(field).not.toMatch(/(^|[^-])height:\s*\d/)
    // the handle dragged to 200 px
    ta().style.height = '200px'
    for (const o of all) if (o.els.includes(ta())) o.cb()
    expect(ta().style.height).toBe('')
    expect(ta().style.minHeight).toBe('200px')
  })

  it('the field grown with no preview open: the box goes up, its bottom in the window, and does not scroll', async () => {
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
    onTestFinished(() => void Object.assign(window, { innerHeight: h0 }))
    Object.assign(window, { innerHeight: 600 })
    sessionStorage.setItem('plm.composerAt', JSON.stringify([300, 300]))
    await make()
    await openIt()
    let field = 100
    const b = box()!
    const full = () => 150 + field
    Object.defineProperty(b, 'scrollHeight', { configurable: true, get: full })
    Object.defineProperty(b, 'offsetWidth', { configurable: true, value: 360 })
    Object.defineProperty(b, 'offsetHeight', { configurable: true, get: () => Math.min(full() + 2, parseFloat(b.style.maxHeight) || Infinity) })
    b.getBoundingClientRect = () => {
      const y = parseFloat(b.style.top) || 0
      return { x: 300, y, left: 300, top: y, width: 360, height: b.offsetHeight, right: 660, bottom: y + b.offsetHeight, toJSON: () => ({}) } as DOMRect
    }
    const grown = async () => {
      for (const o of all) if (o.els.some((e) => e.hasAttribute?.('data-field'))) o.cb()
      await nextTick()
    }
    await grown()
    expect(b.style.top).toBe('300px')
    // 6 chips, one per line: the field grows
    field = 240
    await grown()
    const top = parseFloat(b.style.top)
    expect(top).toBeLessThan(300)
    expect(top + full() + 2).toBeLessThanOrEqual(600 - 8)
    expect(full() + 2).toBeLessThanOrEqual(parseFloat(b.style.maxHeight))
  })
})
