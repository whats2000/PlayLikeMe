import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { outsideTaken } from '../testing/keys'
import toy from '../api/__fixtures__/toy-run.json'
import { api } from '../api/client'
import type { DraftChange, DraftChanges, UiRun } from '../api/contract'
import { handleEscape, register } from '../domain/escStack'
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
  against: { ref: 'live', version: 1 }, base_version: 1, stale: false, conflict: null, places: ['menu', 'list'], verify: null,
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
  vi.spyOn(api, 'verify').mockResolvedValue({})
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

  it('a click on a cell goes to its change and lights it, the ones skipped stay unseen', async () => {
    const { w, review } = await make()
    const cells = w.findAll('.rvb-cell')
    expect(cells.map((c) => c.attributes('aria-label'))).toEqual(['Change 1/2 · menu', 'Change 2/2 · list'])
    await cells[1].trigger('click')
    expect(review.at).toBe(1)
    expect(w.findAll('.rvb-cell').map((c) => [c.classes('on'), c.classes('cur')])).toEqual([[false, false], [true, true]])
    expect(w.find('[data-a="pos"]').text()).toBe('2/2')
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

  it('F7 still moves though something outside the page marked it handled', async () => {
    const { review } = await make()
    window.dispatchEvent(outsideTaken('F7'))
    expect(review.at).toBe(0)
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

  it('a draft made from an older version has no warning', async () => {
    vi.mocked(api.draftChanges).mockResolvedValue({ ...doc, stale: true })
    const { w } = await make()
    await flushPromises()
    expect(w.find('[data-a="conflict"]').exists()).toBe(false)
    expect(goLive(w).attributes('disabled')).toBeUndefined()
  })

  it('a draft in conflict adds a warning row under the bar and cannot go live, but can be sent back', async () => {
    vi.mocked(api.draftChanges).mockResolvedValue({ ...doc, stale: true, conflict: { files: ['toy.yaml'], text: 'x' } })
    const { w } = await make()
    await flushPromises()
    expect(w.find('.rvb-w').classes()).toContain('conflict')
    expect(w.find('[data-a="conflict"]').text()).toBe('Conflicts with the live version, so it cannot go live. Ask the agent to redo it.')
    expect(goLive(w).attributes('disabled')).toBeDefined()
    expect(w.find('[data-a="reject"]').attributes('disabled')).toBeUndefined()
  })

  it('the pressed go-live spins and says so until done; a failed one leaves the author reviewing', async () => {
    let fail: (e: Error) => void = () => {}
    vi.mocked(api.goLive).mockImplementationOnce(() => new Promise((_r, j) => (fail = j)))
    const { w, review } = await make()
    review.next()
    await goLive(w).trigger('click')
    await flushPromises()
    expect(goLive(w).text()).toBe('Going live…')
    expect(goLive(w).attributes('aria-busy')).toBe('true')
    expect(goLive(w).find('.ls-ring').exists()).toBe(true)
    expect(w.find('[data-a="reject"]').attributes('disabled')).toBeDefined()
    fail(new Error('refused'))
    await flushPromises()
    expect(review.active).toBe(true)
    expect(review.at).toBe(0)
    expect(goLive(w).text()).toBe('Go live')
  })

  it('F7 yields while a floating box has the focus or marking is on, not while one only floats open', async () => {
    const { review } = await make()
    const box = document.createElement('div')
    box.className = 'p-popover'
    const item = document.createElement('button')
    box.append(item)
    document.body.append(box)
    item.focus()
    const e = new KeyboardEvent('keydown', { key: 'F7', cancelable: true })
    window.dispatchEvent(e)
    expect(review.at).toBe(-1)
    // the browser's caret prompt is still kept away
    expect(e.defaultPrevented).toBe(true)
    box.remove()
    // the agent's composer holding words stays open while the author works elsewhere
    const off = register('popover', () => true, () => {})
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F7' }))
    expect(review.at).toBe(0)
    off()
    const offM = register('marking', () => true, () => {})
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F7' }))
    expect(review.at).toBe(0)
    offM()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F7' }))
    expect(review.at).toBe(1)
  })
})

describe('ReviewBar: sending back asks why first', () => {
  it('the trash opens a line under the bar with the caret in it; once it is closed, the next Esc leaves the review', async () => {
    vi.spyOn(api, 'reject').mockResolvedValue({ ok: true })
    const { w, review } = await make()
    await flushPromises()
    const trash = w.find('[data-a="reject"]')
    await trash.trigger('click')
    await flushPromises()
    expect(w.find('.rvb-w').classes()).toContain('ask')
    expect(trash.attributes('aria-expanded')).toBe('true')
    expect(document.activeElement).toBe(w.find('.rvb-why').element)
    // Esc in the line is the line's
    await w.find('.rvb-why').trigger('keydown', { key: 'Escape' })
    await flushPromises()
    expect(handleEscape()).toBe(true)   // the field no longer has the focus: Esc now leaves the review
    expect(review.active).toBe(false)
    expect(api.reject).not.toHaveBeenCalled()
  })

  it('Esc in the line closes only the line and puts the keyboard on the trash', async () => {
    const { w, review } = await make()
    await flushPromises()
    await w.find('[data-a="reject"]').trigger('click')
    await flushPromises()
    await w.find('.rvb-why').trigger('keydown', { key: 'Escape' })
    await flushPromises()
    expect(w.find('.rvb-w').classes()).not.toContain('ask')
    expect(document.activeElement).toBe(w.find('[data-a="reject"]').element)
    expect(review.active).toBe(true)
  })

  it('Enter sends the draft back with the reason; a conflict row stays in view above the line', async () => {
    vi.mocked(api.draftChanges).mockResolvedValue({ ...doc, conflict: { files: ['toy.yaml'], text: 'x' } })
    vi.spyOn(api, 'reject').mockResolvedValue({ ok: true })
    const { w } = await make()
    await flushPromises()
    await w.find('[data-a="reject"]').trigger('click')
    await flushPromises()
    const kids = [...w.find('.rvb-w').element.children].map((e) => e.className)
    expect(kids.indexOf('rvb-conflict')).toBeLessThan(kids.indexOf('rvb-ask'))
    expect(w.find('.rvb-w').classes()).toEqual(expect.arrayContaining(['ask', 'conflict']))
    await w.find('.rvb-why').setValue('wrong button')
    await w.find('.rvb-why').trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(vi.mocked(api.reject).mock.calls[0]).toEqual(['toy', 1, 'wrong button'])
    expect(w.find('.rvb-w').classes()).not.toContain('ask')
  })
})
