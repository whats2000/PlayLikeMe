import { createTestingPinia } from '@pinia/testing'
import { mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import type { FrameRange, UiRun } from '../api/contract'
import { i18n } from '../i18n'
import { useRun } from '../stores/run'
import Timeline from './Timeline.vue'

function make(run: Partial<{ doc: UiRun | null; index: number; follow: boolean }>) {
  const errors = vi.spyOn(console, 'error')
  const warns = vi.spyOn(console, 'warn')
  const w = mount(Timeline, {
    attachTo: document.body,
    global: { plugins: [createTestingPinia({ createSpy: vi.fn, stubActions: false, initialState: { run } }), i18n, PrimeVue] },
  })
  return { w, r: useRun(), errors, warns }
}

function withRanges(ranges: FrameRange[]): UiRun {
  const d = structuredClone(toy) as unknown as UiRun
  d.run!.frame_ranges = ranges
  return d
}

beforeEach(() => {
  i18n.global.locale.value = 'en'
})
afterEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('Timeline', () => {
  it('timeline renders empty for a null run', () => {
    const { w, errors, warns } = make({ doc: null, index: 0, follow: true })
    expect(w.findAll('.tl-band')).toHaveLength(0)
    expect(w.findAll('.tl-tick')).toHaveLength(0)
    expect(w.find('.tl-cur').exists()).toBe(false)
    expect(errors).not.toHaveBeenCalled()
    expect(warns).not.toHaveBeenCalled()
  })

  it('draws kept, cleared and none bands and a red tick per incident', () => {
    const { w } = make({ doc: withRanges([[0, 1, null], [2, 3, false], [4, 7, true]]), index: 7, follow: true })
    const kinds = w.findAll('.tl-band').map((b) => b.attributes('data-frame'))
    expect(kinds).toContain('kept')
    expect(kinds).toContain('cleared')
    expect(kinds).toContain('none')
    expect(w.findAll('.tl-tick')).toHaveLength(1)
  })

  it('arrow keys step one at a time across cleared steps', async () => {
    const { w, r } = make({ doc: withRanges([[0, 1, null], [2, 3, false], [4, 7, true]]), index: 0, follow: false })
    const track = w.get('[role=slider]')
    const seen: number[] = [r.index]
    for (let k = 0; k < 7; k++) {
      await track.trigger('keydown', { key: 'ArrowRight' })
      seen.push(r.index)
    }
    expect(seen).toEqual([0, 1, 2, 3, 4, 5, 6, 7])
    for (let k = 0; k < 3; k++) await track.trigger('keydown', { key: 'ArrowLeft' })
    expect(r.index).toBe(4)
    await track.trigger('keydown', { key: 'Home' })
    expect([r.index, r.follow]).toEqual([0, false])
    await track.trigger('keydown', { key: 'End' })
    expect([r.index, r.follow]).toEqual([7, true])
  })

  it('the slider says the step it is on, with the frame state', async () => {
    const { w } = make({ doc: withRanges([[0, 1, null], [2, 3, false], [4, 7, true]]), index: 2, follow: false })
    const track = w.get('[role=slider]')
    expect(track.attributes('aria-valuenow')).toBe('2')
    expect(track.attributes('aria-valuemax')).toBe('7')
    expect(track.attributes('aria-valuetext')).toMatch(/^#2 · 0.2s · result · cleared$/)
  })

  it('⏭ shows only while looking back and returns to live', async () => {
    const { w, r } = make({ doc: withRanges([[0, 7, true]]), index: 3, follow: false })
    const live = w.get('.tl-live')
    expect(live.classes()).not.toContain('ghost')
    await live.trigger('click')
    expect([r.index, r.follow]).toEqual([7, true])
    expect(w.get('.tl-live').classes()).toContain('ghost')
  })
})
