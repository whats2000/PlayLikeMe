import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import { api } from '../api/client'
import type { DraftChanges, DraftSummary, LiveState, UiRun, VersionEntry } from '../api/contract'
import { i18n } from '../i18n'
import { useConnection } from './connection'
import { useRun } from './run'
import { TOAST_MS, useToasts } from './toasts'
import { PEND_SLOW_MS, useVersions } from './versions'

const v = (n: number): VersionEntry => ({ n, author: { kind: 'author', name: '' }, reason: `v${n}`, draft: null, at: null })
const draft = (n: number, state: DraftSummary['state'] = 'pending'): DraftSummary => ({
  n, ref: `draft/${n}`, author: { kind: 'agent', name: '' }, reason: 'raise the bar', incident: null, base_version: 1,
  state, verify: null, reject: null,
})

function changesOf(n: number, conflict: boolean): DraftChanges {
  const c = (scope: DraftChanges['changes'][number]['scope']) => ({ scope }) as DraftChanges['changes'][number]
  return {
    draft: n, ref: `draft/${n}`, author: { kind: 'agent', name: '' }, state: 'pending', title: 't', why: null,
    against: { ref: 'live', version: 3 }, base_version: 1, stale: true, conflict: conflict ? { files: ['toy.yaml'], text: 'x' } : null, places: [], verify: null, unattributed: [],
    changes: [c('node'), c('event'), c('template')],
  }
}

/** The daemon as a stub that records every call; each answer can be replaced. */
function stubApi() {
  const calls: string[] = []
  const state = { live: 1, going_live: null as number | null, pinned: null as number | null, movesPin: true, conflict: false }
  /** the drafts as the daemon keeps them: a go-live, a reject and a restore move them */
  const drafts: Record<number, DraftSummary['state']> = { 1: 'pending', 2: 'rejected' }
  /** a rollback version: the version it repeats */
  const same: Record<number, number> = {}
  const history = () => Array.from({ length: state.live }, (_, i) => ({ ...v(i + 1), same_as: same[i + 1] ?? null }))
  const answer = (): LiveState => ({ live: state.live, going_live: state.going_live, pinned: state.pinned })
  vi.spyOn(api, 'drafts').mockImplementation(async (id) => {
    calls.push(`drafts ${id}`)
    // as the engine says them: sent back, or replaced (by draft 1 here) while it waited, is archived
    return Object.entries(drafts).map(([n, st]) => ({
      ...draft(Number(n), st),
      archived: st === 'rejected' || (st === 'superseded' && Number(n) === 3),
      archived_at: st === 'rejected' ? '2026-12-20T10:00:00' : st === 'superseded' ? '2026-12-21T10:00:00' : null,
      replaced_by: st === 'superseded' && Number(n) === 3 ? 1 : null,
    }))
  })
  vi.spyOn(api, 'versions').mockImplementation(async (id) => {
    calls.push(`versions ${id}`)
    return history()
  })
  vi.spyOn(api, 'goLive').mockImplementation(async (id, body) => {
    calls.push(`goLive ${id} ${body.ref}`)
    state.live += 1
    const dn = /^draft\/(\d+)$/.exec(body.ref)
    if (dn) drafts[Number(dn[1])] = 'live'
    const m = /^v(\d+)$/.exec(body.ref)
    if (m) same[state.live] = same[Number(m[1])] ?? Number(m[1])
    if (state.pinned !== null && state.movesPin) state.pinned = state.live
    return answer()
  })
  vi.spyOn(api, 'pin').mockImplementation(async (id, n) => {
    calls.push(`pin ${id} ${n}`)
    state.pinned = n
    return answer()
  })
  vi.spyOn(api, 'unpin').mockImplementation(async (id) => {
    calls.push(`unpin ${id}`)
    state.pinned = null
    return answer()
  })
  vi.spyOn(api, 'reject').mockImplementation(async (id, n, note) => {
    calls.push(`reject ${id} ${n} "${note}"`)
    drafts[n] = 'rejected'
    return { ok: true }
  })
  vi.spyOn(api, 'restore').mockImplementation(async (id, n) => {
    calls.push(`restore ${id} ${n}`)
    drafts[n] = 'pending'
    return { ok: true }
  })
  vi.spyOn(api, 'deleteDraft').mockImplementation(async (id, n) => {
    calls.push(`deleteDraft ${id} ${n}`)
    delete drafts[n]
    return { ok: true }
  })
  vi.spyOn(api, 'uiRun').mockImplementation(async (id, r) => {
    calls.push(`uiRun ${id} ${r}`)
    const d = structuredClone(toy) as unknown as UiRun
    d.versions = { ...d.versions, live: state.live, going_live: state.going_live, pinned: state.pinned, history: history() }
    return d
  })
  vi.spyOn(api, 'draftChanges').mockImplementation(async (_id, n) => changesOf(n, state.conflict))
  vi.spyOn(api, 'verify').mockImplementation(async (id, n) => {
    calls.push(`verify ${id} ${n}`)
    return {}
  })
  return { calls, state, drafts }
}

