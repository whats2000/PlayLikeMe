import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import { api } from '../api/client'
import type { DraftChange, DraftChanges, DraftSummary, LiveState, UiRun } from '../api/contract'
import { handleEscape } from '../domain/escStack'
import { i18n } from '../i18n'
import { useCanvas } from './canvas'
import { useLayout } from './layout'
import { useReview } from './review'
import { useRun } from './run'
import { useSelection } from './selection'
import { useConnection } from './connection'
import { useToasts } from './toasts'
import { useVersions } from './versions'

function ch(p: Partial<DraftChange>): DraftChange {
  return {
    n: 1, kind: 'changed', scope: 'node', lane: 'state', state: null, event: null, node: null, path: '', place: '',
    fields: [], summary: { key: '', args: {}, text: '', consequence: null }, raw: { path: '', lines: [], truncated: false },
    files: [], uses: [], glyph: '', hits: null, ...p,
  }
}
const identify = ch({ n: 1, state: 'menu', node: { list: 'identify', index: 0, type: 'core.match', as: null }, place: 'menu · recognition' })
const action = ch({ n: 2, state: 'list', event: 'pick_row_0', node: { list: 'actions', index: 0, type: 'core.click', as: null } })
const setting = ch({ n: 3, scope: 'scenario', lane: null, place: 'scenario' })

function doc(changes: DraftChange[]): DraftChanges {
  return {
    draft: 1, ref: 'draft/1', author: { kind: 'agent', name: '' }, state: 'pending', title: 'raise the bar', why: null,
    against: { ref: 'live', version: 1 }, base_version: 1, stale: false, places: ['menu'],
    verify: { checked: 3, identified: 3, changed: 0, proven: true, why_not: null }, unattributed: [], changes,
  }
}

const summary = (n: number, state: DraftSummary['state'] = 'pending'): DraftSummary => ({
  n, ref: `draft/${n}`, author: { kind: 'agent', name: '' }, reason: 'r', incident: null, base_version: 1, state, verify: null, reject: null,
})

function setup(changes: DraftChange[] = [identify, action, setting], over: Partial<DraftChanges> = {}, waiting = [summary(1), summary(2)]) {
  setActivePinia(createPinia())
  const run = useRun()
  run.doc = structuredClone(toy) as unknown as UiRun
  const asked: string[] = []
  const daemon = { drafts: waiting, verified: 0 }
  vi.spyOn(api, 'draftChanges').mockImplementation(async (id, n, lang) => {
    asked.push(`${id} ${n} ${lang}`)
    return { ...doc(changes), draft: n, ...over }
  })
  vi.spyOn(api, 'drafts').mockImplementation(async () => daemon.drafts)
  vi.spyOn(api, 'versions').mockResolvedValue([])
  vi.spyOn(api, 'verify').mockImplementation(async () => {
    daemon.verified++
    return {}
  })
  const conn = useConnection()
  conn.state = 'online'
  return { asked, run, daemon, conn, review: useReview(), versions: useVersions(), canvas: useCanvas(), sel: useSelection(), layout: useLayout(), toasts: useToasts() }
}

beforeEach(() => {
  i18n.global.locale.value = 'en'
  localStorage.clear()
})
afterEach(() => {
  useReview().leave()
  sessionStorage.clear()
  vi.restoreAllMocks()
})

