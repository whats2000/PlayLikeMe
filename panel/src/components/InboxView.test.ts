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
    await nextTick()
    expect(ib.view).toBe('list')
    expect(box()!.querySelector('.ag-h')?.textContent).toContain('Agent inbox')
    rows()[0].click()
    await nextTick()
    expect(box()!.querySelector('.ag-h')?.textContent).toContain('#7 · Handoff')
    key(document.activeElement ?? box()!, 'Escape')
    expect(ib.view).toBe('list')
    key(box()!, 'Escape')
    expect(ib.view).toBe('compose')
    expect(useAgent().open).toBe(true)
    key(box()!, 'Escape')
    expect(useAgent().open).toBe(false)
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
})
