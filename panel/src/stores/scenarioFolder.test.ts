import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api, ApiError } from '../api/client'
import { i18n } from '../i18n'
import { useConnection } from './connection'
import { useScenarioFolder } from './scenarioFolder'
import { useToasts } from './toasts'

function make() {
  setActivePinia(createPinia())
  const conn = useConnection()
  conn.state = 'online'
  conn.status = [{ id: 'toy' }, { id: 'coins', run: 'coins-0001', run_status: 'paused' }, { id: 'other', run: 'other-0001', run_status: 'stopped' }] as never
  return { conn, folder: useScenarioFolder(), toasts: useToasts() }
}
const t = i18n.global.t
beforeEach(() => void (i18n.global.locale.value = 'en'))
afterEach(() => void vi.restoreAllMocks())

describe('the folder of scenarios', () => {
  it('keeps the one on screen and one that runs', async () => {
    const { folder } = make()
    const del = vi.spyOn(api, 'deleteScenario').mockResolvedValue({ ok: true })
    expect([folder.kept('toy', 'toy'), folder.kept('coins', 'toy'), folder.kept('other', 'toy')]).toEqual(['delViewed', 'delRunning', null])
    expect(await folder.remove('toy', 'toy')).toBe(false)
    expect(await folder.remove('coins', 'toy')).toBe(false)
    expect(del).not.toHaveBeenCalled()
  })

  it('deletes at once, and the toast undoes it', async () => {
    const { folder, toasts } = make()
    vi.spyOn(api, 'deleteScenario').mockResolvedValue({ ok: true })
    const undo = vi.spyOn(api, 'undeleteScenario').mockResolvedValue({ ok: true })
    expect(await folder.remove('other', 'toy')).toBe(true)
    expect(toasts.latest).toMatchObject({ text: t('runs.keep.deleted', { s: 'other' }), label: t('runs.keep.undo') })
    toasts.act(toasts.latest!.n)
    expect(undo).toHaveBeenCalledWith('other')
    await vi.waitFor(() => expect(toasts.items).toHaveLength(0))
  })

  it('says why when the daemon keeps it, in words where it has them', async () => {
    const { folder, toasts } = make()
    const del = vi.spyOn(api, 'deleteScenario').mockRejectedValue(new ApiError(409, 'x', 'inUse', 'other'))
    expect(await folder.remove('other', 'toy')).toBe(false)
    expect(toasts.latest!.text).toBe(t('runs.keep.err.inUse', { s: 'other' }))
    del.mockRejectedValue(new ApiError(500, 'odd'))
    await folder.remove('other', 'toy')
    expect(toasts.latest!.text).toBe(t('runs.keep.failed', { e: 'odd' }))
    expect(folder.deleting).toBeNull()
  })

  it('asks the engine to delete for good only where the disk has no recycle bin', async () => {
    const { conn, folder } = make()
    conn.status = [{ id: 'other', bin: false }, { id: 'toy' }] as never
    const del = vi.spyOn(api, 'deleteScenario').mockResolvedValue({ ok: true, bin: false })
    await folder.remove('other', 'toy')
    expect(del).toHaveBeenLastCalledWith('other', true)
    conn.status = [{ id: 'other' }, { id: 'toy' }] as never
    await folder.remove('other', 'toy')
    expect(del).toHaveBeenLastCalledWith('other', false)
  })

  it('when the engine finds no recycle bin the list missed, nothing goes and the next delete counts as asked', async () => {
    const { folder, toasts } = make()
    const del = vi.spyOn(api, 'deleteScenario').mockRejectedValueOnce(new ApiError(409, 'x', 'forGood'))
    expect(folder.noBin('other')).toBe(false)
    expect(await folder.remove('other', 'toy')).toBe(false)
    expect(toasts.latest!.text).toBe(t('runs.keep.err.forGood', { s: '' }))
    expect(folder.noBin('other')).toBe(true)
    del.mockResolvedValue({ ok: true, bin: false })
    await folder.remove('other', 'toy')
    expect(del).toHaveBeenLastCalledWith('other', true)
  })

  it('a reading nobody asked for fails quietly; one asked for says so', async () => {
    const { folder, toasts } = make()
    vi.spyOn(api, 'rereadScenarios').mockRejectedValue(new Error('gone'))
    await folder.reread(true)
    expect(toasts.items).toHaveLength(0)
    await folder.reread()
    expect(toasts.items).toHaveLength(1)
    expect(folder.rereading).toBe(false)
  })

  it('asks nothing of a daemon that is away', async () => {
    const { conn, folder } = make()
    conn.state = 'offline'
    const calls = [vi.spyOn(api, 'rereadScenarios'), vi.spyOn(api, 'openScenarios'), vi.spyOn(api, 'deleteScenario')]
    await folder.reread()
    await folder.show()
    await folder.remove('other', 'toy')
    for (const c of calls) expect(c).not.toHaveBeenCalled()
  })

  it('on a disk with no recycle bin the toast only says it is deleted: nothing could undo it', async () => {
    const { conn, folder, toasts } = make()
    conn.status = [{ id: 'toy' }, { id: 'usb', bin: false }] as never
    expect([folder.noBin('usb'), folder.noBin('toy')]).toEqual([true, false])
    vi.spyOn(api, 'deleteScenario').mockResolvedValue({ ok: true, bin: false })
    expect(await folder.remove('usb', 'toy')).toBe(true)
    expect(toasts.latest).toMatchObject({ text: t('runs.keep.deleted', { s: 'usb' }) })
    expect([toasts.latest!.label, toasts.latest!.undo]).toEqual(['', null])
    expect(toasts.latest!.text).not.toMatch(/bin/i)
  })

  it('the daemon has the last word on whether it can be undone', async () => {
    const { folder, toasts } = make()
    vi.spyOn(api, 'deleteScenario').mockResolvedValue({ ok: true, bin: false })
    await folder.remove('other', 'toy')
    expect([toasts.latest!.label, toasts.latest!.undo]).toEqual(['', null])
  })
})
