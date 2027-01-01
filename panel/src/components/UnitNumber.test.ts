import { mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { describe, expect, it } from 'vitest'
import UnitNumber from './UnitNumber.vue'

function make(props: { modelValue: number; min: number; max: number; step?: number }) {
  const w = mount(UnitNumber, {
    props: { unit: '分鐘', label: 'x', ...props, 'onUpdate:modelValue': (v: number) => w.setProps({ modelValue: v }) },
    global: { plugins: [PrimeVue] },
  })
  return w
}
const input = (w: ReturnType<typeof make>) => w.find('input')
async function type(w: ReturnType<typeof make>, text: string) {
  const el = input(w).element as HTMLInputElement
  el.value = ''
  for (const ch of text) {
    await input(w).trigger('keypress', { key: ch, code: `Digit${ch}` })
  }
}
const emitted = (w: ReturnType<typeof make>) => (w.emitted('update:modelValue') ?? []).map((e) => e[0])

describe('UnitNumber', () => {
  it('shows the unit after the number', () => {
    const w = make({ modelValue: 5, min: 1, max: 120 })
    expect((input(w).element as HTMLInputElement).value).toBe('5')
    expect(w.find('.un-u').text()).toBe('分鐘')
  })

  it('a value in range is told as it is typed, and settled only on Enter', async () => {
    const w = make({ modelValue: 5, min: 1, max: 120 })
    await type(w, '30')
    expect(emitted(w)).toContain(30)
    expect(w.emitted('settle')).toBeUndefined()
    await input(w).trigger('keydown', { key: 'Enter', code: 'Enter' })
    expect(w.emitted('settle')).toHaveLength(1)
  })

  it('a value out of range waits, then is clamped on Enter', async () => {
    const w = make({ modelValue: 5, min: 1, max: 120 })
    await type(w, '999')
    expect(emitted(w)).not.toContain(999)
    await input(w).trigger('keydown', { key: 'Enter', code: 'Enter' })
    expect(emitted(w).at(-1)).toBe(120)
  })

  it('on leaving it is clamped and put on the step', async () => {
    const w = make({ modelValue: 300, min: 50, max: 5000, step: 50 })
    await type(w, '120')
    await input(w).trigger('blur')
    expect(emitted(w).at(-1)).toBe(100)
  })

  it('a value from elsewhere, out of range or off the step, stays until another is typed', async () => {
    for (const modelValue of [86400, 1.5]) {
      const w = make({ modelValue, min: 1, max: 120 })
      await input(w).trigger('keydown', { key: 'Enter', code: 'Enter' })
      await input(w).trigger('blur')
      expect(emitted(w)).toEqual([])
      expect((input(w).element as HTMLInputElement).value).toBe(String(modelValue))
      await type(w, '999')
      await input(w).trigger('blur')
      expect(emitted(w).at(-1)).toBe(120)
    }
  })
})
