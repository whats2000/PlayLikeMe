import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import toy from '../api/__fixtures__/toy-run.json'
import { api } from '../api/client'
import type { InboxItem, UiRun } from '../api/contract'
import { i18n } from '../i18n'
import { useAgent } from '../stores/agent'
import { useConnection } from '../stores/connection'
import { useInbox } from '../stores/inbox'
import { useReview } from '../stores/review'
import { useRun } from '../stores/run'
import { useToasts } from '../stores/toasts'
import AgentComposer from './AgentComposer.vue'
import InboxView from './InboxView.vue'

vi.mock('../composables/markShot', async (orig) => ({
  ...(await orig<typeof import('../composables/markShot')>()),
  thumbOf: vi.fn(async () => null),
  shotScale: vi.fn(() => 1),
}))

function item(id: number, state: InboxItem['state'], more: Partial<InboxItem> = {}): InboxItem {
  return {
    id, kind: 'handoff', state, added: '2026-12-23T10:00:00', scenario: 'toy', incident: null, returned: null,
    note: `words ${id}`, marks: [], context: null, pics: [], made: null, made_in: null, made_kept: false,
    replaces: null, follows: null, replaced_by: null, ...more,
  }
}

const mounted: { unmount(): void }[] = []
function setup(items: InboxItem[], listening = false) {
  const pinia = createPinia()
  setActivePinia(pinia)
  useRun().doc = structuredClone(toy) as unknown as UiRun
  useRun().index = 0
  useConnection().state = 'online'
  let list = items
  vi.spyOn(api, 'inbox').mockImplementation(async () => {
    const waiting = list.filter((x) => x.state === 'new' || x.state === 'read')
    return { items: list, waiting: waiting.length, unread: 0, listening }
  })
  vi.spyOn(api, 'withdrawItem').mockImplementation(async (id) => {
    list = list.map((x) => (x.id === id ? { ...x, state: 'withdrawn' } : x))
    return { ok: true }
  })
  return { pinia, ib: useInbox(), toasts: useToasts() }
}
async function view(items: InboxItem[], listening = false) {
  const s = setup(items, listening)
  const w = mount(InboxView, { attachTo: document.body, global: { plugins: [s.pinia, i18n, PrimeVue] } })
  mounted.push(w)
  await s.ib.refresh()
  s.ib.view = 'list'
  await nextTick()
  return s
}
const rows = () => [...document.querySelectorAll<HTMLElement>('[data-item]')]
const groups = () => [...document.querySelectorAll<HTMLElement>('[data-group]')].map((g) => g.textContent?.replace(/\s+/g, ' ').trim())
const foot = () => [...document.querySelectorAll<HTMLElement>('.ib-foot [data-a]')].map((b) => b.dataset.a)
function key(el: Element, k: string) {
  el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }))
}

