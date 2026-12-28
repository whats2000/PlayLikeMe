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
    expect(items[0].getAttribute('data-p-disabled')).not.toBe('true')
    const a = items[0].querySelector('.gm-item')!
    expect(a.classList.contains('dis')).toBe(true)
    expect(a.getAttribute('aria-description')).toBe('A node evaluated at this step always shows its preview')
    ;(a as HTMLElement).click()
    await flushPromises()
    expect(w.emitted('pick')).toBeUndefined()
    expect(w.emitted('locked')).toBeUndefined()
    w.unmount()
  })

  it('an item may be a name as it is written, with quiet words beside it', async () => {
    const w = mount(CanvasMenu, {
      attachTo: document.body,
      props: { entries: [{ id: 'code:local.a', label: '', name: 'a', note: 'first.py', icon: 'code' }] },
      global: { plugins: [i18n, PrimeVue] },
    })
    ;(w.vm as unknown as { show(e: MouseEvent): void }).show(new MouseEvent('contextmenu', { clientX: 10, clientY: 10 }))
    await flushPromises()
    expect(document.querySelector('.gm-label')!.textContent).toBe('a')
    expect(document.querySelector('.gm-note')!.textContent).toBe('first.py')
    ;(document.querySelector('.gm-item') as HTMLElement).click()
    await flushPromises()
    expect(w.emitted('pick')).toEqual([['code:local.a']])
    w.unmount()
  })

  it('locked and disabled items are marked aria-disabled for assistive tech; each view item shows its icon', async () => {
    i18n.global.locale.value = 'en'
    const w = mount(CanvasMenu, {
      attachTo: document.body,
      props: {
        entries: [
          { id: 'preview', label: 'menu.previewOff', disabled: true, tip: 'menu.previewMust', icon: 'minus' },
          { id: 'fit', label: 'menu.fit', icon: 'fit' },
          { id: 'sep', label: '', sep: true },
          { id: 'delete', label: 'menu.delete', edit: true, locked: true, tip: 'menu.editLater' },
        ],
      },
      global: { plugins: [i18n, PrimeVue] },
    })
    ;(w.vm as unknown as { show(e: MouseEvent): void }).show(new MouseEvent('contextmenu', { clientX: 10, clientY: 10 }))
    await flushPromises()
    const items = [...document.querySelectorAll('.gc-menu [role=menuitem]')]
    expect(items.map((x) => x.getAttribute('aria-disabled'))).toEqual(['true', null, 'true'])
    expect(items.map((x) => !!x.querySelector('svg.gm-icon'))).toEqual([true, true, false])
    // the lock item still says why and repeats it on a click (pointer events stay on)
    ;(items[2].querySelector('.gm-item') as HTMLElement).click()
    await flushPromises()
    expect(w.emitted('locked')).toHaveLength(1)
    w.unmount()
  })
})

describe('CanvasMenu: a greyed item says why when chosen', () => {
  it('choosing a greyed view item emits its reason (the panel toasts it, as the demo does)', async () => {
    i18n.global.locale.value = 'en'
    const w = mount(CanvasMenu, {
      attachTo: document.body,
      props: { entries: [{ id: 'preview', label: 'menu.previewOff', disabled: true, tip: 'menu.previewMust' }] },
      global: { plugins: [i18n, PrimeVue] },
    })
    ;(w.vm as unknown as { show(e: MouseEvent): void }).show(new MouseEvent('contextmenu', { clientX: 10, clientY: 10 }))
    await flushPromises()
    ;(document.querySelector('.gc-menu .gm-item') as HTMLElement).click()
    await flushPromises()
    expect(w.emitted('why')).toEqual([['A node evaluated at this step always shows its preview']])
    expect(w.emitted('pick')).toBeUndefined()
    w.unmount()
  })
})
