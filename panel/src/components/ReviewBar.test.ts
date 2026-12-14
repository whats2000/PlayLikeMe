import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import { api } from '../api/client'
import type { DraftChange, DraftChanges, UiRun } from '../api/contract'
import { handleEscape } from '../domain/escStack'
import { i18n } from '../i18n'
import { useConnection } from '../stores/connection'
import { useReview } from '../stores/review'
import { useRun } from '../stores/run'
import { useVersions } from '../stores/versions'
import ReviewBar from './ReviewBar.vue'

function ch(n: number, state: string): DraftChange {
  return {
    n, kind: 'changed', scope: 'state', lane: 'state', state, event: null, node: null, path: '', place: state, fields: [],
    summary: { key: '', args: {}, text: '', consequence: null }, raw: { path: '', lines: [], truncated: false },
    files: [], uses: [], glyph: '', hits: null,
  }
}
const doc: DraftChanges = {
  draft: 1, ref: 'draft/1', author: { kind: 'agent', name: '' }, state: 'pending', title: 'raise the bar', why: null,
  against: { ref: 'live', version: 1 }, base_version: 1, stale: false, places: ['menu', 'list'], verify: null,
  unattributed: [], changes: [ch(1, 'menu'), ch(2, 'list')],
}

const mounted: { unmount(): void }[] = []
async function make() {
  const pinia = createPinia()
  setActivePinia(pinia)
  useRun().doc = structuredClone(toy) as unknown as UiRun
  const conn = useConnection()
  conn.state = 'online'
  const review = useReview()
  await review.enter(1)
  const w = mount(ReviewBar, { attachTo: document.body, global: { plugins: [pinia, i18n, PrimeVue] } })
  mounted.push(w)
  return { w, review, conn, versions: useVersions() }
}
const goLive = (w: Awaited<ReturnType<typeof make>>['w']) => w.find('[data-a="go-live"]')

beforeEach(() => {
  i18n.global.locale.value = 'en'
  vi.spyOn(api, 'draftChanges').mockResolvedValue(doc)
  vi.spyOn(api, 'drafts').mockResolvedValue([])
  vi.spyOn(api, 'versions').mockResolvedValue([])
  vi.spyOn(api, 'goLive').mockResolvedValue({ live: 2, going_live: null, pinned: null })
})
afterEach(() => {
  for (const w of mounted.splice(0)) w.unmount()
  useReview().leave()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('ReviewBar', () => {
  it('shows where the review is: the draft, n/N and a cell per change lit once seen', async () => {
    const { w, review } = await make()
    expect(w.text()).toContain('Review draft 1')
    expect(w.find('[data-a="pos"]').text()).toBe('2 changes')
    review.next()
    await flushPromises()
    expect(w.find('[data-a="pos"]').text()).toBe('1/2')
    expect(w.findAll('.rvb-cell').map((c) => c.classes('on'))).toEqual([true, false])
    expect(w.find('.rvb-seen').text()).toBe('Seen 1/2')
  })

  it('go-live button is accent only when all seen, and always clickable', async () => {
    const { w, review } = await make()
    expect(goLive(w).classes()).not.toContain('rvb-accent')
    expect(goLive(w).attributes('disabled')).toBeUndefined()
    review.next()
    await flushPromises()
    expect(goLive(w).classes()).not.toContain('rvb-accent')
    review.next()
    await flushPromises()
    expect(goLive(w).classes()).toContain('rvb-accent')
  })

  it('going live from the bar ends the review and sends the draft once', async () => {
    const { w, review } = await make()
    await goLive(w).trigger('click')
    await flushPromises()
    expect(review.active).toBe(false)
    expect(vi.mocked(api.goLive).mock.calls).toEqual([['toy', { ref: 'draft/1' }]])
  })

  it('▴ ▾ move through the changes', async () => {
    const { w, review } = await make()
    await w.find('[data-a="next"]').trigger('click')
    expect(review.at).toBe(0)
    await w.find('[data-a="prev"]').trigger('click')
    expect(review.at).toBe(1)
  })

  it('F7 and Shift+F7 move through the changes from anywhere', async () => {
    const { review } = await make()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F7' }))
    expect(review.at).toBe(0)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F7', shiftKey: true }))
    expect(review.at).toBe(1)
    // ← → stay the timeline's
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
    expect(review.at).toBe(1)
  })

  it('offline: review still reads, going live and sending back are disabled with the reason', async () => {
    const { w, conn } = await make()
    conn.state = 'offline'
    await flushPromises()
    expect(goLive(w).attributes('disabled')).toBeDefined()
    expect(w.find('[data-a="reject"]').attributes('disabled')).toBeDefined()
    expect(w.find('[data-a="next"]').attributes('disabled')).toBeUndefined()
  })

  it('Esc leaves the review and hands the keyboard back to the version chip', async () => {
    const chip = document.createElement('button')
    chip.setAttribute('data-version-chip', '')
    document.body.appendChild(chip)
    const { review } = await make()
    await flushPromises()
    expect(handleEscape()).toBe(true)
    await flushPromises()
    expect(review.active).toBe(false)
    expect(document.activeElement).toBe(chip)
  })

  it('one change reads in the singular', async () => {
    vi.mocked(api.draftChanges).mockResolvedValue({ ...doc, changes: [ch(1, 'menu')] })
    const { w } = await make()
    expect(w.find('[data-a="pos"]').text()).toBe('1 change')
  })

  it('while an action is in flight, going live and sending back wait for it', async () => {
    const { w, versions } = await make()
    versions.busy = true
    await flushPromises()
    expect(goLive(w).attributes('disabled')).toBeDefined()
    expect(w.find('[data-a="reject"]').attributes('disabled')).toBeDefined()
    expect(w.find('[data-a="next"]').attributes('disabled')).toBeUndefined()
  })
})
