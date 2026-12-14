import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import type { Target, UiRun } from '../api/contract'
import * as prefs from '../domain/prefs'
import { i18n } from '../i18n'
import { useConnection } from './connection'
import { useRun } from './run'
import { useRunStart } from './runStart'
import { useToasts } from './toasts'

const TABS: Target[] = [
  { id: 'T1', title: 'Example', url: 'https://app.example.test/' },
  { id: 'T2', title: 'Other', url: 'https://other.example.test/' },
]

/** The daemon as a stubbed `fetch`: every call is recorded; each route's answer can be held. */
function stubFetch(opts: { tabs?: Target[] | null; start?: { status: number; body: unknown } } = {}) {
  const calls: { method: string; url: string; body: unknown }[] = []
  const held: { resolve: () => void }[] = []
  let hold = false
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    if (url === '/api/targets') {
      const tabs = opts.tabs === undefined ? TABS : opts.tabs
      return tabs ? json(200, tabs) : json(503, { error: 'no debug Chrome on port 59997' })
    }
    if (url === '/api/runs' && method === 'POST') {
      if (hold) await new Promise<void>((resolve) => held.push({ resolve }))
      const s = opts.start ?? { status: 200, body: { run: 'toy-0003' } }
      return json(s.status, s.body)
    }
    if (url.startsWith('/api/ui/run')) {
      const d = structuredClone(toy) as unknown as UiRun
      d.run!.id = 'toy-0003'
      d.run!.kind = 'live'
      d.run!.status = 'running'
      return json(200, d)
    }
    if (url.endsWith('/stop')) return json(200, { ok: true })
    return json(404, { error: 'not found' })
  })
  vi.stubGlobal('fetch', fetch)
  return {
    calls,
    posts: () => calls.filter((c) => c.method === 'POST' && c.url === '/api/runs'),
    holdStart: () => (hold = true),
    release: () => held.splice(0).forEach((h) => h.resolve()),
  }
}

function setup() {
  setActivePinia(createPinia())
  const run = useRun()
  run.doc = structuredClone(toy) as unknown as UiRun
  const conn = useConnection()
  conn.state = 'online'
  return { run, conn, rs: useRunStart(), toasts: useToasts() }
}

const flush = () => new Promise((r) => setTimeout(r, 0))
async function settle(): Promise<void> {
  for (let i = 0; i < 6; i++) await flush()
}

beforeEach(() => {
  i18n.global.locale.value = 'en'
  localStorage.clear()
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
  localStorage.clear()
})

