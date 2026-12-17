import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import { api, ApiError } from '../api/client'
import type { LaunchPlan, Target, UiRun } from '../api/contract'
import { i18n } from '../i18n'
import { useConnection } from './connection'
import { useRun } from './run'
import { useRunStart } from './runStart'
import { useToasts } from './toasts'

const GAME: Target = { id: 'T1', title: 'Toy game', url: 'https://example.test/game' }
const BLANK: Target = { id: 'B1', title: 'New tab', url: 'about:blank' }
const PLAN: LaunchPlan = { kind: 'chrome', url: 'https://example.test/game', window: [540, 830], default: { url: 'https://example.test/game', window: [540, 830] } }

/** a daemon with no debug Chrome until a launch succeeds */
function daemon(opts: { tab?: Target; port?: number } = {}) {
  const tab = opts.tab ?? GAME
  const state = { open: false }
  vi.spyOn(api, 'targets').mockImplementation(async () => {
    if (!state.open) throw new ApiError(503, 'no Chrome on debug port 59997')
    return [tab]
  })
  vi.spyOn(api, 'chromePort').mockResolvedValue({ port: 59997, remembered: false })
  vi.spyOn(api, 'launchPlan').mockResolvedValue(PLAN)
  const launch = vi.spyOn(api, 'launch').mockImplementation(async (_s, port) => {
    state.open = true
    return { port: opts.port ?? port, remembered: true, targets: [tab], tab: tab.id }
  })
  const startRun = vi.spyOn(api, 'startRun')
  return { state, launch, startRun }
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

async function opened() {
  const d = daemon()
  const s = setup()
  s.rs.open()
  await vi.waitFor(() => expect(s.rs.listing).toBe('none'))
  await vi.waitFor(() => expect(s.rs.plan).not.toBeNull())
  return { d, ...s }
}

describe('what the box says a launch opens', () => {
  it('opening the box reads the scenario\'s page and window, from the daemon', async () => {
    const { d, rs } = await opened()
    expect(api.launchPlan).toHaveBeenCalledWith('toy')
    expect(rs.plan).toEqual(PLAN)
    expect(d.launch).not.toHaveBeenCalled() // reading it opens nothing
  })

  it('a box opened before the scenario is known reads it once it is', async () => {
    daemon()
    setActivePinia(createPinia())
    useConnection().state = 'online'
    const rs = useRunStart()
    rs.open()
    expect(api.launchPlan).not.toHaveBeenCalled()
    useRun().doc = structuredClone(toy) as unknown as UiRun
    await vi.waitFor(() => expect(rs.plan).toEqual(PLAN))
  })

  it('a daemon that cannot say leaves it unknown and the launch possible', async () => {
    daemon()
    vi.spyOn(api, 'launchPlan').mockRejectedValue(new ApiError(400, 'x'))
    const { rs } = setup()
    rs.open()
    await vi.waitFor(() => expect(rs.listing).toBe('none'))
    expect(rs.plan).toBeNull()
    expect(rs.canLaunch).toBe(true)
  })
})

describe('launching', () => {
  it('asks the daemon for the scenario and the port typed, chooses the tab it opened and remembers the port', async () => {
    const { d, rs, toasts } = await opened()
    expect(await rs.launch(' 9444 ')).toBe(true)
    expect(d.launch).toHaveBeenCalledWith('toy', 9444)
    expect(rs.targets).toEqual([GAME])
    expect(rs.listing).toBe('ok')
    expect(rs.target).toBe('T1')
    expect(rs.launched).toBe('T1')
    expect(rs.port).toBe(9444)
    expect(rs.portRemembered).toBe(true)
    expect(rs.portMsg).toBeNull()
    expect(rs.landed).toBe(1)
    expect(toasts.latest).toBeNull() // the port is the one that was typed: nothing to say
  })

  it('starts no run and sends nothing to the game', async () => {
    const { d, rs } = await opened()
    rs.pickMode('observe')
    await rs.launch('9444')
    expect(d.startRun).not.toHaveBeenCalled()
    expect(rs.phase).toBe('idle')
    expect(rs.canStart).toBe(true) // 開始 is now the next press, and it is the author's
  })

  it('says it when Chrome ended on another port than the one typed (the profile was open there)', async () => {
    const d = daemon({ port: 9777 })
    const { rs, toasts } = setup()
    rs.open()
    await vi.waitFor(() => expect(rs.listing).toBe('none'))
    await rs.launch('9444')
    expect(d.launch).toHaveBeenCalledWith('toy', 9444)
    expect(rs.port).toBe(9777)
    expect(toasts.latest?.text).toBe('Now using port 9777; it is remembered for next time')
  })

  it('is on while the daemon works: one at a time, and nothing else starts or looks meanwhile', async () => {
    const { d, rs } = await opened()
    let release!: () => void
    const held = new Promise<void>((r) => (release = r))
    d.launch.mockImplementationOnce(async (_s, port) => {
      await held
      d.state.open = true
      return { port, remembered: true, targets: [GAME], tab: 'T1' }
    })
    const first = rs.launch('9444')
    expect(rs.launching).toBe(true)
    expect(rs.canLaunch).toBe(false)
    expect(rs.canStart).toBe(false)
    expect(await rs.launch('9444')).toBe(false) // a second press does not send a second request
    expect(d.launch).toHaveBeenCalledTimes(1)
    const set = vi.spyOn(api, 'setChromePort')
    expect(await rs.findPort('9555')).toBe(false) // nor another port looked at meanwhile
    expect(set).not.toHaveBeenCalled()
    release()
    expect(await first).toBe(true)
    expect(rs.launching).toBe(false)
  })

  it('goes on when the box closes, and reopening shows it', async () => {
    const { d, rs } = await opened()
    let release!: () => void
    const held = new Promise<void>((r) => (release = r))
    d.launch.mockImplementationOnce(async (_s, port) => {
      await held
      d.state.open = true
      return { port, remembered: true, targets: [GAME], tab: 'T1' }
    })
    const p = rs.launch('9444')
    rs.close() // Esc, or a click outside
    expect(rs.launching).toBe(true)
    rs.open()
    expect(rs.launching).toBe(true) // reopened: still opening, and 啟動中… is what it shows
    release()
    await p
    expect(rs.targets).toEqual([GAME])
    expect(rs.target).toBe('T1')
  })

  it('a failure that comes while the box is closed is there when it is opened again', async () => {
    const { d, rs } = await opened()
    let fail!: () => void
    d.launch.mockImplementationOnce(() => new Promise((_, rej) => (fail = () => rej(new ApiError(503, 'x', 'no_chrome')))))
    const p = rs.launch('9444')
    rs.close()
    fail()
    await p
    rs.open()
    expect(rs.portMsg).toEqual({ key: 'start.launchErr.noChrome', args: {} })
  })

  it.each(['80', 'abc', '65536', '12.5', ''])('%j is not sent: the range is said', async (raw) => {
    const { d, rs } = await opened()
    expect(await rs.launch(raw)).toBe(false)
    expect(d.launch).not.toHaveBeenCalled()
    expect(rs.portMsg).toEqual({ key: 'start.port.range', args: {} })
    expect(rs.launching).toBe(false)
  })

  it.each([
    ['bad_port', 400, { key: 'start.port.range', args: {} }],
    ['port_busy', 409, { key: 'start.port.busy', args: { port: 9444 } }],
    ['no_chrome', 503, { key: 'start.launchErr.noChrome', args: {} }],
    ['timeout', 504, { key: 'start.launchErr.timeout', args: { port: 9444 } }],
    ['profile_open', 409, { key: 'start.launchErr.profileOpen', args: {} }],
    ['launching', 409, { key: 'start.launchErr.launching', args: {} }],
  ])('%s is worded by the panel, never shown as the daemon\'s English', async (code, status, said) => {
    const { d, rs } = await opened()
    d.launch.mockRejectedValue(new ApiError(status, 'some English sentence', code))
    expect(await rs.launch('9444')).toBe(false)
    expect(rs.portMsg).toEqual(said)
    expect(rs.launching).toBe(false)
    expect(rs.targets).toEqual([])
    expect(rs.launched).toBeNull()
  })

  it('a refusal without a code shows the daemon\'s sentence, a daemon that does not answer says so', async () => {
    const { d, rs } = await opened()
    d.launch.mockRejectedValueOnce(new ApiError(500, 'workspace.json is not a JSON object'))
    await rs.launch('9444')
    expect(rs.portMsg).toEqual({ key: 'start.port.failed', args: { e: 'workspace.json is not a JSON object' } })
    d.launch.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await rs.launch('9444')
    expect(rs.portMsg).toEqual({ key: 'start.port.offline', args: {} })
  })

  it('cannot start while the daemon is disconnected or without a scenario', async () => {
    const { rs } = await opened()
    useConnection().state = 'offline'
    expect(rs.canLaunch).toBe(false)
    useConnection().state = 'online'
    expect(rs.canLaunch).toBe(true)
    useRun().doc = null
    expect(rs.canLaunch).toBe(false)
  })
})

describe('the tab a launch opened', () => {
  it('while it shows no page the list is waiting for one; a page ends it', async () => {
    const d = daemon({ tab: BLANK })
    const { rs } = setup()
    rs.open()
    await vi.waitFor(() => expect(rs.listing).toBe('none'))
    expect(rs.waitingForPage).toBe(false)
    await rs.launch('9444')
    expect(rs.launched).toBe('B1')
    expect(rs.waitingForPage).toBe(true)
    d.state.open = true
    vi.mocked(api.targets).mockResolvedValue([{ id: 'B1', title: 'Toy game', url: 'https://example.test/game' }])
    await rs.refreshTargets(true)
    expect(rs.waitingForPage).toBe(false)
    expect(rs.target).toBe('B1') // the chosen tab stays chosen as its page arrives
  })

  it('a quiet listing does not flicker the box into "listing…"', async () => {
    const { rs } = await opened()
    await rs.launch('9444')
    const seen: string[] = []
    const stop = (await import('vue')).watch(() => rs.listing, (v) => void seen.push(v))
    await rs.refreshTargets(true)
    stop()
    expect(seen).toEqual([])
  })

  it('a tab that was already blank, or that no launch opened, is no reason to wait', async () => {
    daemon()
    vi.spyOn(api, 'targets').mockResolvedValue([BLANK])
    const { rs } = setup()
    rs.open()
    await vi.waitFor(() => expect(rs.listing).toBe('ok'))
    expect(rs.waitingForPage).toBe(false)
  })

  it('closing the tab ends the wait', async () => {
    const d = daemon({ tab: BLANK })
    const { rs } = setup()
    rs.open()
    await vi.waitFor(() => expect(rs.listing).toBe('none'))
    await rs.launch('9444')
    expect(rs.waitingForPage).toBe(true)
    vi.mocked(api.targets).mockResolvedValue([GAME])
    await rs.refreshTargets(true)
    expect(d.launch).toHaveBeenCalledTimes(1)
    expect(rs.waitingForPage).toBe(false)
  })
})
