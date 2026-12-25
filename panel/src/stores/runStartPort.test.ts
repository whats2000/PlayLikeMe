import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import { api, ApiError } from '../api/client'
import type { Target, UiRun } from '../api/contract'
import { i18n } from '../i18n'
import { useConnection } from './connection'
import { useRun } from './run'
import { useRunStart } from './runStart'
import { useToasts } from './toasts'

const TABS: Target[] = [
  { id: 'T1', title: 'Example', url: 'https://app.example.test/' },
  { id: 'T2', title: 'Other', url: 'https://other.example.test/' },
]

/** a daemon whose debug Chrome sits on `live` only; the port it uses now starts at `port` */
function daemon(live: number[], port = 59997) {
  const state = { port, remembered: false }
  const targets = vi.spyOn(api, 'targets').mockImplementation(async () => {
    if (!live.includes(state.port)) throw new ApiError(503, `no Chrome on debug port ${state.port}`)
    return TABS
  })
  const read = vi.spyOn(api, 'chromePort').mockImplementation(async () => ({ ...state }))
  const set = vi.spyOn(api, 'setChromePort').mockImplementation(async (p: number) => {
    if (!live.includes(p)) throw new ApiError(503, `no Chrome on debug port ${p}`)
    state.port = p
    state.remembered = true
    return { ...state, targets: TABS }
  })
  return { targets, read, set, state }
}

function setup() {
  setActivePinia(createPinia())
  useRun().doc = structuredClone(toy) as unknown as UiRun
  useConnection().state = 'online'
  return { rs: useRunStart(), toasts: useToasts() }
}

