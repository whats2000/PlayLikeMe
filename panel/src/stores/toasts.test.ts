import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useToasts } from './toasts'

beforeEach(() => setActivePinia(createPinia()))

describe('panel toasts', () => {
  it('a toast is a sentence, with an action when it can be undone; a repeat is a new toast', () => {
    const toasts = useToasts()
    expect(toasts.current).toBeNull()
    toasts.show('Draft sent back')
    expect(toasts.current).toMatchObject({ text: 'Draft sent back', undo: null, label: '' })
    const undo = vi.fn()
    toasts.show('v2 is going live', { undo, label: 'Withdraw' })
    expect(toasts.current).toMatchObject({ text: 'v2 is going live', undo, label: 'Withdraw' })
    const n = toasts.current!.n
    toasts.show('v2 is going live', { undo, label: 'Withdraw' })
    expect(toasts.current!.n).toBe(n + 1)
  })
})

describe('a toast the author must act on', () => {
  it('stays until dismissed or resolved: clear takes it away only while it is the one on screen', () => {
    const toasts = useToasts()
    toasts.show('v2 is going live')
    expect(toasts.current?.stay).toBe(false)
    const n = toasts.show('Could not load the run', { stay: true })
    expect(toasts.current).toMatchObject({ text: 'Could not load the run', stay: true, n })
    toasts.clear(n - 1)
    expect(toasts.current?.n).toBe(n)
    toasts.clear(n)
    expect(toasts.current).toBeNull()
    const m = toasts.show('Could not load the run', { stay: true })
    toasts.show('Draft sent back')
    toasts.clear(m)
    expect(toasts.current?.text).toBe('Draft sent back')
  })
})
