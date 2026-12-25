import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import { api } from '../api/client'
import type { UiRun } from '../api/contract'
import { useCanvas } from './canvas'
import { useConnection } from './connection'
import { useLog } from './log'
import { useMarks } from './marks'
import { RESTORE_KEY, useReload } from './reload'
import { useRun } from './run'
import { useSelection } from './selection'
import { useToasts } from './toasts'

const doc = () => structuredClone(toy) as unknown as UiRun
let reload: ReturnType<typeof vi.fn>
beforeEach(() => {
  setActivePinia(createPinia())
  vi.useFakeTimers()
  reload = vi.fn()
  vi.stubGlobal('location', { ...location, reload })
  sessionStorage.clear()
  vi.spyOn(api, 'health').mockResolvedValue({ version: '1', disk_version: '1' })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('a rebuilt panel reloads when the author is idle', () => {
  it('reloads at once when nothing is going on, saying so', () => {
    const r = useReload()
    r.uiChanged()
    expect(reload).toHaveBeenCalledOnce()
    expect(useToasts().latest?.text).toBe('The panel was updated')
  })

  it('waits while a drag, typing or marking goes on, says it waits once, then reloads', () => {
    const r = useReload()
    const marks = useMarks()
    marks.picking = true
    r.uiChanged()
    r.uiChanged()
    expect(reload).not.toHaveBeenCalled()
    expect(useToasts().items.map((x) => x.text)).toEqual(['The panel was updated: it reloads when you stop'])
    vi.advanceTimersByTime(2000)
    expect(reload).not.toHaveBeenCalled()
    marks.picking = false
    vi.advanceTimersByTime(800)
    expect(reload).toHaveBeenCalledOnce()
  })

  it('a pressed pointer or a focused text field counts as busy', () => {
    const r = useReload()
    document.dispatchEvent(new PointerEvent('pointerdown', { button: 0 }))
    r.uiChanged()
    expect(reload).not.toHaveBeenCalled()
    document.dispatchEvent(new PointerEvent('pointerup', { button: 0 }))
    const ta = document.createElement('textarea')
    document.body.append(ta)
    ta.focus()
    vi.advanceTimersByTime(800)
    expect(reload).not.toHaveBeenCalled()
    ta.blur()
    ta.remove()
    vi.advanceTimersByTime(800)
    expect(reload).toHaveBeenCalledOnce()
  })

  it('keeps scenario, run, step, level, selection, log and views, and puts them back after the reload', async () => {
    vi.spyOn(api, 'uiRun').mockResolvedValue(doc())
    const run = useRun()
    await run.load('toy', 'toy-0001')
    run.select(3)
    useLog().open = true
    useCanvas().enterState('list')
    useCanvas().saveView({ kind: 'state', id: 'list' }, { offset: [10, 20], scale: 1.5 })
    useSelection().set([{ kind: 'state', id: 'list' } as never])
    useReload().uiChanged()
    const saved = JSON.parse(sessionStorage.getItem(RESTORE_KEY)!)
    expect(saved).toMatchObject({ scenario: 'toy', run: 'toy-0001', step: 3, follow: false, log: true, level: { kind: 'state', id: 'list' } })

    // the page after the reload
    setActivePinia(createPinia())
    const uiRun = vi.spyOn(api, 'uiRun').mockResolvedValue(doc())
    vi.spyOn(api, 'status').mockResolvedValue([{ id: 'other' } as never, { id: 'toy' } as never])
    const r2 = useRun()
    await r2.start('')
    expect(uiRun).toHaveBeenLastCalledWith('toy', 'toy-0001', 900_000)
    useReload().restore()
    expect(r2.index).toBe(3)
    expect(r2.follow).toBe(false)
    expect(useLog().open).toBe(true)
    expect(useCanvas().level).toEqual({ kind: 'state', id: 'list' })
    expect(useCanvas().viewOf({ kind: 'state', id: 'list' })).toEqual({ offset: [10, 20], scale: 1.5 })
    expect(useSelection().items).toEqual([{ kind: 'state', id: 'list' }])
    expect(sessionStorage.getItem(RESTORE_KEY)).toBeNull()
  })

  it('the connection hands ui_changed to its listeners and no longer reloads by itself', () => {
    const c = useConnection()
    const seen = vi.fn()
    c.on('ui_changed', seen)
    c.receive({ type: 'ui_changed' } as never)
    expect(seen).toHaveBeenCalledOnce()
    expect(reload).not.toHaveBeenCalled()
  })
})