beforeEach(() => {
  i18n.global.locale.value = 'en'
})
afterEach(() => {
  for (const w of mounted.splice(0)) w.unmount()
  localStorage.clear()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('InboxView', () => {
  it('lists what waits under its group, then the rest, each row saying where it is', async () => {
    await view([
      item(7, 'new'),
      item(5, 'read', { note: '' }),
      item(8, 'drafted', { made: 'draft/2', made_in: 'toy', made_kept: true }),
      item(6, 'withdrawn', { replaced_by: 7 }),
      item(4, 'ended', { kind: 'returned', returned: 3, note: 'too slow' }),
    ])
    expect(groups()).toEqual(['Waiting 2', 'Dealt with 3'])
    expect(rows().map((r) => r.dataset.item)).toEqual(['7', '5', '8', '6', '4'])
    const text = rows().map((r) => r.textContent?.replace(/\s+/g, ' ').trim())
    expect(text[0]).toContain('words 7')
    expect(text[0]).toContain('Unread')
    expect(text[1]).toContain('(marks only)')
    expect(text[2]).toContain('Draft 2')
    expect(text[2]).toContain('Handed in')
    expect(text[3]).toContain('Replaced by #7')
    expect(text[4]).toContain('Draft 3 sent back: too slow')
    expect(rows()[0].className).toContain('s-new')
  })

  it('only this scenario: group counts follow the list, and what is hidden is said under it', async () => {
    const { ib } = await view([
      item(9, 'new'), item(8, 'new', { scenario: 'other' }), item(7, 'read', { scenario: 'other' }), item(6, 'new', { scenario: null }),
      item(5, 'ended'), item(4, 'ended', { scenario: 'other' }),
    ])
    const elsewhere = () => document.querySelector<HTMLElement>('[data-a="elsewhere"]')
    expect(groups()).toEqual(['Waiting 4', 'Dealt with 2'])
    expect(elsewhere()).toBeNull()
    ib.onlyHere = true
    await nextTick()
    expect(rows().map((r) => r.dataset.item)).toEqual(['9', '6', '5'])
    expect(groups()).toEqual(['Waiting 2', 'Dealt with 1'])
    expect(elsewhere()!.textContent).toContain('3 more in other scenarios (2 waiting)')
    elsewhere()!.querySelector<HTMLElement>('[data-a="show-all"]')!.click()
    await flushPromises()
    expect(document.activeElement).toBe(rows()[0])
    expect(ib.onlyHere).toBe(false)
    expect(rows()).toHaveLength(6)
    expect(elsewhere()).toBeNull()
  })

  it('only this scenario with nothing of its own: what other scenarios have dealt with is still said', async () => {
    const { ib } = await view([item(5, 'ended', { scenario: 'other' }), item(4, 'withdrawn', { scenario: 'third' })])
    ib.onlyHere = true
    await nextTick()
    expect(rows()).toHaveLength(0)
    const line = document.querySelector<HTMLElement>('[data-a="elsewhere"]')!
    expect(line.querySelector('span')!.textContent).toBe('2 more in other scenarios')
    line.querySelector<HTMLElement>('[data-a="show-all"]')!.click()
    await flushPromises()
    expect(rows()).toHaveLength(2)
  })

  it('the hint row copies a command, and says what to type when the host keeps the clipboard', async () => {
    const { toasts } = await view([item(7, 'new')])
    const write = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: write }, configurable: true })
    document.querySelector<HTMLElement>('[data-cmd="once"]')!.click()
    await flushPromises()
    expect(write).toHaveBeenCalledWith('/plm-inbox')
    expect(toasts.latest!.text).toBe('Copied /plm-inbox')
    write.mockRejectedValueOnce(new Error('denied'))
    document.querySelector<HTMLElement>('[data-cmd="watch"]')!.click()
    await flushPromises()
    expect(toasts.latest!.text).toBe("Could not copy: type /plm-inbox watch in the agent's chat in VS Code")
  })

  it('while the agent listens the hint row says so instead', async () => {
    await view([item(7, 'new')], true)
    expect(document.querySelector('[data-listen]')?.textContent).toContain('The agent is listening')
    expect(document.querySelector('[data-cmd]')).toBeNull()
  })

  it('the agent listening is said with nothing waiting too, on top, also of an empty inbox', async () => {
    const { ib } = await view([item(5, 'drafted'), item(4, 'ended')], true)
    const said = document.querySelector('[data-listen]')!
    expect(said.textContent).toContain('The agent is listening')
    expect(said.compareDocumentPosition(rows()[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // it stops: with nothing waiting there is nothing to tell the agent to do
    ib.listening = false
    await flushPromises()
    expect(document.querySelector('.ib-hint:not(.ibr-leave-active)')).toBeNull()
    for (const w of mounted.splice(0)) w.unmount()
    await view([], true)
    expect(document.querySelector('[data-listen]')).not.toBeNull()
  })

  it('arrows move along the rows, Enter opens one, and back the focus is on its row', async () => {
    const { ib } = await view([item(7, 'new'), item(5, 'read'), item(4, 'ended')])
    rows()[0].focus()
    key(rows()[0], 'ArrowDown')
    expect(document.activeElement).toBe(rows()[1])
    key(rows()[1], 'Enter')
    await nextTick()
    expect([ib.view, ib.openId]).toEqual(['item', 5])
    ib.back()
    await nextTick()
    await nextTick()
    expect(document.activeElement).toBe(rows()[1])
  })

  it('撤回 only on a waiting item, 復原 only on a withdrawn one not replaced', async () => {
    const { ib } = await view([item(7, 'new'), item(6, 'withdrawn', { replaced_by: 7 }), item(5, 'withdrawn'), item(4, 'ended')])
    const at = async (id: number) => {
      ib.show(id)
      await nextTick()
      return foot()
    }
    expect(await at(7)).toEqual(['rewrite', 'withdraw-item'])
    expect(await at(6)).toEqual(['rewrite'])
    expect(await at(5)).toEqual(['rewrite', 'restore'])
    expect(await at(4)).toEqual(['rewrite'])
  })

  it('審閱草稿 opens the draft in the review and folds the composer', async () => {
    const { ib } = await view([item(8, 'drafted', { made: 'draft/2', made_in: 'toy', made_kept: true })])
    const enter = vi.spyOn(useReview(), 'enter').mockResolvedValue()
    useAgent().open = true
    ib.show(8)
    await nextTick()
    document.querySelector<HTMLElement>('[data-a="review"]')!.click()
    expect(enter).toHaveBeenCalledWith(2)
    expect(useAgent().open).toBe(false)
  })

  it('the item shows its words with chips and the pictures that came with it', async () => {
    const { ib } = await view([item(3, 'read', { note: 'see @image1 there', pics: [1] })])
    ib.show(3)
    await nextTick()
    expect(document.querySelector('.ib-tok')?.textContent).toBe('@image1')
    expect(document.querySelector<HTMLImageElement>('.ib-pics img')?.getAttribute('src')).toBe('/api/inbox/3/pics/1')
  })
})

describe('the composer with its inbox', () => {
  async function composer(items: InboxItem[]) {
    const s = setup(items)
    vi.spyOn(api, 'handoff').mockResolvedValue({ id: 3 })
    const w = mount(AgentComposer, { attachTo: document.body, global: { plugins: [s.pinia, i18n, PrimeVue] } })
    mounted.push(w)
    await flushPromises()
    return s
  }
  const box = () => document.querySelector<HTMLElement>('.ag')

  it('the inbox button counts what waits, and Esc steps back one layer at a time', async () => {
    const { ib } = await composer([item(7, 'new'), item(5, 'read'), item(4, 'ended')])
    useAgent().open = true
    await flushPromises()
    expect(box()!.querySelector('[data-wait]')?.textContent).toBe('2')
    box()!.querySelector<HTMLElement>('[data-a="inbox"]')!.click()
    await flushPromises()
    expect(ib.view).toBe('list')
    expect(box()!.querySelector('.ag-h')?.textContent).toContain('Agent inbox')
    rows()[0].click()
    await nextTick()
    expect(box()!.querySelector('.ag-h')?.textContent).toContain('#7 · Handoff')
    await flushPromises()
    // the open item has the focus (the row it came from is gone)
    expect(document.activeElement?.classList.contains('ib-item')).toBe(true)
    key(document.activeElement!, 'Escape')
    expect(ib.view).toBe('list')
    key(box()!, 'Escape')
    expect(ib.view).toBe('compose')
    expect(useAgent().open).toBe(true)
    key(box()!, 'Escape')
    expect(useAgent().open).toBe(false)
  })

  async function rewriting(state: InboxItem['state']) {
    const s = await composer([item(3, state, { note: 'old words' })])
    vi.spyOn(api, 'handoff').mockImplementation(async (b) => (b.rewrites === 3 && state === 'new' ? { id: 9, replaces: 3 } : { id: 9 }))
    vi.spyOn(api, 'undoSend').mockResolvedValue({ ok: true })
    const agent = useAgent()
    agent.text = 'my own words'
    agent.open = true
    await flushPromises()
    s.ib.show(3)
    await nextTick()
    document.querySelector<HTMLElement>('[data-a="rewrite"]')!.click()
    await flushPromises()
    return { ...s, agent }
  }
  const tipOf = async (el: HTMLElement) => {
    el.dispatchEvent(new Event('focus'))
    el.focus()
    await flushPromises()
    await new Promise((r) => setTimeout(r, 400))
    return document.querySelector('[role="tooltip"]')?.textContent ?? ''
  }

  it('a rewrite of a waiting item says it replaces it, and the words set aside come back after the send', async () => {
    const { ib, agent, toasts } = await rewriting('new')
    expect(ib.view).toBe('compose')
    expect(agent.text).toBe('old words')
    const title = box()!.querySelector('[data-editing]')
    expect(title?.textContent).toBe('Rewriting #3')
    expect(box()!.querySelector('[data-a="back"]')).not.toBeNull()
    expect(await tipOf(box()!.querySelector<HTMLElement>('[data-a="send"]')!)).toBe('Sends a new one in place of #3')
    agent.text = 'better words'
    await nextTick()
    box()!.querySelector<HTMLElement>('[data-a="send"]')!.click()
    await flushPromises()
    expect(api.handoff).toHaveBeenCalledWith(expect.objectContaining({ rewrites: 3 }))
    expect(toasts.latest!.text).toBe('Handed to the agent, in place of #3')
    expect(ib.rewriting).toBeNull()
    expect(agent.text).toBe('my own words')
  })

  it('a rewrite of an ended item sends the usual way', async () => {
    const { agent, toasts } = await rewriting('ended')
    expect(await tipOf(box()!.querySelector<HTMLElement>('[data-a="send"]')!)).not.toContain('in place of')
    agent.text = 'again'
    await nextTick()
    box()!.querySelector<HTMLElement>('[data-a="send"]')!.click()
    await flushPromises()
    expect(api.handoff).toHaveBeenCalledWith(expect.objectContaining({ rewrites: 3 }))
    expect(toasts.latest!.text).toBe(i18n.global.t('ag.sent'))
  })

  it('← sends nothing, back on the item; the toast\'s undo reopens the rewrite as typed', async () => {
    const { ib, agent, toasts } = await rewriting('read')
    agent.text = 'half typed'
    await nextTick()
    box()!.querySelector<HTMLElement>('[data-a="back"]')!.click()
    await flushPromises()
    expect([ib.view, ib.openId, ib.rewriting]).toEqual(['item', 3, null])
    expect(agent.text).toBe('my own words')
    expect(api.handoff).not.toHaveBeenCalled()
    const toast = toasts.latest!
    expect(toast.text).toBe('#3 not sent again')
    toasts.act(toast.n)
    await flushPromises()
    expect([ib.view, ib.rewriting?.id, agent.text]).toEqual(['compose', 3, 'half typed'])
    key(box()!, 'Escape')
    await flushPromises()
    expect([ib.view, agent.text, agent.open]).toEqual(['item', 'my own words', true])
  })

  it('× keeps the rewrite, and opening again shows it', async () => {
    const { ib, agent } = await rewriting('new')
    box()!.querySelector<HTMLElement>('[data-a="close"]')!.click()
    await nextTick()
    expect(agent.open).toBe(false)
    agent.open = true
    await flushPromises()
    expect(ib.rewriting?.id).toBe(3)
    expect(box()!.querySelector('[data-editing]')?.textContent).toBe('Rewriting #3')
    expect(agent.text).toBe('old words')
  })

  it('opening again shows the words', async () => {
    const { ib } = await composer([item(7, 'new')])
    useAgent().open = true
    await flushPromises()
    ib.view = 'list'
    useAgent().open = false
    await nextTick()
    useAgent().open = true
    await nextTick()
    expect(ib.view).toBe('compose')
  })

  it('the filter button shows with the list only, pressed while on, and the inbox count stays every scenario\'s', async () => {
    const { ib } = await composer([item(7, 'new'), item(6, 'new', { scenario: 'other' }), item(5, 'read', { scenario: null })])
    useAgent().open = true
    await flushPromises()
    const here = () => box()!.querySelector<HTMLElement>('[data-a="inbox-here"]')
    expect(here()).toBeNull()
    box()!.querySelector<HTMLElement>('[data-a="inbox"]')!.click()
    await flushPromises()
    const btns = [...box()!.querySelectorAll<HTMLElement>('.ag-h [data-a]')].map((b) => b.dataset.a)
    expect(btns.slice(-3)).toEqual(['inbox', 'inbox-here', 'close'])
    expect(here()!.classList).toContain('ag-inbox')
    expect(here()!.getAttribute('aria-pressed')).toBe('false')
    await flushPromises()
    await new Promise((r) => setTimeout(r, 300))
    expect(await tipOf(here()!)).toBe('Only toy')
    here()!.click()
    await nextTick()
    expect(ib.onlyHere).toBe(true)
    expect(here()!.getAttribute('aria-pressed')).toBe('true')
    expect(rows().map((r) => r.dataset.item)).toEqual(['7', '5'])
    expect(await tipOf(here()!)).toBe('Show every scenario')
    ib.view = 'compose'
    await flushPromises()
    expect(box()!.querySelector('[data-wait]')?.textContent).toBe('3')
  })
})
