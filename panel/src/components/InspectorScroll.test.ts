import { mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import InspectorScroll from './InspectorScroll.vue'

it('however much changes in a frame, what is hidden is measured once', async () => {
  const w = mount(InspectorScroll, { slots: { default: '<p>a</p>' } })
  const e = w.element as HTMLElement
  const height = vi.fn(() => 500)
  Object.defineProperty(e, 'scrollHeight', { get: height })
  Object.defineProperty(e, 'clientHeight', { get: () => 100 })
  for (let i = 0; i < 30; i++) e.firstElementChild!.dispatchEvent(new Event('transitionend', { bubbles: true }))
  await vi.waitFor(() => expect(w.classes()).toContain('more-dn'))
  expect(height).toHaveBeenCalledTimes(1)
  await nextTick()
  w.unmount()
})
