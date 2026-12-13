import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import { useLayout } from './layout'

beforeEach(() => {
  localStorage.clear()
  setActivePinia(createPinia())
})
afterEach(() => localStorage.clear())

describe('layout store', () => {
  it('corrupt prefs fall back to defaults', () => {
    localStorage['plm.layout'] = '{bad'
    const l = useLayout()
    expect(l.preferredDock).toBe('right')
    expect(l.inspectorOpen).toBe(true)
    expect(l.sizes.inspectorSide).toBe(380)
  })

  it('a stale entry with the wrong shape is ignored', () => {
    localStorage['plm.layout'] = JSON.stringify({ preferredDock: 'top', sizes: { inspectorSide: 'wide' } })
    const l = useLayout()
    expect(l.preferredDock).toBe('right')
    expect(l.sizes.inspectorSide).toBe(380)
  })

  it('dock follows the width and the preferred side', () => {
    const l = useLayout()
    l.width = 1200
    expect(l.dock).toBe('right')
    l.width = 750
    expect(l.dock).toBe('bottom')
    l.width = 1200
    l.setDock('left')
    expect(l.dock).toBe('left')
  })

  it('open, close and toggle; closing restores a maximised inspector', () => {
    const l = useLayout()
    l.close()
    expect(l.inspectorOpen).toBe(false)
    l.toggle()
    expect(l.inspectorOpen).toBe(true)
    l.maximised = true
    l.close()
    expect(l.inspectorOpen).toBe(false)
    expect(l.maximised).toBe(false)
    l.open()
    expect(l.inspectorOpen).toBe(true)
  })

  it('a dock change cancels maximise', () => {
    const l = useLayout()
    l.width = 1200
    l.maximised = true
    l.setDock('bottom')
    expect(l.maximised).toBe(false)
  })

  it('sizes, dock and open state persist across a reload', async () => {
    const l = useLayout()
    l.sizes.inspectorSide = 444
    l.sizes.log = 120
    l.setDock('left')
    l.close()
    await nextTick()
    setActivePinia(createPinia())
    const again = useLayout()
    expect(again.sizes.inspectorSide).toBe(444)
    expect(again.sizes.log).toBe(120)
    expect(again.preferredDock).toBe('left')
    expect(again.inspectorOpen).toBe(false)
  })
})
