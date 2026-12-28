import { flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import { api, ApiError } from '../api/client'
import type { ScenarioStatus, UiRun } from '../api/contract'
import { i18n } from '../i18n'
import { useAgent } from './agent'
import { useConnection } from './connection'
import { useMarks } from './marks'
import { useRun } from './run'
import { useToasts } from './toasts'
import { useTrust } from './trust'

const SRC = 'https://example.test/someone/toy.git'
const t = i18n.global.t as unknown as (k: string, a?: Record<string, unknown>) => string
const entry = (x: Partial<ScenarioStatus> = {}) => ({ id: 'toy', run: null, run_status: null, source: SRC, trusted: false, code: true, ...x }) as ScenarioStatus

function setup(status: ScenarioStatus[] = [entry(), entry({ id: 'coins', code: false })]) {
  setActivePinia(createPinia())
  const run = useRun()
  run.doc = structuredClone(toy) as unknown as UiRun
  const conn = useConnection()
  conn.state = 'online'
  conn.status = status
  conn.live = { toy: { live: 2, going_live: null, pinned: null } }
  return { run, conn, trust: useTrust(), toasts: useToasts(), agent: useAgent(), marks: useMarks() }
}
const refusal = (code: string, data = {}, status = 409) => new ApiError(status, 'English from the engine', code, null, data)
const noPackage = () => refusal('packages', { why: { kind: 'not_found', package: 'grid-tools>=9' }, output: ['Resolving', 'No match for grid-tools>=9'] }, 502)

beforeEach(() => void (i18n.global.locale.value = 'en'))
afterEach(() => void vi.restoreAllMocks())

describe('who is asked about', () => {
  it('the scenario on screen while it is not trusted; one the engine says nothing of is not', () => {
    const { conn, trust } = setup()
    expect(trust.asked?.id).toBe('toy')
    conn.status = [entry({ trusted: true })]
    expect(trust.asked).toBeNull()
    conn.status = [{ ...entry(), trusted: undefined }]
    expect(trust.asked).toBeNull()
    conn.status = [entry({ id: 'coins' })]
    expect(trust.asked).toBeNull()
  })
})

describe('trusting', () => {
  it('is one request until the packages are in, and done as soon as it answers', async () => {
    const { trust } = setup()
    let ok!: () => void
    const call = vi.spyOn(api, 'trust').mockReturnValue(new Promise((y) => (ok = () => y({ ok: true }))))
    void trust.trust('toy')
    void trust.trust('toy')
    expect(call).toHaveBeenCalledTimes(1)
    expect(trust.at('toy').busy).toBe(true)
    expect(trust.at('coins').busy).toBe(false)
    ok()
    await flushPromises()
    // before the new list comes: the question does not show again in between
    expect(trust.asked).toBeNull()
    expect(trust.at('toy').busy).toBe(false)
  })

  it('cancelled: the question is there again, and nothing is called a failure', async () => {
    const { trust, toasts } = setup()
    let no!: (e: unknown) => void
    vi.spyOn(api, 'trust').mockReturnValue(new Promise((_, n) => (no = n)))
    const cancel = vi.spyOn(api, 'cancelTrust').mockResolvedValue({ ok: true })
    void trust.trust('toy')
    void trust.cancel('toy')
    void trust.cancel('toy')
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(trust.at('toy')).toMatchObject({ busy: true, cancelling: true })
    no(refusal('cancelled'))
    await flushPromises()
    expect(trust.at('toy')).toMatchObject({ busy: false, cancelling: false, why: null })
    expect(trust.asked?.id).toBe('toy')
    expect(toasts.items).toHaveLength(0)
  })

  it('a cancel that did not arrive can be pressed again', async () => {
    const { trust } = setup()
    vi.spyOn(api, 'trust').mockReturnValue(new Promise(() => {}))
    const cancel = vi.spyOn(api, 'cancelTrust').mockRejectedValue(new TypeError('gone'))
    void trust.trust('toy')
    await trust.cancel('toy')
    expect(trust.at('toy')).toMatchObject({ busy: true, cancelling: false })
    await trust.cancel('toy')
    expect(cancel).toHaveBeenCalledTimes(2)
  })

  it('packages that do not install: why, until it is tried again', async () => {
    const { trust } = setup()
    const call = vi.spyOn(api, 'trust').mockRejectedValueOnce(noPackage())
    await trust.trust('toy')
    expect(trust.at('toy')).toMatchObject({ busy: false, why: { kind: 'not_found', package: 'grid-tools>=9' } })
    expect(trust.asked?.id).toBe('toy')
    call.mockReturnValue(new Promise(() => {}))
    void trust.trust('toy')
    expect(trust.at('toy')).toMatchObject({ busy: true, why: null })
  })

  it.each([
    [{ kind: 'not_found', package: 'grid-tools>=9' }, 'trust.failed.not_found', { p: 'grid-tools>=9' }],
    [{ kind: 'not_found', package: null }, 'trust.failed.other', {}],
    [{ kind: 'offline', package: null }, 'trust.failed.offline', {}],
    [{ kind: 'other', package: null }, 'trust.failed.other', {}],
    [undefined, 'trust.failed.other', {}],
  ])('says %o in the panel\'s words', async (why, key, args) => {
    const { trust } = setup()
    vi.spyOn(api, 'trust').mockRejectedValue(refusal('packages', why ? { why } : {}, 502))
    await trust.trust('toy')
    expect(trust.failure('toy')).toBe(t(key, args))
  })

  it('any other refusal is said once, and the question stays', async () => {
    const { trust, toasts } = setup()
    vi.spyOn(api, 'trust').mockRejectedValue(new ApiError(500, 'odd'))
    await trust.trust('toy')
    expect(toasts.latest!.text).toBe(t('runs.keep.failed', { e: 'odd' }))
    expect(trust.at('toy')).toMatchObject({ busy: false, why: null })
  })

  it('a dropped connection is not called a failure: the bar asks again, and the press joins the same install', async () => {
    const { conn, trust, toasts } = setup()
    const call = vi.spyOn(api, 'trust').mockImplementationOnce(async () => {
      conn.state = 'offline'
      throw new TypeError('Failed to fetch')
    })
    await trust.trust('toy')
    expect(toasts.items).toHaveLength(0)
    expect(trust.at('toy').busy).toBe(false)
    await trust.trust('toy') // offline: nothing is sent
    expect(call).toHaveBeenCalledTimes(1)
    conn.state = 'online'
    call.mockResolvedValue({ ok: true })
    await trust.trust('toy')
    expect(call).toHaveBeenCalledTimes(2)
  })

  it('what failed goes with its scenario', async () => {
    const { conn, trust } = setup()
    vi.spyOn(api, 'trust').mockRejectedValue(noPackage())
    await trust.trust('toy')
    conn.status = [entry({ id: 'coins' })]
    await flushPromises()
    conn.status = [entry()]
    expect(trust.at('toy').why).toBeNull()
  })
})

describe('asking the agent', () => {
  it('to look: the question and where the code is, once, after the words already there', () => {
    const { trust, agent } = setup()
    agent.text = 'mine'
    trust.askAi('toy')
    trust.askAi('toy')
    expect(agent.text).toBe(`mine\n${t('trust.askShort')}\n${t('trust.askWhere', { p: 'scenarios/toy/nodes/', v: 2, u: 'example.test/someone/toy.git' })}`)
    expect(agent.open).toBe(true)
  })

  it('about a failed install: a mark on the failure with the reason, and what the installer printed', async () => {
    const { trust, agent, marks } = setup()
    vi.spyOn(api, 'trust').mockRejectedValue(noPackage())
    await trust.trust('toy')
    trust.debug('toy')
    expect(marks.marks.map((m) => m.target)).toEqual([{ kind: 'dom', ref: 'install:toy', name: t('trust.failMark') }])
    expect(agent.text).toBe(`@image1 ${t('trust.debugSay', { r: trust.failure('toy') })}`)
    expect(agent.preview).toContain('No match for grid-tools>=9\n</install>')
    vi.spyOn(api, 'trust').mockRejectedValue(refusal('packages', { why: { kind: 'not_found', package: 'grid-tools>=9' }, output: ['Later'] }, 502))
    await trust.trust('toy')
    trust.debug('toy') // the same reason: it is all there, with what was printed last
    expect(agent.preview).toContain('Later')
    expect(marks.marks).toHaveLength(1)
    expect(agent.text.split('\n')).toHaveLength(1)
  })

  it('the output stays with the mark though the bar has moved on, and goes with it', async () => {
    const { trust, agent, marks } = setup()
    const call = vi.spyOn(api, 'trust').mockRejectedValueOnce(noPackage())
    await trust.trust('toy')
    trust.debug('toy')
    call.mockResolvedValue({ ok: true })
    await trust.trust('toy')
    expect(agent.preview).toContain('No match for grid-tools>=9')
    marks.remove(1)
    expect(agent.preview).not.toContain('<install')
  })

  it('tried again and failed in another way: the mark carries the newer output', async () => {
    const { trust, agent, marks } = setup()
    const call = vi.spyOn(api, 'trust').mockRejectedValueOnce(noPackage())
    await trust.trust('toy')
    trust.debug('toy')
    call.mockRejectedValueOnce(refusal('packages', { why: { kind: 'offline', package: null }, output: ['No route'] }, 502))
    await trust.trust('toy')
    trust.debug('toy')
    expect(marks.marks).toHaveLength(1)
    expect(agent.preview).toContain('No route')
    expect(agent.preview).not.toContain('No match for')
    expect(agent.text).toContain(t('trust.failed.offline'))
  })
})
