import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import { api } from '../api/client'
import type { DraftChanges, DraftSummary, UiRun, VersionEntry } from '../api/contract'
import { i18n } from '../i18n'
import { useConnection } from '../stores/connection'
import { useReview } from '../stores/review'
import { useRun } from '../stores/run'
import { useVersions } from '../stores/versions'
import VersionChip from './VersionChip.vue'
import { useAgent } from '../stores/agent'
import { useToasts } from '../stores/toasts'
import VersionsPopover from './VersionsPopover.vue'

const summary = (n: number, state: DraftSummary['state'] = 'pending'): DraftSummary => ({
  n, ref: `draft/${n}`, author: { kind: 'agent', name: '' }, reason: `draft ${n} reason`, incident: null, base_version: 1,
  state, verify: null, reject: null,
})
const ver = (n: number): VersionEntry => ({ n, author: { kind: 'author', name: '' }, reason: `version ${n}`, draft: null, at: null })
function changes(n: number, verify: DraftChanges['verify']): DraftChanges {
  return {
    draft: n, ref: `draft/${n}`, author: { kind: 'agent', name: '' }, state: 'pending', title: `raise bar ${n}`, why: 'too many misses',
    against: { ref: 'live', version: 2 }, base_version: 2, stale: false, conflict: null, places: ['menu', 'global', 'scenario'], verify, unattributed: [],
    changes: [],
  }
}

const mounted: { unmount(): void }[] = []
async function make(C: typeof VersionsPopover | typeof VersionChip = VersionsPopover, transitions = false) {
  const pinia = createPinia()
  setActivePinia(pinia)
  const run = useRun()
  const d = structuredClone(toy) as unknown as UiRun
  d.versions.live = 2
  d.versions.history = [ver(1), ver(2)]
  run.doc = d
  const conn = useConnection()
  conn.state = 'online'
  const versions = useVersions()
  await versions.refresh()
  // the popover says it is shown from its transition's enter hook: a test that needs that runs it
  const w = mount(C, { attachTo: document.body, global: { plugins: [pinia, i18n, PrimeVue], ...(transitions ? { stubs: { transition: false } } : {}) } })
  mounted.push(w)
  await flushPromises()
  return { w, versions, conn, review: useReview() }
}

