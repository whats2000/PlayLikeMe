import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { initTheme, setTheme, theme } from './useTheme'

// a controllable prefers-color-scheme: dark
let sysDark = false
const listeners = new Set<() => void>()
function stubMedia() {
  vi.stubGlobal('matchMedia', (q: string) => ({
    get matches() {
      return q.includes('dark') && sysDark
    },
    addEventListener: (_: string, f: () => void) => listeners.add(f),
    removeEventListener: (_: string, f: () => void) => listeners.delete(f),
  }))
}
const flip = (dark: boolean) => {
  sysDark = dark
  listeners.forEach((f) => f())
}
const isDark = () => document.documentElement.classList.contains('dark')
let off: () => void

beforeEach(() => {
  localStorage.clear()
  sysDark = false
  listeners.clear()
  document.documentElement.classList.remove('dark')
  stubMedia()
})
afterEach(() => {
  off?.()
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('useTheme', () => {
  it('nothing saved: follows the system, and keeps following it live', () => {
    sysDark = true
    off = initTheme()
    expect(theme.value).toBe('')
    expect(isDark()).toBe(true)
    flip(false)
    expect(isDark()).toBe(false)
    flip(true)
    expect(isDark()).toBe(true)
  })

  it('a saved "light" overrides a dark system, and the system no longer moves it', () => {
    localStorage.setItem('plm.theme', '"light"')
    sysDark = true
    off = initTheme()
    expect(theme.value).toBe('light')
    expect(isDark()).toBe(false)
    flip(false)
    flip(true)
    expect(isDark()).toBe(false)
  })

  it('a saved "dark" overrides a light system', () => {
    localStorage.setItem('plm.theme', '"dark"')
    off = initTheme()
    expect(isDark()).toBe(true)
  })

  it('an invalid saved value counts as "" (follow the system)', () => {
    localStorage.setItem('plm.theme', '"sepia"')
    sysDark = true
    off = initTheme()
    expect(theme.value).toBe('')
    expect(isDark()).toBe(true)
    localStorage.setItem('plm.theme', '{bad')
    off()
    off = initTheme()
    expect(theme.value).toBe('')
  })

  it('setTheme applies at once and is remembered as JSON under plm.theme', () => {
    off = initTheme()
    setTheme('dark')
    expect(theme.value).toBe('dark')
    expect(isDark()).toBe(true)
    expect(localStorage.getItem('plm.theme')).toBe('"dark"')
    setTheme('')
    expect(isDark()).toBe(false)
    expect(localStorage.getItem('plm.theme')).toBe('""')
  })

  it('choosing "" again follows the system from then on', () => {
    off = initTheme()
    setTheme('light')
    flip(true)
    expect(isDark()).toBe(false)
    setTheme('')
    expect(isDark()).toBe(true)
    flip(false)
    expect(isDark()).toBe(false)
  })

  it('the stop function removes the system listener', () => {
    off = initTheme()
    expect(listeners.size).toBe(1)
    off()
    expect(listeners.size).toBe(0)
  })
})
