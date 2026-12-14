import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import { useLayout, withLog, withoutLog } from './layout'

beforeEach(() => {
  localStorage.clear()
  setActivePinia(createPinia())
})
afterEach(() => localStorage.clear())

describe('layout store', () => {
  it('corrupt prefs fall back to defaults', () => {
    localStorage['plm.layout'] = '{bad'
    const l = useLayout()
    expect(l.preferredDock).toBeNull()
    expect(l.inspectorOpen).toBe(true)
    expect(l.sizes.inspectorSide).toBe(380)
  })

  it('a stale entry with the wrong shape is ignored', () => {
    localStorage['plm.layout'] = JSON.stringify({ preferredDock: 'top', sizes: { inspectorSide: 'wide' } })
    const l = useLayout()
    expect(l.preferredDock).toBeNull()
    expect(l.sizes.inspectorSide).toBe(380)
  })

  it('no choice is saved as no choice, not as the default side', async () => {
    const l = useLayout()
    l.sizes.log = 120
    await nextTick()
    expect(JSON.parse(localStorage['plm.layout']).preferredDock).toBeNull()
    setActivePinia(createPinia())
    const again = useLayout()
    again.width = 750
    expect(again.dock).toBe('bottom')
    again.width = 1200
    expect(again.dock).toBe('right')
  })

  it('a chosen side survives a narrow spell without being overwritten', () => {
    const l = useLayout()
    l.width = 1200
    l.setDock('left')
    l.width = 400
    expect(l.dock).toBe('bottom')
    expect(l.preferredDock).toBe('left')
    l.width = 750
    expect(l.dock).toBe('left')
  })

  it('any dock change, also one from the width, ends maximise', async () => {
    const l = useLayout()
    l.width = 1200
    l.maximised = true
    l.width = 400
    await nextTick()
    expect(l.dock).toBe('bottom')
    expect(l.maximised).toBe(false)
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
    l.width = 750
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

describe('the bottom inspector beside the event log', () => {
  it('keeps its share of the room: the log takes from the canvas and the inspector alike', () => {
    // 520 px of room, 290 of it the inspector's; a 156 px log leaves 364
    expect(withLog(290, 364, 156)).toBe(203)
    // no log: the size as kept
    expect(withLog(290, 520, 0)).toBe(290)
  })
  it('a size set while the log is open is kept as the size without it', () => {
    expect(withoutLog(203, 364, 156)).toBe(290)
    expect(withoutLog(203, 364, 0)).toBe(203)
  })
})