describe('useRunStart', () => {
  it('live mode is never remembered', async () => {
    const f = stubFetch()
    const { rs } = setup()
    rs.open()
    await settle()
    rs.mode = 'live'
    await rs.start()
    await settle()
    expect(f.posts()).toHaveLength(1)
    expect(f.posts()[0].body).toEqual({ scenario: 'toy', target: 'T1', mode: 'live' })
    expect(rs.rememberedMode()).toBeNull()
    expect(localStorage.getItem('plm.runStart.mode')).toBeNull()
    rs.open()
    expect(rs.mode).toBeNull()
  })

  it('live is cleared whenever the popover closes; observe and safe are remembered after a start', async () => {
    const f = stubFetch()
    const { rs } = setup()
    rs.open()
    await settle()
    rs.mode = 'live'
    rs.close()
    rs.open()
    expect(rs.mode).toBeNull()
    rs.mode = 'safe'
    await rs.start()
    await settle()
    expect(f.posts()).toHaveLength(1)
    expect(rs.rememberedMode()).toBe('safe')
    rs.open()
    expect(rs.mode).toBe('safe')
  })

  it('start is disabled until a mode is chosen on first use', async () => {
    const f = stubFetch()
    const { rs } = setup()
    rs.open()
    await settle()
    expect(rs.target).toBe('T1')
    expect(rs.mode).toBeNull()
    expect(rs.canStart).toBe(false)
    await rs.start()
    expect(f.posts()).toHaveLength(0)
    rs.mode = 'observe'
    expect(rs.canStart).toBe(true)
  })

  it('start during disconnect sends nothing', async () => {
    const f = stubFetch()
    const { rs, conn } = setup()
    rs.targets = TABS
    rs.target = 'T1'
    rs.mode = 'observe'
    rs.isOpen = true
    conn.state = 'offline'
    f.calls.length = 0
    const fetch = globalThis.fetch as ReturnType<typeof vi.fn>
    fetch.mockClear()
    await rs.start()
    await settle()
    expect(fetch).toHaveBeenCalledTimes(0)
    expect(rs.phase).toBe('error')
    expect(rs.error?.key).toBe('start.err.offline')
    expect(rs.canStart).toBe(false)
  })

  it('a second start while starting is ignored', async () => {
    const f = stubFetch()
    const { rs } = setup()
    rs.open()
    await settle()
    rs.mode = 'observe'
    f.holdStart()
    const a = rs.start()
    await settle()
    expect(rs.phase).toBe('starting')
    const b = rs.start()
    void rs.start()
    await settle()
    f.release()
    await Promise.all([a, b])
    await settle()
    expect(f.posts()).toHaveLength(1)
  })

  it('a started run is loaded and remembered with its tab, mode and the live version', async () => {
    stubFetch()
    const { rs, run } = setup()
    rs.open()
    await settle()
    rs.target = 'T2'
    rs.mode = 'observe'
    await rs.start()
    await settle()
    expect(rs.isOpen).toBe(false)
    expect(rs.phase).toBe('idle')
    expect(run.doc?.run?.id).toBe('toy-0003')
    expect(prefs.load('runStart.target', null, (_x): _x is unknown => true)).toEqual({ id: 'T2', url: 'https://other.example.test/' })
    expect(prefs.load('runStart.launch', null, (_x): _x is unknown => true)).toEqual({ run: 'toy-0003', mode: 'observe', tab: 'Other', v: 1 })
  })

  it('the last-used tab is preselected', async () => {
    stubFetch()
    prefs.save('runStart.target', { id: 'T2', url: 'https://other.example.test/' })
    const { rs } = setup()
    rs.open()
    await settle()
    expect(rs.target).toBe('T2')
  })

  it('no debug Chrome: no tabs, nothing to start', async () => {
    const f = stubFetch({ tabs: null })
    const { rs } = setup()
    rs.open()
    await settle()
    expect(rs.listing).toBe('none')
    expect(rs.targets).toEqual([])
    rs.mode = 'observe'
    expect(rs.canStart).toBe(false)
    await rs.start()
    expect(f.posts()).toHaveLength(0)
  })

  it('a tab closed since the list was read: nothing is sent and the popover says so', async () => {
    const f = stubFetch()
    const { rs } = setup()
    rs.open()
    await settle()
    rs.mode = 'safe'
    rs.targets = [...TABS, { id: 'T9', title: 'Gone', url: 'https://gone.test/' }]
    rs.target = 'T9'
    await rs.start()
    expect(f.posts()).toHaveLength(0)
    expect(rs.phase).toBe('error')
    expect(rs.error?.key).toBe('start.err.tabGone')
    expect(rs.target).toBeNull()
  })

  it('a run started elsewhere is an error in the popover; then the popover follows that run', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const f = stubFetch({ start: { status: 400, body: { error: 'toy is already running' } } })
    const { rs, run, conn } = setup()
    rs.open()
    await vi.advanceTimersByTimeAsync(0)
    rs.mode = 'safe'
    await rs.start()
    expect(f.posts()).toHaveLength(1)
    expect(rs.error?.key).toBe('start.err.elsewhere')
    expect(rs.isOpen).toBe(true)
    conn.status = [{ id: 'toy', run: 'toy-0003', run_status: 'running' } as never]
    await vi.advanceTimersByTimeAsync(2000)
    expect(rs.isOpen).toBe(false)
    expect(run.doc?.run?.id).toBe('toy-0003')
  })

  it('the daemon dropping mid-start is said in the popover and the request is not sent again', async () => {
    const f = stubFetch()
    const { rs, conn } = setup()
    rs.open()
    await settle()
    rs.mode = 'observe'
    f.holdStart()
    const p = rs.start()
    await settle()
    conn.state = 'offline'
    await settle()
    expect(rs.phase).toBe('error')
    expect(rs.error?.key).toBe('start.err.dropped')
    await rs.start()
    f.release()
    await p
    expect(f.posts()).toHaveLength(1)
  })

  it('Esc while starting cancels: a run the answer names is stopped and the toast says so', async () => {
    const f = stubFetch()
    const { rs, toasts } = setup()
    rs.open()
    await settle()
    rs.mode = 'observe'
    f.holdStart()
    const p = rs.start()
    await settle()
    rs.close()
    expect(rs.isOpen).toBe(false)
    f.release()
    await p
    await settle()
    expect(f.calls.some((c) => c.method === 'POST' && c.url === '/api/runs/toy-0003/stop')).toBe(true)
    expect(toasts.current?.text).toContain('#0003')
  })
})