beforeEach(() => {
  i18n.global.locale.value = 'en'
  vi.spyOn(api, 'drafts').mockResolvedValue([summary(1), summary(3), summary(2, 'rejected')])
  vi.spyOn(api, 'versions').mockResolvedValue([ver(1), ver(2)])
  vi.spyOn(api, 'draftChanges').mockImplementation(async (_id, n) =>
    changes(n, n === 3 ? { checked: 40, identified: 40, changed: 2, proven: true, why_not: null } : { checked: 12, identified: 11, changed: 0, proven: true, why_not: null }),
  )
  vi.spyOn(api, 'goLive').mockResolvedValue({ live: 3, going_live: null, pinned: null })
  vi.spyOn(api, 'reject').mockResolvedValue({ ok: true })
})
afterEach(() => {
  for (const w of mounted.splice(0)) w.unmount()
  useReview().leave()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('the versions list', () => {
  it('drafts come first, newest first, each with its title, places, check and three keys', async () => {
    const { w } = await make()
    const rows = w.findAll('.vp-draft')
    expect(rows.map((r) => r.find('.vp-dn').text())).toEqual(['Draft 3', 'Draft 1'])
    const first = rows[0]
    expect(first.find('.vp-title').text()).toBe('raise bar 3')
    expect(first.find('.vp-places').text()).toBe('3 changes: menu, Any time, Scenario settings')
    expect(first.find('.vp-check').text()).toBe('Recognised 40/40 screens · 2 decisions change')
    expect(first.find('.vp-check').classes()).toContain('chg')
    expect(rows[1].find('.vp-check').classes()).not.toContain('chg')
    expect(first.findAll('.vp-keys button').map((b) => b.attributes('data-a'))).toEqual(['review', 'go-live', 'reject'])
    expect(first.find('[data-a="go-live"]').classes()).toContain('vp-accent')
    // then the versions, newest first, the live one tagged
    expect(w.findAll('.vp-ver').map((r) => r.find('b').text())).toEqual(['v2', 'v1'])
    expect(w.find('.vp-ver').text()).toContain('Live')
    expect(w.findAll('.vp-ver')[1].find('[data-a="roll-back"]').exists()).toBe(true)
  })

  it('review closes the list and enters the review of that draft', async () => {
    const { w, review } = await make()
    await w.findAll('.vp-draft')[1].find('[data-a="review"]').trigger('click')
    await flushPromises()
    expect(w.emitted('done')).toHaveLength(1)
    expect(review.number).toBe(1)
  })

  it('go-live never confirms', async () => {
    const { w } = await make()
    await w.find('.vp-draft [data-a="go-live"]').trigger('click')
    await flushPromises()
    expect(vi.mocked(api.goLive).mock.calls).toEqual([['toy', { ref: 'draft/3' }]])
  })

  it('offline: go-live and send back are disabled with the reason', async () => {
    const { w, conn } = await make()
    conn.state = 'offline'
    await flushPromises()
    expect(w.find('.vp-off').text()).toBe('Offline: going live or sending back waits for the reconnect')
    expect(w.find('.vp-draft [data-a="go-live"]').attributes('disabled')).toBeDefined()
    expect(w.find('.vp-draft [data-a="reject"]').attributes('disabled')).toBeDefined()
    expect(w.find('.vp-draft [data-a="review"]').attributes('disabled')).toBeUndefined()
  })
})

describe('the versions list: drafts in conflict, verifying, work in flight', () => {
  it('a draft in conflict says so in its card and cannot go live; one only made earlier says nothing', async () => {
    vi.mocked(api.draftChanges).mockImplementation(async (_id, n) => ({ ...changes(n, null), stale: true, base_version: 1, conflict: n === 3 ? { files: ['toy.yaml'], text: 'x' } : null }))
    const { w } = await make()
    const [one, two] = w.findAll('.vp-draft')
    expect(one.find('.vp-conflict').text()).toBe('Conflicts with the live version, so it cannot go live. Ask the agent to redo it.')
    expect(one.find('[data-a="go-live"]').attributes('disabled')).toBeDefined()
    expect(one.find('[data-a="reject"]').attributes('disabled')).toBeUndefined()
    expect(two.find('.vp-conflict').exists()).toBe(false)
    expect(two.find('[data-a="go-live"]').attributes('disabled')).toBeUndefined()
  })

  it('a draft never verified has a verify button that shows it verifying', async () => {
    vi.mocked(api.draftChanges).mockImplementation(async (_id, n) => changes(n, null))
    let done: () => void = () => {}
    vi.spyOn(api, 'verify').mockImplementation(() => new Promise((r) => (done = () => r({}))))
    const { w } = await make()
    const card = () => w.findAll('.vp-draft')[0]
    expect(card().find('.vp-check').text()).toContain('Not verified yet')
    await card().find('[data-a="verify"]').trigger('click')
    await flushPromises()
    expect(api.verify).toHaveBeenCalledWith('toy', 3)
    expect(card().find('[data-a="verifying"]').text()).toBe('Verifying…')
    vi.mocked(api.draftChanges).mockImplementation(async (_id, n) => changes(n, { checked: 5, identified: 5, changed: 0, proven: false, why_not: 'two frames missing' }))
    done()
    await flushPromises()
    expect(card().find('.vp-check').text()).toBe('Recognised 5/5 screens · 0 decisions change')
  })

  it('the pressed go-live spins and says so, the others wait, and the list keeps its rows until the result shows', async () => {
    let answer: () => void = () => {}
    vi.mocked(api.goLive).mockImplementation(() => new Promise((r) => (answer = () => r({ live: 3, going_live: null, pinned: null }))))
    const { w } = await make()
    await w.findAll('.vp-draft')[0].find('[data-a="go-live"]').trigger('click')
    await flushPromises()
    const live = w.findAll('.vp-draft')[0].find('[data-a="go-live"]')
    expect(live.text()).toBe('Going live…')
    expect(live.attributes('aria-busy')).toBe('true')
    expect(w.findAll('.vp-draft')[1].find('[data-a="go-live"]').attributes('disabled')).toBeDefined()
    // the daemon has it live, the list moves only once the result is read
    vi.mocked(api.drafts).mockResolvedValue([summary(1), summary(3, 'live')])
    vi.mocked(api.versions).mockResolvedValue([ver(1), ver(2), ver(3)])
    expect(w.findAll('.vp-draft')).toHaveLength(2)
    answer()
    await flushPromises()
    expect(w.findAll('.vp-draft').map((r) => r.find('.vp-dn').text())).toEqual(['Draft 1'])
    expect(w.find('.vp-ver b').text()).toBe('v3')
  })

  it('a draft going live at a safe point stays with a tag; no drafts says so', async () => {
    vi.mocked(api.drafts).mockResolvedValue([summary(3, 'going_live')])
    const { w, versions } = await make()
    expect(w.find('[data-a="going"]').exists()).toBe(true)
    expect(w.find('.vp-draft [data-a="go-live"]').attributes('disabled')).toBeDefined()
    vi.mocked(api.drafts).mockResolvedValue([])
    await versions.refresh()
    await flushPromises()
    expect(w.find('.vp-empty').text()).toBe('No drafts waiting for you')
  })
})

describe('the version chip', () => {
  it('a rollback is not listed: the version it repeats shows live, with no button', async () => {
    vi.mocked(api.versions).mockResolvedValue([ver(1), ver(2), { ...ver(3), reason: 'rollback to v1', same_as: 1 }])
    const { w, versions } = await make()
    versions.refresh()
    useConnection().receive({ type: 'live', scenario: 'toy', live: 3, going_live: null, pinned: null })
    await flushPromises()
    const rows = w.findAll('.vp-ver')
    expect(rows.map((r) => r.find('b').text())).toEqual(['v2', 'v1'])
    expect(rows[1].find('.vp-tag').text()).toBe('Live')
    expect(rows[1].find('[data-a="roll-back"]').exists()).toBe(false)
    expect(rows[0].find('[data-a="roll-back"]').exists()).toBe(true)
  })

  it('a note cut short shows its full text in a tooltip, on hover and on keyboard focus', async () => {
    const long = 'raise the menu identify bar to 0.9 and wait longer before the list appears on a slow day'
    vi.mocked(api.versions).mockResolvedValue([ver(1), { ...ver(2), reason: long }])
    const { w } = await make()
    const note = w.findAll('.vp-ver')[0].find('.vp-vn')
    ;(note.element as HTMLElement).focus()
    await flushPromises()
    expect(document.activeElement).toBe(note.element)
    expect(document.querySelector('[role="tooltip"]')?.textContent).toContain(long)
    await note.trigger('blur')
    await note.trigger('mouseenter')
    await new Promise((r) => setTimeout(r, 800))
    expect(document.querySelector('[role="tooltip"]')?.textContent).toContain(long)
  })

  it('names the live version and counts the drafts waiting', async () => {
    const { w } = await make(VersionChip)
    const chip = w.find('[data-version-chip]')
    expect(chip.find('.vc-v').text()).toBe('v2')
    expect(chip.find('.vc-n').text()).toBe('2')
    expect(chip.attributes('aria-label')).toBe('Version v2, 2 drafts')
  })


  it('a version waiting to go live dashes the chip and its tip says so; a pinned one is named', async () => {
    const { w, conn, versions } = await make(VersionChip)
    conn.live = { ...conn.live, toy: { ...conn.live.toy, live: 2, going_live: 3, pinned: 1 } } as typeof conn.live
    await versions.refresh()
    await flushPromises()
    const chip = w.find('[data-version-chip]')
    expect(chip.classes()).toContain('wait')
    expect(chip.attributes('aria-label')).toContain('v3 goes live at the next step')
    expect(chip.attributes('aria-label')).toContain('v1 pinned')
  })

  it('the first version, imported, says so in words', async () => {
    vi.spyOn(api, 'versions').mockResolvedValue([{ ...ver(1), reason: 'imported' }, ver(2)])
    const { w } = await make()
    expect(w.findAll('.vp-ver .vp-vn').map((x) => x.text())).toContain('· imported from file')
  })

  it('opening the agent composer closes the versions list, and the list closes the composer', async () => {
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
    const { w } = await make(VersionChip, true)
    const agent = useAgent()
    agent.open = true
    await w.find('[data-version-chip]').trigger('click')
    await flushPromises()
    expect(w.find('[data-version-chip]').attributes('aria-expanded')).toBe('true')
    expect(agent.open).toBe(false)
    agent.open = true
    await flushPromises()
    expect(w.find('[data-version-chip]').attributes('aria-expanded')).toBe('false')
    vi.unstubAllGlobals()
  })
})

describe('sending back with a reason, and the archive', () => {
  const card = (w: Awaited<ReturnType<typeof make>>['w'], n: number) => w.find(`.vp-draft[data-n="${n}"]`)

  it('the trash opens the reason line with the caret in it; Esc closes it, sends nothing, and goes back to the trash', async () => {
    const { w } = await make()
    const trash = card(w, 3).find('[data-a="reject"]')
    expect(trash.attributes('aria-expanded')).toBe('false')
    expect(card(w, 3).find('.vp-ask').attributes('data-on')).toBeUndefined()
    await trash.trigger('click')
    await flushPromises()
    expect(trash.attributes('aria-expanded')).toBe('true')
    expect(card(w, 3).find('.vp-ask').attributes('data-on')).toBeDefined()
    expect(card(w, 1).find('.vp-ask').attributes('data-on')).toBeUndefined()
    const input = card(w, 3).find('.vp-why')
    expect(document.activeElement).toBe(input.element)
    expect(input.attributes('placeholder')).toBe('Why? (optional, the agent reads it)')
    await input.trigger('keydown', { key: 'Escape' })
    await flushPromises()
    expect(card(w, 3).find('.vp-ask').attributes('data-on')).toBeUndefined()
    expect(document.activeElement).toBe(trash.element)
    expect(api.reject).not.toHaveBeenCalled()
  })

  it('Enter sends it back with the reason (the store sends an empty one as it is)', async () => {
    const { w } = await make()
    await card(w, 3).find('[data-a="reject"]').trigger('click')
    await card(w, 3).find('.vp-why').setValue('  the button moved ')
    await card(w, 3).find('.vp-why').trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(vi.mocked(api.reject).mock.calls[0]).toEqual(['toy', 3, 'the button moved'])
  })

  it('the archive is one folded line under the drafts; open, it shows each card and why it is there', async () => {
    vi.mocked(api.drafts).mockResolvedValue([
      summary(1),
      { ...summary(2, 'rejected'), archived: true, archived_at: '2026-12-20T09:30:00', reject: { note: 'it clicks the ad', at: '2026-12-20T09:30:00' } },
      { ...summary(4, 'superseded'), archived: true, archived_at: '2026-12-21T09:30:00', replaced_by: 1 },
      { ...summary(5, 'superseded'), archived: false },
    ])
    const { w } = await make()
    const head = w.find('[data-a="archive"]')
    expect(head.text()).toBe('Archive 2')
    expect(head.attributes('aria-expanded')).toBe('false')
    expect(w.find('.vp-archw').attributes('data-on')).toBeUndefined()
    expect(w.find('.vp-sec').text()).toBe('Drafts waiting 1')
    await head.trigger('click')
    expect(w.find('.vp-archw').attributes('data-on')).toBeDefined()
    const cards = w.findAll('.vp-old')
    expect(cards.map((c) => c.attributes('data-n'))).toEqual(['4', '2'])
    expect(cards[0].find('.vp-dt').text()).toContain('replaced by draft 1')
    expect(cards[1].find('.vp-dt').text()).toContain('sent back')
    expect(cards[1].find('.vp-note').text()).toBe('“it clicks the ad”')
    expect(cards[0].find('.vp-note').exists()).toBe(false)
  })

  it('take back restores it; delete for good takes the card away at once with an undo', async () => {
    vi.spyOn(api, 'restore').mockResolvedValue({ ok: true })
    vi.spyOn(api, 'deleteDraft').mockResolvedValue({ ok: true })
    const { w } = await make()
    await w.find('[data-a="archive"]').trigger('click')
    await w.find('.vp-old[data-n="2"] [data-a="delete-draft"]').trigger('click')
    await flushPromises()
    expect(w.findAll('.vp-old')).toHaveLength(0)
    expect(w.find('[data-a="archive"]').text()).toBe('Archive 0')
    expect(useToasts().latest).toMatchObject({ text: 'Draft 2 deleted for good', label: 'Undo' })
    expect(api.deleteDraft).not.toHaveBeenCalled()
    useToasts().act(useToasts().latest!.n)
    await flushPromises()
    expect(w.findAll('.vp-old')).toHaveLength(1)
    await w.find('.vp-old[data-n="2"] [data-a="unarchive"]').trigger('click')
    expect(vi.mocked(api.restore).mock.calls[0]).toEqual(['toy', 2])
  })
})
