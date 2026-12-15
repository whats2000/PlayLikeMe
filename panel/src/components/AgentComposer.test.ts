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

  it('×, Esc and a click outside collapse it; the words stay', async () => {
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
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    await nextTick()
    expect(agent.open).toBe(false)
    expect(agent.text).toBe('half a thought')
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
      expect(parseFloat(box()!.style.left)).toBe(190)
      at = { x: 300, y: 200, width: 80, height: 40 }
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
      await nextTick()
      expect(parseFloat(box()!.style.left)).toBe(390)
      expect(parseFloat(box()!.style.top)).toBe(200)
    } finally {
      off()
      vi.unstubAllGlobals()
      void agent
    }
  })
})
