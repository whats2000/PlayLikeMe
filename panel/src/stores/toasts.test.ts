import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TOAST_MS, useToasts } from './toasts'

beforeEach(() => {
  setActivePinia(createPinia())
  vi.useFakeTimers()
})
afterEach(() => vi.useRealTimers())

describe('panel toasts', () => {
  it('a toast is a sentence, with an action when it can be undone; a repeat is a new toast', () => {
    const toasts = useToasts()
    expect(toasts.latest).toBeNull()
    toasts.show('Draft sent back')
    expect(toasts.latest).toMatchObject({ text: 'Draft sent back', undo: null, label: '' })
    const undo = vi.fn()
    toasts.show('v2 is going live', { undo, label: 'Withdraw' })
    expect(toasts.latest).toMatchObject({ text: 'v2 is going live', undo, label: 'Withdraw' })
    const n = toasts.latest!.n
    toasts.show('v2 is going live', { undo, label: 'Withdraw' })
    expect(toasts.latest!.n).toBe(n + 1)
  })

  it('several stay on screen at once, oldest first, each going after 6 s of its own', () => {
    const toasts = useToasts()
    expect(TOAST_MS).toBe(6000)
    toasts.show('one')
    vi.advanceTimersByTime(2000)
    toasts.show('two')
    expect(toasts.items.map((x) => x.text)).toEqual(['one', 'two'])
    vi.advanceTimersByTime(4000)
    expect(toasts.items.map((x) => x.text)).toEqual(['two'])
    vi.advanceTimersByTime(2000)
    expect(toasts.items).toEqual([])
  })

  it('an action that returns a promise keeps its toast, busy, until the promise settles; past its time too', async () => {
    const toasts = useToasts()
    let done!: () => void
    const n = toasts.show('Handed to the agent', { undo: () => new Promise<void>((r) => { done = r }), label: 'Undo', busy: 'Taking back…' })
    toasts.act(n)
    expect(toasts.latest).toMatchObject({ n, working: true, busy: 'Taking back…' })
    vi.advanceTimersByTime(TOAST_MS + 1000)
    expect(toasts.latest?.n).toBe(n)
    done()
    await vi.runAllTimersAsync()
    expect(toasts.items).toEqual([])
  })

  it('an action that returns nothing takes its toast away at once', () => {
    const toasts = useToasts()
    const undo = vi.fn()
    const n = toasts.show('Draft sent back', { undo, label: 'Restore' })
    toasts.act(n)
    expect(undo).toHaveBeenCalledOnce()
    expect(toasts.items).toEqual([])
  })
})

describe('a toast the author must act on', () => {
  it('stays until dismissed or resolved: clear takes away only that toast', () => {
    const toasts = useToasts()
    toasts.show('v2 is going live')
    expect(toasts.latest?.stay).toBe(false)
    const n = toasts.show('Could not load the run', { stay: true })
    expect(toasts.latest).toMatchObject({ text: 'Could not load the run', stay: true, n })
    vi.advanceTimersByTime(TOAST_MS * 3)
    expect(toasts.items.map((x) => x.n)).toEqual([n])
    toasts.clear(n)
    expect(toasts.items).toEqual([])
    const m = toasts.show('Could not load the run', { stay: true })
    toasts.show('Draft sent back')
    toasts.clear(m)
    expect(toasts.items.map((x) => x.text)).toEqual(['Draft sent back'])
  })
})

describe('a toast whose going does something', () => {
  it('gone runs when the toast leaves on its own or by ×, never after its action', async () => {
    const toasts = useToasts()
    const gone = vi.fn()
    toasts.show('Draft 3 deleted for good', { undo: () => {}, label: 'Undo', gone })
    vi.advanceTimersByTime(TOAST_MS - 1)
    expect(gone).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(gone).toHaveBeenCalledTimes(1)

    const byX = vi.fn()
    toasts.clear(toasts.show('Draft 4 deleted for good', { undo: () => {}, label: 'Undo', gone: byX }))
    expect(byX).toHaveBeenCalledTimes(1)

    const undone = vi.fn()
    toasts.act(toasts.show('Draft 5 deleted for good', { undo: () => {}, label: 'Undo', gone: undone }))
    await vi.runAllTimersAsync()
    expect(undone).not.toHaveBeenCalled()
    expect(toasts.items).toEqual([])
  })
})
