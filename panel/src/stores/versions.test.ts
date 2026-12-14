import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import { api } from '../api/client'
import type { DraftSummary, LiveState, UiRun, VersionEntry } from '../api/contract'
import { i18n } from '../i18n'
import { useConnection } from './connection'
import { useRun } from './run'
import { useToasts } from './toasts'
import { useVersions } from './versions'

const v = (n: number): VersionEntry => ({ n, author: { kind: 'author', name: '' }, reason: `v${n}`, draft: null, at: null })
const draft = (n: number, state: DraftSummary['state'] = 'pending'): DraftSummary => ({
  n, ref: `draft/${n}`, author: { kind: 'agent', name: '' }, reason: 'raise the bar', incident: null, base_version: 1,
  state, verify: null, reject: null,
})

/** The daemon as a stub that records every call; each answer can be replaced. */
function stubApi() {
  const calls: string[] = []
  const state = { live: 1, going_live: null as number | null, pinned: null as number | null, movesPin: true }
  const answer = (): LiveState => ({ live: state.live, going_live: state.going_live, pinned: state.pinned })
  vi.spyOn(api, 'drafts').mockImplementation(async (id) => {
    calls.push(`drafts ${id}`)
    return [draft(1), draft(2, 'rejected')]
  })
  vi.spyOn(api, 'versions').mockImplementation(async (id) => {
    calls.push(`versions ${id}`)
    return Array.from({ length: state.live }, (_, i) => v(i + 1))
  })
  vi.spyOn(api, 'goLive').mockImplementation(async (id, body) => {
    calls.push(`goLive ${id} ${body.ref}`)
    state.live += 1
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
    return { ok: true }
  })
  vi.spyOn(api, 'restore').mockImplementation(async (id, n) => {
    calls.push(`restore ${id} ${n}`)
    return { ok: true }
  })
  return { calls, state }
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
    expect(toasts.current).toMatchObject({ text: 'v2 is going live', label: 'Withdraw' })
    calls.length = 0
    toasts.current!.undo!()
    await flush()
    expect(calls.slice(0, 2)).toEqual(['goLive toy v1', 'restore toy 1'])
    expect(toasts.current?.text).toBe('Withdrawn · v1 is live again')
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
    expect(calls.filter((c) => !c.startsWith('drafts') && !c.startsWith('versions'))).toEqual(['goLive toy draft/1', 'pin toy 3'])
    expect(versions.pinned).toBe(3)
    await versions.unpin()
    expect(versions.pinned).toBeNull()
  })

  it('reject sends the draft back with no question; its undo restores it', async () => {
    const { versions, calls, toasts } = await setup()
    calls.length = 0
    await versions.reject(1)
    expect(calls[0]).toBe('reject toy 1 ""')
    expect(toasts.current).toMatchObject({ text: 'Draft sent back', label: 'Restore' })
    calls.length = 0
    toasts.current!.undo!()
    await flush()
    expect(calls[0]).toBe('restore toy 1')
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
    const { versions, calls, conn } = await setup()
    let answer: (s: LiveState) => void = () => {}
    vi.mocked(api.goLive).mockImplementationOnce(async (id, body) => {
      calls.push(`goLive ${id} ${body.ref}`)
      return new Promise<LiveState>((r) => (answer = r))
    })
    calls.length = 0
    const p = versions.goLive(1)
    expect(versions.busy).toBe(true)
    // a second press while it is in flight sends nothing
    await versions.goLive(1)
    conn.state = 'offline'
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
})
