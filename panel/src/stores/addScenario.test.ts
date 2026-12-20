import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api, ApiError } from '../api/client'
import { useAddScenario } from './addScenario'
import { useConnection } from './connection'

function make() {
  setActivePinia(createPinia())
  const conn = useConnection()
  conn.state = 'online'
  conn.status = [{ id: 'toy' } as never]
  return { add: useAddScenario(), conn }
}
afterEach(() => void vi.restoreAllMocks())

describe('addScenario store', () => {
  beforeEach(() => void vi.spyOn(api, 'cancelInstall').mockResolvedValue({ ok: true }))

  it('a name that cannot be one, or is in use, is said as it is typed and cannot be sent', () => {
    const { add } = make()
    add.open('new')
    expect([add.problem, add.canAdd]).toEqual([null, false])
    add.texts.new = 'a b'
    expect([add.problem?.key, add.canAdd]).toEqual(['badName', false])
    add.texts.new = 'TOY'
    expect(add.problem).toEqual({ key: 'taken', args: { s: 'toy' } })
    add.texts.new = '金幣-2'
    expect([add.problem, add.canAdd]).toEqual([null, true])
  })

  it('a name added is done: the field is a row again and empty', async () => {
    const { add } = make()
    const create = vi.spyOn(api, 'createScenario').mockResolvedValue({ id: 'coins' })
    add.open('new')
    add.texts.new = ' coins '
    await add.submit()
    expect(create).toHaveBeenCalledWith('coins')
    expect(add.done).toEqual({ id: 'coins', kind: 'new' })
    expect([add.kind, add.texts.new, add.busy]).toEqual([null, '', null])
  })

  it('a refusal keeps the text, names what is in the way, and goes once the text changes', async () => {
    const { add } = make()
    vi.spyOn(api, 'installScenario').mockRejectedValue(new ApiError(409, 'x', 'installed', 'toy'))
    add.open('install')
    add.texts.install = 'https://example.test/toy.git'
    await add.submit()
    expect(add.problem).toEqual({ key: 'installed', args: { s: 'toy' } })
    expect([add.texts.install, add.failed, add.done]).toEqual(['https://example.test/toy.git', 1, null])
    add.typed()
    expect([add.problem, add.canAdd]).toEqual([null, true])
  })

  it('a failure the panel has no words for reads as failed', async () => {
    const { add } = make()
    const install = vi.spyOn(api, 'installScenario').mockRejectedValue(new ApiError(500, 'x', 'odd'))
    add.open('install')
    add.texts.install = 'u'
    await add.submit()
    expect(add.problem?.key).toBe('failed')
    install.mockRejectedValue(new TypeError('network'))
    add.typed()
    await add.submit()
    expect(add.problem?.key).toBe('failed')
  })

  it('an install can be cancelled: no refusal is shown, and the address stays', async () => {
    const { add } = make()
    let end!: (e: unknown) => void
    vi.spyOn(api, 'installScenario').mockReturnValue(new Promise((_, no) => (end = no)))
    add.open('install')
    add.texts.install = 'https://example.test/a.git'
    const sent = add.submit()
    expect([add.busy, add.canAdd]).toEqual(['install', false])
    add.close()
    add.open('new')
    expect(add.kind).toBe('install') // work under way keeps its field
    await add.cancel()
    expect(api.cancelInstall).toHaveBeenCalledWith('https://example.test/a.git')
    end(new ApiError(409, 'x', 'cancelled'))
    await sent
    expect([add.busy, add.problem, add.failed, add.texts.install]).toEqual([null, null, 0, 'https://example.test/a.git'])
  })

  it('nothing is sent while the daemon is away', async () => {
    const { add, conn } = make()
    const create = vi.spyOn(api, 'createScenario')
    conn.state = 'offline'
    add.open('new')
    add.texts.new = 'coins'
    await add.submit()
    expect(create).not.toHaveBeenCalled()
  })
})
