import { describe, expect, it } from 'vitest'
import { History } from './history'

describe('History', () => {
  it('undo and redo step through what was pushed; a push after an undo drops the redo', () => {
    const h = new History('a')
    h.push('b')
    h.push('c')
    expect(h.undo()).toBe('b')
    expect(h.undo()).toBe('a')
    expect(h.undo()).toBeNull()
    expect(h.redo()).toBe('b')
    h.push('x')
    expect(h.redo()).toBeNull()
    expect(h.undo()).toBe('b')
  })

  it('runs of one kind of edit within a second are one step', () => {
    const h = new History('')
    h.push('h', 'type', 0)
    h.push('he', 'type', 300)
    h.push('hey', 'type', 600)
    h.push('hey!', 'mark', 700)
    h.push('hey!?', 'type', 2000)
    expect(h.undo()).toBe('hey!')
    expect(h.undo()).toBe('hey')
    expect(h.undo()).toBe('')
  })

  it('reset starts again from a state', () => {
    const h = new History(1)
    h.push(2)
    h.reset(5)
    expect(h.now).toBe(5)
    expect(h.undo()).toBeNull()
  })
})
