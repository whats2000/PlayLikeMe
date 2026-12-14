import { createTestingPinia } from '@pinia/testing'
import { mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FrameState } from '../domain/frameRanges'
import { i18n } from '../i18n'
import { useInspector } from '../stores/inspector'
import FrameViewer from './FrameViewer.vue'

const boxes = [{ rect: [270, 260, 100, 50] as [number, number, number, number], label: '1.00 / 0.9', ok: true, index: 0 }]
const mounted: { unmount(): void }[] = []

function make(props: { frameRef: string | null; frameState: FrameState }) {
  const w = mount(FrameViewer, {
    attachTo: document.body,
    props: { viewport: [640, 360] as [number, number], boxes, ...props },
    global: { plugins: [createTestingPinia({ createSpy: vi.fn, stubActions: false }), i18n, PrimeVue] },
  })
  mounted.push(w)
  return w
}

beforeEach(() => {
  i18n.global.locale.value = 'en'
})
afterEach(() => {
  mounted.splice(0).forEach((w) => w.unmount())
  document.body.innerHTML = ''
})

describe('FrameViewer', () => {
  it('viewer shows no-frame label without fetching', () => {
    const w = make({ frameRef: 'run/r/abc', frameState: 'none' })
    // nothing asks /frames: no image at all
    expect(w.find('img').exists()).toBe(false)
    expect(w.find('.fv-ph').exists()).toBe(true)
    expect(w.find('.fv-note').text()).toBe('No frame')
    expect(w.find('.fv-note').attributes('aria-description')).toBe("No frame was saved for this step\nRecording had not started; nothing was cleared")
    // no zoom: no percentage, no boxes
    expect(w.find('.fv-zoom').exists()).toBe(false)
    expect(w.findAll('rect.bx')).toHaveLength(0)
  })

  it('a kept frame loads at full size with its boxes', () => {
    const w = make({ frameRef: 'run/r/abc', frameState: 'kept' })
    expect(w.find('img').attributes('src')).toBe('/frames/run/r/abc')
    expect(w.findAll('rect.bx')).toHaveLength(1)
    expect(w.find('rect.bx').attributes('x')).toBe('270')
    expect(w.find('.fv-zoom').exists()).toBe(true)
  })

  it('cleared shows the recorded frame faint, labelled, without boxes, and cannot zoom', async () => {
    const w = make({ frameRef: 'run/old/xyz', frameState: 'cleared' })
    expect(w.find('img').attributes('src')).toBe('/frames/run/old/xyz')
    expect(w.find('.fv').classes()).toContain('faint')
    expect(w.find('.fv-note').text()).toBe('Cleared')
    expect(w.find('.fv-note').attributes('aria-description')).toBe('Only the frames around an incident are kept')
    expect(w.findAll('rect.bx')).toHaveLength(0)
    expect(w.find('.fv-zoom').exists()).toBe(false)
    const ins = useInspector()
    await w.find('.fv').trigger('wheel', { deltaY: -100, clientX: 10, clientY: 10 })
    expect(ins.view).toBeNull()
  })

  it('cleared with no recorded frame shows the placeholder, and fetches nothing', () => {
    const w = make({ frameRef: null, frameState: 'cleared' })
    expect(w.find('img').exists()).toBe(false)
    expect(w.find('.fv-note').text()).toBe('Cleared')
  })
})
