import { flushPromises, mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { afterEach, describe, expect, it } from 'vitest'
import { i18n } from '../i18n'
import CanvasMenu from './CanvasMenu.vue'

afterEach(() => {
  document.body.innerHTML = ''
})

describe('CanvasMenu', () => {
  it('a disabled view item reads like a locked one: greyed, hoverable for its reason, does nothing', async () => {
    i18n.global.locale.value = 'en'
    const w = mount(CanvasMenu, {
      attachTo: document.body,
      props: { entries: [{ id: 'preview', label: 'menu.previewOff', disabled: true, tip: 'menu.previewMust' }, { id: 'fit', label: 'menu.fit' }] },
      global: { plugins: [i18n, PrimeVue] },
    })
    ;(w.vm as unknown as { show(e: MouseEvent): void }).show(new MouseEvent('contextmenu', { clientX: 10, clientY: 10 }))
    await flushPromises()
    const items = [...document.querySelectorAll('.gc-menu [role=menuitem]')]
    expect(items).toHaveLength(2)
    // not PrimeVue-disabled (that turns pointer events off, so the tip never shows)
    expect(items[0].getAttribute('aria-disabled')).not.toBe('true')
    const a = items[0].querySelector('.gm-item')!
    expect(a.classList.contains('dis')).toBe(true)
    expect(a.getAttribute('aria-description')).toBe('A node evaluated at this step always shows its preview')
    ;(a as HTMLElement).click()
    await flushPromises()
    expect(w.emitted('pick')).toBeUndefined()
    expect(w.emitted('locked')).toBeUndefined()
    w.unmount()
  })
})
