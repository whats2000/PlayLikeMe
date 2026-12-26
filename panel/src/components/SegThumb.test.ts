import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import SegThumb from './SegThumb.vue'

// jsdom has no layout: give each item a fixed box, as the browser would
function item(i: number, w: number) {
  return h('button', {
    'data-seg-item': '',
    ref: (el) => {
      if (!el) return
      Object.defineProperties(el, {
        offsetLeft: { value: 2 + i * 50, configurable: true },
        offsetTop: { value: 2, configurable: true },
        offsetWidth: { value: w, configurable: true },
        offsetHeight: { value: 24, configurable: true },
      })
    },
  })
}

const picked = ref<number | null>(0)
const Host = defineComponent(() => () => h('div', [h(SegThumb, { index: picked.value }), item(0, 48), item(1, 48), item(2, 60)]))
const mounted: { unmount(): void }[] = []
afterEach(() => {
  mounted.splice(0).forEach((w) => w.unmount())
  picked.value = 0
})

describe('SegThumb', () => {
  it('sits on the chosen item, with its size, and moves when the choice changes', async () => {
    const w = mount(Host, { attachTo: document.body })
    mounted.push(w)
    await new Promise((r) => requestAnimationFrame(r))
    const t = () => w.find('[data-thumb]')
    expect(t().attributes('style')).toContain('translate(2px, 2px)')
    expect(t().attributes('style')).toContain('width: 48px')
    picked.value = 2
    await w.vm.$nextTick()
    await w.vm.$nextTick()
    expect(t().attributes('style')).toContain('translate(102px, 2px)')
    expect(t().attributes('style')).toContain('width: 60px')
  })

  it('places itself without a slide on open, then animates later moves', async () => {
    const w = mount(Host, { attachTo: document.body })
    mounted.push(w)
    expect(w.find('[data-thumb]').classes()).not.toContain('ready')
    await w.vm.$nextTick()
    await new Promise((r) => requestAnimationFrame(r))
    expect(w.find('[data-thumb]').classes()).toContain('ready')
  })

  it('hides when nothing is chosen', async () => {
    picked.value = null
    const w = mount(Host, { attachTo: document.body })
    mounted.push(w)
    expect(w.find('[data-thumb]').classes()).toContain('none')
  })
})
