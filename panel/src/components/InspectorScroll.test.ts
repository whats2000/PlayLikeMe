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
  // asked for after the component's own, so this is the end of the same frame (what it found is drawn
  // next, and that is measured in a frame of its own)
  await new Promise(requestAnimationFrame)
  expect(height).toHaveBeenCalledTimes(1)
  await nextTick()
  expect(w.classes()).toContain('more-dn')
  w.unmount()
})
