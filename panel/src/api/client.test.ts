import { afterEach, describe, expect, it, vi } from 'vitest'
import { i18n } from '../i18n'
import { api, ApiError, frameUrl } from './client'

function stub(status: number, body: unknown) {
  const fn = vi.fn(async () => new Response(JSON.stringify(body), { status }))
  vi.stubGlobal('fetch', fn)
  return fn
}

afterEach(() => {
  vi.unstubAllGlobals()
  i18n.global.locale.value = 'en'
})

describe('api client', () => {
  it('maps an error body to ApiError', async () => {
    stub(404, { error: 'no scenario x' })
    await expect(api.uiRun('x', undefined, 1000)).rejects.toMatchObject({ status: 404, message: 'no scenario x' })
    await expect(api.uiRun('x', undefined, 1000)).rejects.toBeInstanceOf(ApiError)
  })

  it('sends the cookie and encodes the query', async () => {
    const fn = stub(200, [])
    await api.step('toy-0001', 3)
    expect(fn).toHaveBeenCalledWith('/api/runs/toy-0001/steps/3', expect.objectContaining({ credentials: 'same-origin' }))
  })

  it('the version list is read from the scenario', async () => {
    const fn = stub(200, [])
    await api.versions('toy')
    expect(fn).toHaveBeenLastCalledWith('/api/scenarios/toy/versions', expect.objectContaining({ method: 'GET' }))
  })

  it('a draft\'s changes are asked in the panel\'s current language unless one is given', async () => {
    const fn = stub(200, { changes: [] })
    i18n.global.locale.value = 'ja'
    await api.draftChanges('toy', 2)
    expect(fn).toHaveBeenLastCalledWith('/api/scenarios/toy/drafts/2/changes?lang=ja', expect.anything())
    i18n.global.locale.value = 'zh-TW'
    await api.draftChanges('toy', 2)
    expect(fn).toHaveBeenLastCalledWith('/api/scenarios/toy/drafts/2/changes?lang=zh-TW', expect.anything())
    await api.draftChanges('toy', 2, 'en')
    expect(fn).toHaveBeenLastCalledWith('/api/scenarios/toy/drafts/2/changes?lang=en', expect.anything())
  })

  it('health asks /api/health and keeps both versions', async () => {
    const fn = stub(200, { version: '0.1.0', disk_version: null })
    expect(await api.health()).toEqual({ version: '0.1.0', disk_version: null })
    expect(fn).toHaveBeenCalledWith('/api/health', expect.anything())
  })

  it('restart posts to /api/restart and gets the version it restarts on', async () => {
    const fn = stub(202, { restarting: true, version: '0.2.0' })
    await expect(api.restart()).resolves.toEqual({ restarting: true, version: '0.2.0' })
    expect(fn).toHaveBeenCalledWith('/api/restart', expect.objectContaining({ method: 'POST' }))
  })

  it('a restart already under way is an ApiError with the daemon\'s sentence', async () => {
    stub(409, { error: 'the daemon is already restarting' })
    await expect(api.restart()).rejects.toMatchObject({ status: 409, message: 'the daemon is already restarting' })
  })

  it('posts a JSON body', async () => {
    const fn = stub(200, { run: 'toy-0003' })
    await api.startRun({ scenario: 'toy', target: 't1', mode: 'safe' })
    const [url, init] = fn.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/api/runs')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body as string)).toEqual({ scenario: 'toy', target: 't1', mode: 'safe' })
  })

  it('step answers the rules list', async () => {
    stub(200, { run: 'r', seq: 1, state: null, version: 1, rules: [{ event_id: 'e' }] })
    expect(await api.step('r', 1)).toEqual([{ event_id: 'e' }])
  })

  it('reports an unreadable error body by status', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>', { status: 502 })))
    await expect(api.health()).rejects.toMatchObject({ status: 502 })
  })

  it('frameUrl prefixes /frames/', () => {
    expect(frameUrl('run/toy-0001/f1')).toBe('/frames/run/toy-0001/f1')
  })

  it('frameUrl asks the daemon for a smaller copy when given a longest side', () => {
    expect(frameUrl('run/toy-0001/f1', 640)).toBe('/frames/run/toy-0001/f1?max=640')
  })
})

