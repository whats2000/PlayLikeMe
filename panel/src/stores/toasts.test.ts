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