describe('review store', () => {
  it('enter reads the changes in the panel language and opens the inspector before the first change', async () => {
    const { review, asked, layout } = setup()
    layout.inspectorOpen = false
    await review.enter(1)
    expect(asked).toEqual(['toy 1 en'])
    expect(review.active).toBe(true)
    expect(review.draft?.title).toBe('raise the bar')
    expect(review.changes).toHaveLength(3)
    expect(review.at).toBe(-1)
    expect(review.seen.size).toBe(0)
    expect(layout.inspectorOpen).toBe(true)
    expect(review.nav?.kind).toBe('fit')
  })

  it('each move goes to the level of the change, selects it, and counts it seen', async () => {
    const { review, canvas, sel } = setup()
    await review.enter(1)
    review.next()
    expect(review.at).toBe(0)
    expect(canvas.level).toEqual({ kind: 'states' })
    expect(sel.items).toEqual([{ kind: 'state', id: 'menu' }])
    expect(review.nav).toMatchObject({ kind: 'focus', ref: { kind: 'state', id: 'menu' } })
    review.next()
    expect(canvas.level).toEqual({ kind: 'state', id: 'list' })
    expect(sel.items).toEqual([{ kind: 'node', state: 'list', event: 'pick_row_0', list: 'actions', index: 0 }])
    // a scenario setting has no node: the level stays, and nothing is selected
    review.next()
    expect(review.at).toBe(2)
    expect(canvas.level).toEqual({ kind: 'state', id: 'list' })
    expect(sel.items).toEqual([])
    expect(review.nav).toMatchObject({ kind: 'focus', ref: null })
    expect([...review.seen].sort()).toEqual([0, 1, 2])
    expect(review.corner).toEqual([2])
  })

  it('next wraps with a notice', async () => {
    const { review, toasts } = setup()
    await review.enter(1)
    review.next()
    review.next()
    review.next()
    expect(toasts.latest).toBeNull()
    review.next()
    expect(review.at).toBe(0)
    expect(toasts.latest?.text).toBe('Past the last change: back to the first')
    review.prev()
    expect(review.at).toBe(2)
    expect(toasts.latest?.text).toBe('Before the first change: on to the last')
  })

  it('a draft of one change says so instead of moving', async () => {
    const { review, toasts } = setup([identify])
    await review.enter(1)
    review.prev()
    expect(review.at).toBe(0)
    review.next()
    expect(review.at).toBe(0)
    expect(toasts.latest?.text).toBe('This is the only change')
  })

  it('leave restores level, views, selection and inspector', async () => {
    const { review, canvas, sel, layout } = setup()
    canvas.level = { kind: 'state', id: 'result' }
    canvas.saveView({ kind: 'states' }, { offset: [10, 20], scale: 0.5 })
    canvas.saveView({ kind: 'state', id: 'result' }, { offset: [-3, 4], scale: 1.2 })
    const picked = [{ kind: 'event', state: 'result', id: 'ok' } as const]
    sel.set([...picked], picked[0])
    layout.inspectorOpen = false
    const views = JSON.parse(JSON.stringify(canvas.views))

    await review.enter(1)
    review.next()
    review.next()
    canvas.saveView({ kind: 'states' }, { offset: [0, 0], scale: 2 })
    canvas.saveView({ kind: 'state', id: 'list' }, { offset: [5, 5], scale: 1 })
    review.leave()

    expect(review.active).toBe(false)
    expect(canvas.level).toEqual({ kind: 'state', id: 'result' })
    expect({ ...canvas.views }).toEqual(views)
    expect(sel.items).toEqual(picked)
    expect(sel.primary).toEqual(picked[0])
    expect(layout.inspectorOpen).toBe(false)
    expect(review.nav).toMatchObject({ kind: 'restore', level: { kind: 'state', id: 'result' }, items: picked })
  })

  it('review is an Esc layer: Esc leaves it', async () => {
    const { review } = setup()
    await review.enter(1)
    expect(handleEscape()).toBe(true)
    expect(review.active).toBe(false)
  })

  it('a second draft keeps the place to come back to', async () => {
    const { review, canvas } = setup()
    canvas.level = { kind: 'state', id: 'result' }
    await review.enter(1)
    review.next()
    await review.enter(2)
    expect(review.at).toBe(-1)
    expect(review.seen.size).toBe(0)
    review.leave()
    expect(canvas.level).toEqual({ kind: 'state', id: 'result' })
  })

  it('entering the draft already under review keeps where the review is', async () => {
    const { review, asked } = setup()
    await review.enter(1)
    review.next()
    review.next()
    await review.enter(1)
    expect(asked).toEqual(['toy 1 en'])
    expect(review.at).toBe(1)
    expect([...review.seen]).toEqual([0, 1])
  })

  it('a mark tip names the draft, how many changes are here, each before → after, and where a click goes', async () => {
    const bar = { ...identify, fields: [{ name: 'threshold', label: 'Bar', before: 0.8, after: 0.9 }] }
    const { review } = setup([bar, action, setting])
    await review.enter(1)
    const r = { kind: 'state', id: 'menu' } as const
    expect(review.tipFor(r)).toBe('Draft 1 changes 1 thing here:\n· Bar: 0.8 → 0.9\nClick to go there')
    expect(review.tipFor({ kind: 'state', id: 'nowhere' })).toBe('')
  })

  it('on level 2 an event marks only its own changes; its node marks the node change', async () => {
    const { review } = setup()
    await review.enter(1)
    const ev = { kind: 'event', state: 'list', id: 'pick_row_0' } as const
    expect(review.marksOn(ev)).toEqual([1])
    expect(review.marksOn(ev, true)).toEqual([])
    expect(review.markFor(ev, true)).toBeNull()
    expect(review.tipFor(ev, true)).toBe('')
    expect(review.marksOn({ kind: 'node', state: 'list', event: 'pick_row_0', list: 'actions', index: 0 }, true)).toEqual([1])
  })

  it('marks: what carries a change, and the change shown now', async () => {
    const { review } = setup()
    expect(review.markFor({ kind: 'state', id: 'menu' })).toBeNull()
    await review.enter(1)
    expect(review.markFor({ kind: 'state', id: 'menu' })).toBe('changed')
    expect(review.markFor({ kind: 'state', id: 'result' })).toBeNull()
    expect(review.markFor({ kind: 'event', state: 'list', id: 'pick_row_0' })).toBe('changed')
    expect(review.marksOn({ kind: 'state', id: 'list' })).toEqual([1])
  })

  it('a change of language reads the changes again in it, keeping the place', async () => {
    const { review, asked } = setup()
    await review.enter(1)
    review.next()
    i18n.global.locale.value = 'zh-TW'
    await vi.waitFor(() => expect(asked).toEqual(['toy 1 en', 'toy 1 zh-TW']))
    expect(review.at).toBe(0)
  })

  it('a draft never verified is verified on entering, and the result shows in place', async () => {
    const { review, daemon } = setup(undefined, { verify: null })
    vi.mocked(api.draftChanges).mockImplementation(async (_id, n) => ({ ...doc([identify]), draft: n, verify: daemon.verified ? doc([]).verify : null }))
    await review.enter(1)
    await vi.waitFor(() => expect(review.draft?.verify?.checked).toBe(3))
    expect(daemon.verified).toBe(1)
  })

  it('a reviewed draft that leaves the waiting list elsewhere ends the review with a word', async () => {
    const { review, versions, daemon, toasts } = setup()
    await versions.refresh()
    await review.enter(1)
    daemon.drafts = [summary(2)]
    await versions.refresh()
    await vi.waitFor(() => expect(review.active).toBe(false))
    expect(toasts.latest?.text).toBe('This draft is no longer waiting; the review ended')
  })

  it('going live from the review keeps the review until it is done; a failure leaves it reviewing', async () => {
    const { review, versions, daemon, toasts } = setup()
    await versions.refresh()
    await review.enter(1)
    review.next()
    vi.spyOn(api, 'goLive').mockRejectedValueOnce(new Error('refused'))
    await review.decide('live')
    expect(review.active).toBe(true)
    expect(review.at).toBe(0)
    vi.mocked(api.goLive).mockImplementationOnce(async (): Promise<LiveState> => {
      daemon.drafts = [summary(2)]
      return { live: 2, going_live: null, pinned: null }
    })
    await review.decide('live')
    expect(review.active).toBe(false)
    // its own go-live is not news: no 'no longer waiting'
    expect(toasts.items.map((x) => x.text)).not.toContain('This draft is no longer waiting; the review ended')
  })

  it('a stale draft asks from the review bar before going live', async () => {
    const { review, versions } = setup(undefined, { stale: true, base_version: 1, against: { ref: 'live', version: 3 } })
    await versions.refresh()
    await review.enter(1)
    const p = review.decide('live')
    await vi.waitFor(() => expect(versions.ask).toMatchObject({ n: 1, where: 'bar' }))
    versions.answer(false)
    await p
    expect(review.active).toBe(true)
  })

  it('a reload puts the review back: the draft, the change shown, the seen ones and the place to go back to', async () => {
    const { review, canvas } = setup()
    canvas.level = { kind: 'state', id: 'result' }
    await review.enter(1)
    review.next()
    review.next()
    // the panel reloads: a fresh store reads what this tab kept
    const kept = sessionStorage.getItem('plm.review')
    expect(kept).not.toBeNull()
    sessionStorage.setItem('plm.review', kept!)
    const again = setup()
    await vi.waitFor(() => expect(again.review.number).toBe(1))
    expect(again.review.at).toBe(1)
    expect([...again.review.seen].sort()).toEqual([0, 1])
    again.review.leave()
    expect(again.canvas.level).toEqual({ kind: 'state', id: 'result' })
    expect(sessionStorage.getItem('plm.review')).toBeNull()
  })

  it('a kept review of a draft no longer waiting is dropped', async () => {
    const { review } = setup()
    await review.enter(1)
    const kept = sessionStorage.getItem('plm.review')!
    sessionStorage.setItem('plm.review', kept)
    const again = setup(undefined, {}, [])
    await vi.waitFor(() => expect(sessionStorage.getItem('plm.review')).toBeNull())
    expect(again.review.active).toBe(false)
  })

  it('a mark on removed things says removed; the corner names other changes apart from settings', async () => {
    const gone = ch({ n: 1, scope: 'event', kind: 'removed', state: 'list', event: 'pick_row_0' })
    const newState = ch({ n: 2, scope: 'state', kind: 'new', state: 'fresh' })
    const { review } = setup([gone, newState, setting])
    await review.enter(1)
    expect(review.markText({ kind: 'event', state: 'list', id: 'pick_row_0' })).toBe('Removed 1')
    expect(review.corner).toEqual([1, 2])
    expect(review.cornerText).toBe('Other changes · 2')
  })
})