async function setup() {
  setActivePinia(createPinia())
  const run = useRun()
  run.doc = structuredClone(toy) as unknown as UiRun
  const conn = useConnection()
  conn.state = 'online'
  const d = stubApi()
  const versions = useVersions()
  await versions.refresh()
  return { ...d, run, conn, versions, toasts: useToasts() }
}

const flush = () => new Promise((r) => setTimeout(r, 0))

beforeEach(() => {
  i18n.global.locale.value = 'en'
})
afterEach(() => vi.restoreAllMocks())

describe('versions store', () => {
  it('reads the drafts and versions of the scenario; only pending drafts wait for a decision', async () => {
    const { versions, calls } = await setup()
    expect(calls).toEqual(['drafts toy', 'versions toy'])
    expect(versions.live).toBe(1)
    expect(versions.drafts.map((d) => d.n)).toEqual([1])
    expect(versions.pending).toBe(1)
    expect(versions.history.map((x) => x.n)).toEqual([1])
  })

  it('go-live never confirms: one call, a toast, and its undo rolls back and restores the draft', async () => {
    const { versions, calls, toasts } = await setup()
    calls.length = 0
    await versions.goLive(1)
    expect(calls[0]).toBe('goLive toy draft/1')
    expect(versions.live).toBe(2)
    expect(toasts.latest).toMatchObject({ text: 'v2 is going live', label: 'Withdraw' })
    calls.length = 0
    toasts.latest!.undo!()
    await flush()
    expect(calls.slice(0, 2)).toEqual(['goLive toy v1', 'restore toy 1'])
    // the version live before is live again: the chip and the toast name it, not the rollback
    expect(toasts.latest?.text).toBe('Withdrawn · v1 is live')
    expect(versions.live).toBe(1)
  })

  it('going live while pinned moves the pin', async () => {
    const { versions, calls, state } = await setup()
    await versions.pin(1)
    expect(versions.pinned).toBe(1)
    // the daemon moves it itself: nothing more is sent
    calls.length = 0
    await versions.goLive(1)
    expect(versions.pinned).toBe(2)
    expect(calls.filter((c) => c.startsWith('pin'))).toEqual([])
    // a daemon that left it behind: the panel moves it to the version going live
    state.movesPin = false
    calls.length = 0
    await versions.goLive(1)
    expect(calls.filter((c) => !/^(drafts|versions|uiRun) /.test(c))).toEqual(['goLive toy draft/1', 'pin toy 3'])
    expect(versions.pinned).toBe(3)
    await versions.unpin()
    expect(versions.pinned).toBeNull()
  })

  it('reject sends the draft back with its reason (trimmed, may be empty) into the archive; its undo restores it', async () => {
    const { versions, calls, toasts } = await setup()
    calls.length = 0
    await versions.reject(1, '  too loose ')
    expect(calls[0]).toBe('reject toy 1 "too loose"')
    expect(toasts.latest).toMatchObject({ text: 'Draft 1 sent back · in the archive', label: 'Restore' })
    expect(versions.archived.map((d) => d.n)).toEqual([2, 1])
    expect(versions.pending).toBe(0)
    calls.length = 0
    toasts.latest!.undo!()
    await flush()
    expect(calls[0]).toBe('restore toy 1')
  })

  it('the archive: sent back and replaced drafts, newest first; the count of drafts to review leaves them out', async () => {
    const { versions, drafts } = await setup()
    drafts[3] = 'superseded'
    drafts[4] = 'live'
    await versions.refresh()
    expect(versions.archived.map((d) => [d.n, d.replaced_by ?? null])).toEqual([[3, 1], [2, null]])
    expect(versions.pending).toBe(1)
    expect(versions.drafts.map((d) => d.n)).toEqual([1])
  })

  it('take back puts an archived draft back to review', async () => {
    const { versions, calls, toasts } = await setup()
    calls.length = 0
    await versions.unarchive(2)
    expect(calls[0]).toBe('restore toy 2')
    expect(versions.drafts.map((d) => d.n)).toEqual([2, 1])
    expect(versions.archived).toEqual([])
    expect(toasts.latest?.text).toBe('Draft 2 is waiting again')
  })

  it('delete for good hides the draft at once and deletes it only when its toast is gone; undo keeps it', async () => {
    vi.useFakeTimers()
    try {
      const { versions, calls, toasts } = await setup()
      calls.length = 0
      versions.remove(2)
      expect(versions.archived).toEqual([])
      expect(toasts.latest).toMatchObject({ text: 'Draft 2 deleted for good', label: 'Undo' })
      toasts.act(toasts.latest!.n)
      expect(versions.archived.map((d) => d.n)).toEqual([2])
      await vi.advanceTimersByTimeAsync(TOAST_MS * 2)
      expect(calls.filter((c) => c.startsWith('deleteDraft'))).toEqual([])

      versions.remove(2)
      await vi.advanceTimersByTimeAsync(TOAST_MS - 10)
      expect(calls.filter((c) => c.startsWith('deleteDraft'))).toEqual([])
      await vi.advanceTimersByTimeAsync(20)
      expect(calls.filter((c) => c.startsWith('deleteDraft'))).toEqual(['deleteDraft toy 2'])
      expect(versions.all.map((d) => d.n)).toEqual([1])
      expect(versions.archived).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })

  it('offline sends nothing', async () => {
    const { versions, calls, conn } = await setup()
    conn.state = 'offline'
    calls.length = 0
    expect(versions.canAct).toBe(false)
    await versions.goLive(1)
    await versions.reject(1)
    await versions.restore(1)
    expect(calls).toEqual([])
  })

  it('a go-live in flight when the socket drops is not sent again; the snapshot re-syncs', async () => {
    const { versions, calls, conn, state } = await setup()
    let answer: (s: LiveState) => void = () => {}
    vi.mocked(api.goLive).mockImplementationOnce(async (id, body) => {
      calls.push(`goLive ${id} ${body.ref}`)
      return new Promise<LiveState>((r) => (answer = r))
    })
    calls.length = 0
    const p = versions.goLive(1)
    await flush()
    expect(versions.busy).toBe(true)
    // a second press while it is in flight sends nothing
    await versions.goLive(1)
    conn.state = 'offline'
    state.live = 2
    answer({ live: 2, going_live: null, pinned: null })
    await p
    conn.receive({ type: 'snapshot', status: [], pending: 0, live: { toy: { live: 2, going_live: null, pinned: null } } })
    await flush()
    expect(calls.filter((c) => c.startsWith('goLive'))).toEqual(['goLive toy draft/1'])
    expect(calls.filter((c) => c.startsWith('drafts')).length).toBeGreaterThanOrEqual(1)
    expect(versions.live).toBe(2)
  })

  it('follows the socket: a live item moves the version, a pending item reads the drafts again', async () => {
    const { versions, calls, conn } = await setup()
    calls.length = 0
    conn.receive({ type: 'live', scenario: 'toy', live: 3, going_live: 4, pinned: 3 })
    expect(versions.live).toBe(3)
    expect(versions.goingLive).toBe(4)
    expect(versions.pinned).toBe(3)
    conn.receive({ type: 'live', scenario: 'other', live: 9, going_live: null, pinned: null })
    expect(versions.live).toBe(3)
    conn.receive({ type: 'pending', count: 0 })
    await flush()
    expect(calls).toContain('drafts toy')
  })

  it('a pending item reads the shown changes again, keeping them on screen until the new ones arrive', async () => {
    const { versions, conn } = await setup()
    await versions.loadDetail(1)
    let answer: (d: DraftChanges) => void = () => {}
    vi.mocked(api.draftChanges).mockImplementation(() => new Promise((r) => (answer = r)))
    conn.receive({ type: 'pending', count: 1 })
    await flush()
    expect(versions.detail[1]?.title).toBe('t')
    answer({ ...changesOf(1, false), title: 'reworded' })
    await flush()
    expect(versions.detail[1]?.title).toBe('reworded')
  })

  it('an undo pressed offline sends nothing and says plainly that it did not happen', async () => {
    const { versions, calls, toasts, conn } = await setup()
    await versions.goLive(1)
    const undo = toasts.latest!.undo!
    conn.state = 'offline'
    calls.length = 0
    undo()
    await flush()
    expect(calls).toEqual([])
    expect(toasts.latest?.text).toBe('Not withdrawn: offline. v2 is still live')
    expect(toasts.latest?.undo).toBeFalsy()
  })

  it('an undo pressed while another action is in flight sends nothing and says so', async () => {
    const { versions, calls, toasts } = await setup()
    await versions.reject(1)
    const undo = toasts.latest!.undo!
    let answer: (s: LiveState) => void = () => {}
    vi.mocked(api.goLive).mockImplementationOnce(async () => new Promise<LiveState>((r) => (answer = r)))
    const p = versions.goLive(1)
    await flush()
    calls.length = 0
    undo()
    await flush()
    expect(calls).toEqual([])
    expect(toasts.latest?.text).toBe('Not restored: another action is still running')
    answer({ live: 2, going_live: null, pinned: null })
    await p
  })

  it('a failure while the socket is down says the result is unknown, not that it failed', async () => {
    const { versions, toasts, conn } = await setup()
    vi.mocked(api.goLive).mockImplementationOnce(async () => {
      conn.state = 'offline'
      throw new Error('network')
    })
    await versions.goLive(1)
    expect(toasts.latest?.text).toBe('Offline: whether it went live is not known yet. The panel re-reads it on reconnect')
  })

  it('a rollback shows the version it repeats as live, and the list leaves the rollback out', async () => {
    const { versions, toasts, calls } = await setup()
    await versions.goLive(1)
    await versions.rollBack(1)
    // at once, before the history is read again
    expect(versions.live).toBe(1)
    expect(toasts.latest?.text).toBe('v1 is going live')
    await flush()
    expect(versions.live).toBe(1)
    expect(versions.listed.map((x) => x.n)).toEqual([2, 1])
    // its withdraw puts back the version shown live before
    calls.length = 0
    toasts.latest!.undo!()
    await flush()
    expect(calls).toContain('goLive toy v2')
    expect(versions.live).toBe(2)
    expect(toasts.latest?.text).toBe('Withdrawn · v2 is live')
  })

  it('a draft that goes live after a rollback takes the next number; the rollback stays hidden', async () => {
    const { versions } = await setup()
    await versions.goLive(1)
    await versions.rollBack(1)
    await flush()
    expect(versions.nextVersion).toBe(4)
    await versions.goLive(1)
    await flush()
    expect(versions.live).toBe(4)
    expect(versions.listed.map((x) => x.n)).toEqual([4, 2, 1])
  })

  it('every change of the live version re-reads the scenario, so level 2 and a next review see it', async () => {
    const { versions, calls, run, conn } = await setup()
    calls.length = 0
    await versions.goLive(1)
    await flush()
    expect(calls).toContain('uiRun toy undefined')   // what is live, in place of the run that is over
    expect(run.doc!.versions.live).toBe(2)
    calls.length = 0
    await versions.rollBack(1)
    await flush()
    expect(calls).toContain('uiRun toy undefined')   // what is live, in place of the run that is over
    // someone else's go-live, from the socket
    calls.length = 0
    conn.receive({ type: 'live', scenario: 'toy', live: 7, going_live: null, pinned: null })
    await flush()
    expect(calls).toContain('uiRun toy undefined')   // what is live, in place of the run that is over
  })

  it("the socket's live item for the panel's own action does not read the scenario a second time", async () => {
    const { versions, calls, conn, state, drafts } = await setup()
    let answer: (s: LiveState) => void = () => {}
    vi.mocked(api.goLive).mockImplementationOnce(async (id, body) => {
      calls.push(`goLive ${id} ${body.ref}`)
      drafts[1] = 'live'
      return new Promise<LiveState>((r) => (answer = r))
    })
    calls.length = 0
    const p = versions.goLive(1)
    await flush()
    // the daemon tells every panel before it answers this one
    state.live = 2
    conn.receive({ type: 'live', scenario: 'toy', live: 2, going_live: null, pinned: null })
    answer({ live: 2, going_live: null, pinned: null })
    await p
    await flush()
    expect(calls.filter((c) => c.startsWith('uiRun'))).toHaveLength(1)
  })

  it.each([
    ['reject', (v: ReturnType<typeof useVersions>) => v.reject(1), 'reject'],
    ['restore', (v: ReturnType<typeof useVersions>) => v.restore(2), 'restore'],
    ['pin', (v: ReturnType<typeof useVersions>) => v.pin(1), 'pin'],
  ] as const)('a go-live from elsewhere during a %s re-reads the scenario', async (_n, act, route) => {
    const { versions, calls, conn } = await setup()
    let answer: () => void = () => {}
    const spy = vi.mocked(api[route] as (...a: never[]) => Promise<unknown>)
    const real = spy.getMockImplementation()!
    spy.mockImplementationOnce((...a: never[]) => new Promise((r) => (answer = () => r(real(...a)))))
    calls.length = 0
    const p = act(versions)
    conn.receive({ type: 'live', scenario: 'toy', live: 7, going_live: null, pinned: null })
    answer()
    await p
    await flush()
    expect(calls).toContain('uiRun toy undefined')   // what is live, in place of the run that is over
  })
})

describe('a draft made from an older version', () => {
  it('goes live with no question: it undoes nothing', async () => {
    const { versions, calls } = await setup()
    await versions.loadDetail(1)
    calls.length = 0
    expect(await versions.goLive(1)).toBe(true)
    expect(calls[0]).toBe('goLive toy draft/1')
  })

  it('that conflicts with the live version is not sent', async () => {
    const { versions, calls, state } = await setup()
    state.conflict = true
    await versions.loadDetail(1)
    calls.length = 0
    expect(await versions.goLive(1)).toBe(false)
    expect(calls).toEqual([])
  })
})

describe('an action in flight', () => {
  it('names itself on its button and keeps the list as it was until the result shows', async () => {
    const { versions, drafts, state } = await setup()
    let answer: (s: LiveState) => void = () => {}
    vi.mocked(api.goLive).mockImplementationOnce(async () => new Promise<LiveState>((r) => (answer = r)))
    const p = versions.goLive(1)
    await flush()
    expect(versions.pend).toMatchObject({ a: 'golive', n: 1 })
    // the daemon has moved on, but the list still shows what was there at the press
    drafts[1] = 'live'
    await versions.refresh()
    expect(versions.drafts.map((d) => d.n)).toEqual([1])
    expect(versions.live).toBe(1)
    state.live = 2
    answer({ live: 2, going_live: null, pinned: null })
    await p
    expect(versions.pend).toBeNull()
    expect(versions.drafts).toEqual([])
    expect(versions.live).toBe(2)
  })

  it('says so when the result has not shown after 30 s', async () => {
    const { versions, toasts } = await setup()
    // the daemon answers, but the draft list never changes
    vi.mocked(api.reject).mockImplementationOnce(async () => ({ ok: true }))
    vi.useFakeTimers()
    try {
      const p = versions.reject(1)
      await vi.advanceTimersByTimeAsync(PEND_SLOW_MS + 1000)
      await p
      expect(versions.pend).toBeNull()
      expect(toasts.items.map((x) => x.text)).toContain('Sent, but the screen has not updated in 30 s. Reload the panel')
    } finally {
      vi.useRealTimers()
    }
  })

  it('a draft going live at a safe point stays listed', async () => {
    const { versions, drafts } = await setup()
    drafts[1] = 'going_live'
    await versions.refresh()
    expect(versions.drafts.map((d) => [d.n, d.state])).toEqual([[1, 'going_live']])
    expect(versions.pending).toBe(0)
  })
})

describe('verifying a draft', () => {
  it('replays it, shows it verifying meanwhile, and reads its changes again', async () => {
    const { versions, calls } = await setup()
    await versions.loadDetail(1)
    let done: () => void = () => {}
    vi.mocked(api.verify).mockImplementationOnce(async (id, n) => {
      calls.push(`verify ${id} ${n}`)
      return new Promise((r) => (done = () => r({})))
    })
    vi.mocked(api.draftChanges).mockClear()
    const p = versions.verify(1)
    expect(versions.verifying.has(1)).toBe(true)
    done()
    await p
    expect(calls).toContain('verify toy 1')
    expect(versions.verifying.has(1)).toBe(false)
    expect(api.draftChanges).toHaveBeenCalledTimes(1)
  })

  it('a failed verify says why', async () => {
    const { versions, toasts } = await setup()
    vi.mocked(api.verify).mockRejectedValueOnce(new Error('no frames'))
    await versions.verify(1)
    expect(toasts.latest?.text).toBe('Verify failed: no frames')
  })
})

describe('what a draft changes, read while another goes live', () => {
  /** draft 1's reads, answered by hand: the first says no conflict, the later ones that there is one */
  function byHand() {
    const answers: (() => void)[] = []
    vi.mocked(api.draftChanges).mockImplementation((_id, n) => {
      const conflict = answers.length > 0
      return new Promise((r) => answers.push(() => r(changesOf(n, conflict))))
    })
    return answers
  }
  const tick = () => new Promise((r) => setTimeout(r))

  it('a draft still being read when the drafts move is read again', async () => {
    const { versions, conn } = await setup()
    const answers = byHand()
    void versions.loadDetail(1)
    conn.receive({ type: 'pending', count: 1 })
    expect(answers).toHaveLength(2)
    answers.forEach((a) => a())
    await tick()
    expect(versions.detail[1]?.conflict).not.toBeNull()
  })

  it('an older answer that comes last does not cover the newer one, and whoever waits for it gets the newer', async () => {
    const { versions, conn } = await setup()
    const answers = byHand()
    const first = versions.loadDetail(1)
    conn.receive({ type: 'pending', count: 1 })
    answers[1]!()
    await tick()
    answers[0]!()
    expect((await first)?.conflict).not.toBeNull()
    expect(versions.detail[1]?.conflict).not.toBeNull()
  })
})

describe('refresh', () => {
  it('a read overtaken by a newer one ends with it: whoever waits finds the lists read', async () => {
    setActivePinia(createPinia())
    stubApi()
    const answers: (() => void)[] = []
    vi.mocked(api.drafts).mockImplementation(() => new Promise((r) => answers.push(() => r([draft(1)]))))
    const run = useRun()
    run.doc = structuredClone(toy) as unknown as UiRun
    const versions = useVersions()
    const first = versions.refresh()
    const second = versions.refresh()
    let ended = false
    void first.then(() => (ended = true))
    answers[0]!()
    await new Promise((r) => setTimeout(r))
    expect(ended).toBe(false)
    answers.forEach((a) => a())
    await first
    expect(versions.drafts.map((d) => d.n)).toEqual([1])
    await second
  })
})
