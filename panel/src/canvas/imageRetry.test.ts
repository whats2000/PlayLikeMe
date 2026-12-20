import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IMG_KEPT, IMG_WAIT, imageCache } from './env'

// The demo asks a picture that failed (or never answers) again 1, 3, 8 and 20 s later under a fresh
// address; only then is it dead (graph.js:27-39). Until then it reads as still loading.
class FakeImage {
  static all: FakeImage[] = []
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  decoding = ''
  naturalWidth = 0
  complete = false
  srcs: string[] = []
  constructor() {
    FakeImage.all.push(this)
  }
  gone = false
  removeAttribute() {
    this.gone = true
  }
  set src(v: string) {
    this.srcs.push(v)
  }
  fail() {
    this.onerror?.()
  }
  load() {
    this.complete = true
    this.naturalWidth = 640
    this.onload?.()
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  FakeImage.all = []
  vi.stubGlobal('Image', FakeImage)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('frame images kept', () => {
  it('a run followed for hours keeps a few, and never lets go of one still drawn', () => {
    const c = imageCache(() => {})
    const on = Array.from({ length: IMG_KEPT + 20 }, (_, i) => `run/x/on${i}`)
    for (let k = 0; k < 300; k++) {
      // each draw asks for all that is on screen, the new one among them
      c.img(`run/x/new${k}`)
      for (const r of on) c.img(r)
      vi.advanceTimersByTime(430)
    }
    vi.advanceTimersByTime(5000)
    expect(FakeImage.all.length).toBe(300 + on.length)      // none was asked for twice
    expect(FakeImage.all.filter((x) => !x.gone).length).toBeLessThanOrEqual(on.length + 12)
  })
  it('a picture let go is asked for again when it is drawn again', () => {
    const c = imageCache(() => {})
    c.img('run/x/a')
    vi.advanceTimersByTime(5000)
    for (let k = 0; k < IMG_KEPT + 5; k++) c.img(`run/x/${k}`)
    vi.advanceTimersByTime(5000)
    expect(FakeImage.all[0].gone).toBe(true)
    c.img('run/x/a')
    expect(FakeImage.all.length).toBe(IMG_KEPT + 7)
  })
})

describe('frame images retry before giving up', () => {
  it('a failure is asked again 1, 3, 8 and 20 s later, each under a fresh address; only then it is dead', () => {
    expect(IMG_WAIT).toEqual([1000, 3000, 8000, 20000])
    const c = imageCache(() => {})
    expect(c.img('run/x/f')).toBeNull()
    const el = FakeImage.all[0]
    for (let n = 0; n < 4; n++) {
      el.fail()
      expect(c.failed('run/x/f')).toBe(false)
      vi.advanceTimersByTime(IMG_WAIT[n])
      expect(el.srcs.length).toBe(n + 2)
      expect(el.srcs[n + 1]).toContain(`_r=${n + 1}`)
    }
    el.fail()
    expect(c.failed('run/x/f')).toBe(true)
  })
  it('one that loads on a retry is shown', () => {
    const c = imageCache(() => {})
    c.img('run/x/g')
    const el = FakeImage.all[0]
    el.fail()
    vi.advanceTimersByTime(1000)
    el.load()
    expect(c.img('run/x/g')).toBe(el)
    expect(c.failed('run/x/g')).toBe(false)
  })
  it('one that never answers is asked again after 15 s', () => {
    imageCache(() => {}).img('run/x/h')
    const el = FakeImage.all[0]
    vi.advanceTimersByTime(15000)
    vi.advanceTimersByTime(1000)
    expect(el.srcs.length).toBe(2)
  })
})
