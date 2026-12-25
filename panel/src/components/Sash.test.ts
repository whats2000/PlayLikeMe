import { mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { i18n } from '../i18n'
import Sash from './Sash.vue'

type Props = { orientation: 'vertical' | 'horizontal'; modelValue: number; min: number; max: number; defaultValue: number; invert?: boolean }

function make(p: Partial<Props> = {}) {
  const props: Props = { orientation: 'vertical', modelValue: 300, min: 200, max: 600, defaultValue: 380, ...p }
  const w = mount(Sash, {
    attachTo: document.body,
    props: { ...props, 'onUpdate:modelValue': (v: number) => w.setProps({ modelValue: v }) },
    global: { plugins: [i18n, PrimeVue] },
  })
  const last = () => (w.emitted('update:modelValue') ?? []).at(-1)?.[0]
  return { w, last }
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('Sash', () => {
  it('is a focusable separator with its value and orientation', () => {
    const { w } = make()
    const el = w.find('[role=separator]')
    expect(el.attributes('tabindex')).toBe('0')
    expect(el.attributes('aria-orientation')).toBe('vertical')
    expect(el.attributes('aria-valuenow')).toBe('300')
    expect(el.attributes('aria-valuemin')).toBe('200')
    expect(el.attributes('aria-valuemax')).toBe('600')
  })

  it('double-click and Home glide back to the default over 180 ms, not in one jump', async () => {
    // its own clock: a busy machine would miss the middle of the glide
    vi.useFakeTimers()
    try {
    for (const how of ['dblclick', 'Home'] as const) {
      const { w, last } = make({ modelValue: 500 })
      const el = w.find('[role=separator]')
      if (how === 'dblclick') await el.trigger('dblclick')
      else await el.trigger('keydown', { key: 'Home' })
      await vi.advanceTimersByTimeAsync(60)
      const mid = last() as number
      expect(mid).toBeGreaterThan(380)
      expect(mid).toBeLessThan(500)
      expect(w.emitted('drag')?.at(-1)).toEqual([true])
      await vi.advanceTimersByTimeAsync(250)
      expect(last()).toBe(380)
      expect(w.emitted('drag')?.at(-1)).toEqual([false])
      w.unmount()
    }
    } finally {
      vi.useRealTimers()
    }
  })

  it('sash arrow keys move 10 and 50', async () => {
    const { w, last } = make()
    const el = w.find('[role=separator]')
    await el.trigger('keydown', { key: 'ArrowRight' })
    expect(last()).toBe(310)
    await el.trigger('keydown', { key: 'ArrowLeft', shiftKey: true })
    expect(last()).toBe(260)
    await el.trigger('keydown', { key: 'ArrowUp' }) // not this orientation's axis
    expect(last()).toBe(260)
    await el.trigger('keydown', { key: 'Home' })
    await new Promise((r) => setTimeout(r, 300))
    expect(last()).toBe(380)
  })

  it('horizontal sashes use up and down; invert flips the sign', async () => {
    const { w, last } = make({ orientation: 'horizontal', invert: true })
    const el = w.find('[role=separator]')
    await el.trigger('keydown', { key: 'ArrowUp' })
    expect(last()).toBe(310)
    await el.trigger('keydown', { key: 'ArrowDown', shiftKey: true })
    expect(last()).toBe(260)
  })

  it('sash clamps to min and max', async () => {
    const { w, last } = make({ modelValue: 590 })
    const el = w.find('[role=separator]')
    await el.trigger('keydown', { key: 'ArrowRight', shiftKey: true })
    expect(last()).toBe(600)
    await w.setProps({ modelValue: 210 })
    await el.trigger('keydown', { key: 'ArrowLeft', shiftKey: true })
    expect(last()).toBe(200)
  })

  it('dragging moves by the pointer distance, clamped', async () => {
    const { w, last } = make({ invert: true })
    const el = w.find('[role=separator]')
    await el.trigger('pointerdown', { button: 0, clientX: 500, clientY: 0, pointerId: 1 })
    await el.trigger('pointermove', { clientX: 420, clientY: 0, pointerId: 1 })
    expect(last()).toBe(380)
    await el.trigger('pointermove', { clientX: 0, clientY: 0, pointerId: 1 })
    expect(last()).toBe(600)
    await el.trigger('pointerup', { pointerId: 1 })
    expect(w.emitted('drag')?.map((e) => e[0])).toEqual([true, false])
  })
})

describe('Sash pointer capture', () => {
  it('losing the pointer capture ends the drag', async () => {
    const { w } = make({ invert: true })
    const el = w.find('[role=separator]')
    await el.trigger('pointerdown', { button: 0, clientX: 500, clientY: 0, pointerId: 1 })
    await el.trigger('lostpointercapture', { pointerId: 1 })
    expect(w.emitted('drag')?.map((e) => e[0])).toEqual([true, false])
    expect(el.classes()).not.toContain('on')
    const n = (w.emitted('update:modelValue') ?? []).length
    await el.trigger('pointermove', { clientX: 300, clientY: 0, pointerId: 1 })
    expect((w.emitted('update:modelValue') ?? []).length).toBe(n)
  })
})
