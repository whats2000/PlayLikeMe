import { describe, expect, it } from 'vitest'
import { outsideTaken } from '../testing/keys'
import { takenHere } from './takenHere'

describe('takenHere', () => {
  it('is false for a key nobody took', () => {
    expect(takenHere(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))).toBe(false)
  })

  it('is true once the page itself took the key', () => {
    const e = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })
    e.preventDefault()
    expect(takenHere(e)).toBe(true)
  })

  it('is true when a handler in the page takes it while it travels', () => {
    const e = new KeyboardEvent('keydown', { key: 'F8', cancelable: true, bubbles: true })
    const el = document.createElement('div')
    document.body.append(el)
    el.addEventListener('keydown', (ev) => ev.preventDefault())
    el.dispatchEvent(e)
    expect(takenHere(e)).toBe(true)
    el.remove()
  })

  // VS Code's built-in browser marks the keys VS Code binds (Esc, F8) as handled from outside the page
  it('is false for a key marked handled from outside the page', () => {
    const e = outsideTaken('Escape')
    expect(e.defaultPrevented).toBe(true)
    expect(takenHere(e)).toBe(false)
  })
})