beforeEach(() => {
  i18n.global.locale.value = 'en'
  localStorage.clear()
})
afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('the port beside the tabs', () => {
  it('opening the box reads the port the daemon uses, and whether it is remembered', async () => {
    const d = daemon([9333], 9333)
    d.state.remembered = true
    const { rs } = setup()
    rs.open()
    await vi.waitFor(() => expect(rs.port).toBe(9333))
    expect(rs.portRemembered).toBe(true)
  })

  it('a daemon that cannot say its port leaves the tabs working and the port unknown', async () => {
    const d = daemon([9333], 9333)
    d.read.mockRejectedValue(new ApiError(404, 'not found'))
    const { rs } = setup()
    rs.open()
    await vi.waitFor(() => expect(rs.listing).toBe('ok'))
    expect(rs.port).toBeNull()
  })

  it.each(['abc', '80', '1023', '65536', '9333.5', ''])('%j is refused in the field: nothing is sent, the daemon is not asked', async (raw) => {
    const d = daemon([9333])
    const { rs, toasts } = setup()
    rs.open()
    await vi.waitFor(() => expect(rs.port).toBe(59997))
    expect(await rs.findPort(raw)).toBe(false)
    expect(d.set).not.toHaveBeenCalled()
    expect(rs.portMsg).toEqual({ key: 'start.port.range', args: {} })
    expect(rs.finding).toBe(false)
    expect(rs.port).toBe(59997)
    expect(toasts.latest).toBeNull()
  })

  it('a port with a Chrome lists its tabs, becomes the port in use, and a toast says it is remembered', async () => {
    const d = daemon([9333])
    const { rs, toasts } = setup()
    rs.open()
    await vi.waitFor(() => expect(rs.listing).toBe('none'))
    expect(await rs.findPort(' 9333 ')).toBe(true)
    expect(d.set).toHaveBeenCalledWith(9333)
    expect(rs.targets).toEqual(TABS)
    expect(rs.listing).toBe('ok')
    expect(rs.target).toBe('T1')
    expect(rs.port).toBe(9333)
    expect(rs.portRemembered).toBe(true)
    expect(rs.portMsg).toBeNull()
    expect(toasts.latest?.text).toBe('Now using port 9333. It is remembered for next time')
  })

  it('while it looks the box says so, and cannot start', async () => {
    daemon([9333])
    const { rs } = setup()
    useRunStart().mode = 'observe'
    rs.open()
    await vi.waitFor(() => expect(rs.listing).toBe('none'))
    let release!: () => void
    const held = new Promise<void>((r) => (release = r))
    vi.spyOn(api, 'setChromePort').mockImplementation(async () => {
      await held
      return { port: 9333, remembered: true, targets: TABS }
    })
    const p = rs.findPort('9333')
    expect(rs.finding).toBe(true)
    expect(rs.canStart).toBe(false)
    release()
    await p
    expect(rs.finding).toBe(false)
    rs.pickMode('observe')
    expect(rs.canStart).toBe(true)
  })

  it('a port with no debug Chrome where none is shown only changes the not-found line: no error, nothing kept', async () => {
    const d = daemon([9333])
    const { rs, toasts } = setup()
    rs.open()
    await vi.waitFor(() => expect(rs.listing).toBe('none'))
    expect(await rs.findPort('12345')).toBe(false)
    expect(d.set).toHaveBeenCalledWith(12345)
    expect(rs.portMsg).toBeNull() // the line says it already: not twice
    expect(rs.looked).toBe(12345)
    expect(rs.port).toBe(59997)
    expect(rs.listing).toBe('none')
    expect(rs.finding).toBe(false)
    expect(toasts.latest).toBeNull()
  })

  it('a port with no Chrome leaves the tabs of the port in use as they were', async () => {
    daemon([9333], 9333)
    const { rs } = setup()
    rs.open()
    await vi.waitFor(() => expect(rs.listing).toBe('ok'))
    rs.editPort()
    expect(rs.portEditing).toBe(true)
    await rs.findPort('12345')
    expect(rs.targets).toEqual(TABS)
    expect(rs.listing).toBe('ok')
    expect(rs.portEditing).toBe(true)
    expect(rs.portMsg).toEqual({ key: 'start.port.none', args: { port: 12345 } })
    expect(rs.port).toBe(9333)
  })

  it('looking again at the port already in use says nothing new', async () => {
    daemon([9333], 9333)
    const { rs, toasts } = setup()
    rs.open()
    await vi.waitFor(() => expect(rs.listing).toBe('ok'))
    rs.editPort()
    expect(await rs.findPort('9333')).toBe(true)
    expect(toasts.latest).toBeNull()
    expect(rs.portEditing).toBe(false)
  })

  it('a daemon that does not answer is said, not a Chrome fault', async () => {
    daemon([9333])
    const { rs } = setup()
    rs.open()
    await vi.waitFor(() => expect(rs.listing).toBe('none'))
    vi.spyOn(api, 'setChromePort').mockRejectedValue(new TypeError('Failed to fetch'))
    expect(await rs.findPort('9333')).toBe(false)
    expect(rs.portMsg).toEqual({ key: 'start.port.offline', args: {} })
    expect(rs.port).toBe(59997)
  })

  it('any other refusal of the daemon is shown in its own words', async () => {
    daemon([9333])
    const { rs } = setup()
    rs.open()
    await vi.waitFor(() => expect(rs.listing).toBe('none'))
    vi.spyOn(api, 'setChromePort').mockRejectedValue(new ApiError(500, 'workspace.json is not a JSON object'))
    expect(await rs.findPort('9333')).toBe(false)
    expect(rs.portMsg).toEqual({ key: 'start.port.failed', args: { e: 'workspace.json is not a JSON object' } })
  })

  it('a listing that was out when a port was found does not undo it', async () => {
    const d = daemon([9333])
    const { rs } = setup()
    let late!: () => void
    d.targets.mockImplementationOnce(() => new Promise((_, rej) => (late = () => rej(new ApiError(503, 'late')))))
    rs.open()
    await rs.findPort('9333')
    expect(rs.listing).toBe('ok')
    late()
    await new Promise((r) => setTimeout(r))
    expect(rs.listing).toBe('ok')
    expect(rs.targets).toEqual(TABS)
  })

  it('edit and restore: the field comes and goes, the message with it', async () => {
    daemon([9333], 9333)
    const { rs } = setup()
    rs.open()
    await vi.waitFor(() => expect(rs.listing).toBe('ok'))
    expect(rs.portEditing).toBe(false)
    rs.editPort()
    expect(rs.portEditing).toBe(true)
    await rs.findPort('80')
    expect(rs.portMsg).not.toBeNull()
    rs.restorePort()
    expect(rs.portEditing).toBe(false)
    expect(rs.portMsg).toBeNull()
  })

  it('typing clears the message', async () => {
    daemon([9333])
    const { rs } = setup()
    rs.open()
    await rs.findPort('80')
    rs.clearPortMsg()
    expect(rs.portMsg).toBeNull()
  })

  it('closing the box drops the field and its message', async () => {
    daemon([9333], 9333)
    const { rs } = setup()
    rs.open()
    await vi.waitFor(() => expect(rs.listing).toBe('ok'))
    rs.editPort()
    await rs.findPort('80')
    rs.close()
    expect(rs.portEditing).toBe(false)
    expect(rs.portMsg).toBeNull()
  })
})