describe('the debug Chrome port', () => {
  it('reads the port in use', async () => {
    const fn = stub(200, { port: 9333, remembered: true })
    expect(await api.chromePort()).toEqual({ port: 9333, remembered: true })
    expect(fn).toHaveBeenCalledWith('/api/chrome-port', expect.objectContaining({ method: 'GET' }))
  })

  it('asks to use another with a PUT of the port alone, and no host', async () => {
    const fn = stub(200, { port: 9444, remembered: true, targets: [] })
    await api.setChromePort(9444)
    expect(fn).toHaveBeenCalledWith('/api/chrome-port', expect.objectContaining({ method: 'PUT', body: '{"port":9444}', credentials: 'same-origin' }))
  })

  it('a port with no Chrome is an ApiError carrying the daemon\'s sentence', async () => {
    stub(503, { error: 'no Chrome on debug port 12345' })
    await expect(api.setChromePort(12345)).rejects.toMatchObject({ status: 503, message: 'no Chrome on debug port 12345' })
  })
})

describe('opening the game\'s page', () => {
  it('asks what a launch would open, for one scenario', async () => {
    const fn = stub(200, { kind: 'chrome', url: null, window: [640, 360] })
    expect(await api.launchPlan('toy')).toEqual({ kind: 'chrome', url: null, window: [640, 360] })
    expect(fn).toHaveBeenCalledWith('/api/scenarios/toy/launch', expect.objectContaining({ method: 'GET' }))
  })

  it('launches with a POST of the scenario and the port alone', async () => {
    const fn = stub(200, { port: 9444, remembered: true, targets: [], tab: 'T1' })
    expect(await api.launch('toy', 9444)).toMatchObject({ port: 9444, tab: 'T1' })
    expect(fn).toHaveBeenCalledWith('/api/launch', expect.objectContaining({ method: 'POST', body: '{"scenario":"toy","port":9444}', credentials: 'same-origin' }))
  })

  it('an error keeps the code the daemon gave, which the panel words itself', async () => {
    stub(409, { error: 'port 9444 is held by something that is not a debug Chrome', code: 'port_busy' })
    await expect(api.launch('toy', 9444)).rejects.toMatchObject({ status: 409, code: 'port_busy', message: 'port 9444 is held by something that is not a debug Chrome' })
  })

  it('an error without a code has none', async () => {
    stub(503, { error: 'x' })
    await expect(api.launch('toy', 9444)).rejects.toMatchObject({ code: null })
  })
})

describe('trusting a scenario and reading its code', () => {
  it('trusts with a PUT, and cancels the install with its own call', async () => {
    const fn = stub(200, { ok: true })
    await api.trust('tile puzzle')
    expect(fn).toHaveBeenLastCalledWith('/api/scenarios/tile%20puzzle/trust', expect.objectContaining({ method: 'PUT', body: '{"trusted":true}' }))
    await api.cancelTrust('tile puzzle')
    expect(fn).toHaveBeenLastCalledWith('/api/scenarios/tile%20puzzle/trust/cancel', expect.objectContaining({ method: 'POST' }))
  })

  it('a failed install keeps why and what the installer printed', async () => {
    const said = { error: 'x', code: 'packages', why: { kind: 'not_found', package: 'grid-tools>=9' }, output: ['Resolving', 'No match'] }
    stub(502, said)
    await expect(api.trust('toy')).rejects.toMatchObject({ status: 502, code: 'packages', data: said })
  })

  it('an answer that is not an object leaves the data empty', async () => {
    stub(500, 'x')
    await expect(api.trust('toy')).rejects.toMatchObject({ code: null, data: {} })
  })

  it('reads the code of the version it is asked for', async () => {
    const fn = stub(200, { files: [], nodes: [] })
    expect(await api.scenarioCode('toy', 'draft/2')).toEqual({ files: [], nodes: [] })
    expect(fn).toHaveBeenLastCalledWith('/api/scenarios/toy/code?ref=draft%2F2', expect.objectContaining({ method: 'GET' }))
  })
})
