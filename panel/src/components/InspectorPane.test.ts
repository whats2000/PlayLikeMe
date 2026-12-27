import { createTestingPinia } from '@pinia/testing'
import { flushPromises, mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import Menu from 'primevue/menu'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { handleEscape } from '../domain/escStack'
import { i18n } from '../i18n'
import { useCanvas } from '../stores/canvas'
import { useInspector } from '../stores/inspector'
import { useLayout } from '../stores/layout'
import { useReview } from '../stores/review'
import { useRun } from '../stores/run'
import { useSelection } from '../stores/selection'
import InspectorPane from './InspectorPane.vue'
import toy from '../api/__fixtures__/toy-run.json'
import type { UiRun } from '../api/contract'
import { useAgent } from '../stores/agent'

// the canvas + inspector area: 1000 x 600 at (0, 40)
function areaEl() {
  const el = document.createElement('div')
  el.getBoundingClientRect = () => ({ left: 0, top: 40, right: 1000, bottom: 640, width: 1000, height: 600, x: 0, y: 40, toJSON: () => ({}) })
  document.body.append(el)
  return el
}

const mounted: { unmount(): void }[] = []

function make(layout: Record<string, unknown> = {}, state: Record<string, unknown> = {}, stubActions = true, props: Record<string, unknown> = {}) {
  const w = mount(InspectorPane, {
    attachTo: document.body,
    props: { area: areaEl(), ...props },
    global: { plugins: [createTestingPinia({ createSpy: vi.fn, stubActions, initialState: { layout: { width: 1200, ...layout }, ...state } }), i18n, PrimeVue] },
  })
  mounted.push(w)
  return { w, l: useLayout() }
}

async function dragHeader(w: ReturnType<typeof make>['w'], to: { x: number; y: number }) {
  const h = w.find('.ih')
  await h.trigger('pointerdown', { button: 0, clientX: 900, clientY: 58, pointerId: 1 })
  await h.trigger('pointermove', { clientX: (900 + to.x) / 2, clientY: (58 + to.y) / 2, pointerId: 1 })
  await h.trigger('pointermove', { clientX: to.x, clientY: to.y, pointerId: 1 })
  await h.trigger('pointerup', { clientX: to.x, clientY: to.y, pointerId: 1 })
}

beforeEach(() => {
  i18n.global.locale.value = 'en'
})
function reset() {
  mounted.splice(0).forEach((w) => w.unmount())
  document.body.innerHTML = ''
}

afterEach(() => {
  reset()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('InspectorPane', () => {
  it('the header names the selection and has close, maximise and the dock menu', () => {
    const { w } = make()
    expect(w.find('.ih-t').text()).toBe('Nothing selected')
    expect(w.find('button.ih-close').attributes('aria-label')).toBe('Close · Esc')
    expect(w.find('button.ih-max').attributes('aria-label')).toBe('Maximise (or double-click the header)')
    expect(w.find('button.ih-more').attributes('aria-haspopup')).toBe('true')
  })

  describe('a step\'s line beside the name', () => {
    const line = () => document.querySelector('.ih-sub')
    /** a header of this width, as the resize observer reports it */
    function observed(widths: number[]) {
      const seen: ResizeObserverCallback[] = []
      vi.stubGlobal(
        'ResizeObserver',
        class {
          constructor(cb: ResizeObserverCallback) {
            seen.push(cb)
          }
          observe() {}
          unobserve() {}
          disconnect() {}
        },
      )
      return async () => {
        for (const w of widths) for (const cb of seen) cb([{ contentRect: { width: w } } as ResizeObserverEntry], {} as ResizeObserver)
        await nextTick()
      }
    }

    it('keeps its time after the state word, and the whole line is the tip', async () => {
      const { w } = make()
      useInspector().head = { sub: 'unknown screen', short: 'unknown', time: '0.6s', tip: 'unknown screen · 0.6s' }
      await nextTick()
      expect(w.find('.ih-sub').text()).toBe('unknown screen · 0.6s')
      expect(w.find('.ih-sub .ih-w').text()).toBe('unknown screen')
      expect(w.find('.ih-sub .ih-tm').text()).toBe('· 0.6s')
      line()!.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }))
      await new Promise((r) => setTimeout(r, 500))
      expect(document.querySelector('[role="tooltip"]')?.textContent).toBe('unknown screen · 0.6s')
    })

    it('says the short word in a narrow header, the time still whole, and the long one again when it widens', async () => {
      const resize = observed([380])
      const { w } = make()
      useInspector().head = { sub: 'unknown screen', short: 'unknown', time: '0.6s' }
      await resize()
      expect(w.find('.ih-sub .ih-w').text()).toBe('unknown')
      expect(w.find('.ih-sub .ih-tm').text()).toBe('· 0.6s')
      reset()
      const wide = observed([401])
      const m = make()
      useInspector().head = { sub: 'unknown screen', short: 'unknown', time: '0.6s' }
      await wide()
      expect(m.w.find('.ih-sub .ih-w').text()).toBe('unknown screen')
    })

    it('a line with no time of its own stays one piece', async () => {
      const { w } = make()
      useInspector().head = { sub: 'Between screens · waiting for list 0.1s / 2.0s' }
      await nextTick()
      expect(w.find('.ih-sub').text()).toBe('Between screens · waiting for list 0.1s / 2.0s')
      expect(w.find('.ih-sub .ih-tm').exists()).toBe(false)
    })
  })

  it('the others selected ride along as their own +N, which says so on hover', async () => {
    const { w } = make({}, {}, true, { title: 'menu', more: 2 })
    expect(w.find('.ih-t').text()).toBe('menu')
    const plus = w.find('.ih-plus')
    expect(plus.text()).toBe('+2')
    plus.element.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }))
    await new Promise((r) => setTimeout(r, 500))
    expect(document.querySelector('[role="tooltip"]')?.textContent).toBe('2 more selected')
    await w.setProps({ more: 0 })
    expect(w.find('.ih-plus').exists()).toBe(false)
  })

  it('←| clears the selection and leaves the inspector as it is; with nothing selected it is not there', async () => {
    const { w, l } = make({ inspectorOpen: true, maximised: true }, { selection: { items: [{ kind: 'state', id: 'menu' }], primaryKey: 'state:menu' } }, false)
    const b = w.get('button.ih-back')
    expect(b.attributes('aria-label')).toBe('Clear the selection and see the whole run')
    await b.trigger('click')
    expect(useSelection().items).toEqual([])
    expect(l.inspectorOpen).toBe(true)
    expect(l.maximised).toBe(true)
    await vi.waitFor(() => expect(w.find('button.ih-back').exists()).toBe(false))
  })

  it('on the whole run |→ lists the states, the step\'s own marked; the one picked is selected and shown on the canvas', async () => {
    const { w } = make({ inspectorOpen: true }, {}, false)
    const run = useRun()
    run.doc = structuredClone(toy) as unknown as UiRun
    run.index = 1
    await flushPromises()
    const b = w.get('button.ih-pick')
    await b.trigger('click')
    await flushPromises()
    const rows = [...document.querySelectorAll<HTMLElement>('.sp-menu .bm-item')]
    expect(rows.map((r) => r.textContent!.trim())).toEqual(['menu', 'listthis step', 'result'])
    rows[2].click()
    await flushPromises()
    expect(useSelection().primary).toEqual({ kind: 'state', id: 'result' })
    expect(useCanvas().reveal?.ref).toEqual({ kind: 'state', id: 'result' })
    // now it is the way into that state
    expect(w.find('button.ih-pick').exists()).toBe(false)
    expect(w.find('button.ih-enter').exists()).toBe(true)
  })

  it('inside a state ←| goes back to the state graph first, and leaves the selection to that', async () => {
    const node = { kind: 'node', state: 'menu', event: 'start', list: 'conditions', index: 0 }
    const { w } = make({ inspectorOpen: true }, { canvas: { level: { kind: 'state', id: 'menu' } }, selection: { items: [node], primaryKey: 'node:menu:start:conditions:0' } }, false)
    const b = w.get('button.ih-back')
    expect(b.attributes('aria-label')).toBe('Up a level · Backspace')
    await b.trigger('click')
    expect(useCanvas().level).toEqual({ kind: 'states' })
    expect(useSelection().items).toHaveLength(1)
    // out there it is the way back to the run
    expect(w.get('button.ih-back').attributes('aria-label')).toBe('Clear the selection and see the whole run')
  })

  it('a selected state shows Enter in the header; it opens the state', async () => {
    const sel = { selection: { items: [{ kind: 'state', id: 'menu' }], primaryKey: 'state:menu' } }
    const { w } = make({}, sel)
    const b = w.find('button.ih-enter')
    expect(b.exists()).toBe(true)
    // its icon alone, said by its name
    expect(b.text()).toBe('')
    expect(b.attributes('aria-label')).toBe('Enter')
    await b.trigger('click')
    expect(useCanvas().enterState).toHaveBeenCalledWith('menu')
    reset()
    // nothing to enter: no selection, a level-2 node, or already inside a state
    expect(make().w.find('button.ih-enter:not(.ih-pick)').exists()).toBe(false)
    reset()
    const node = { selection: { items: [{ kind: 'node', state: 'menu', event: 'start', list: 'conditions', index: 0 }], primaryKey: null } }
    expect(make({}, node).w.find('button.ih-enter').exists()).toBe(false)
    reset()
    expect(make({}, { ...sel, canvas: { level: { kind: 'state', id: 'menu' } } }).w.find('button.ih-enter').exists()).toBe(false)
    reset()
    // nor while a draft is reviewed: the header is the change's, and the review moves the canvas
    const review = { review: { number: 1, draft: { draft: 1, changes: [] } } }
    expect(make({}, { ...sel, ...review }).w.find('button.ih-enter').exists()).toBe(false)
    useReview().draft = null // its Esc layer is global: leave no review behind
  })

  it('while closed the body is not mounted, so nothing in it loads; opening mounts it', async () => {
    const { w, l } = make({ inspectorOpen: false })
    await flushPromises()
    expect(w.find('.ib').exists()).toBe(false)
    l.inspectorOpen = true
    await flushPromises()
    expect(w.find('.ib').exists()).toBe(true)
    // closing unmounts it once the close has played (no motion in jsdom: at once)
    vi.useFakeTimers()
    l.inspectorOpen = false
    await flushPromises()
    vi.advanceTimersByTime(300)
    await flushPromises()
    expect(w.find('.ib').exists()).toBe(false)
  })

  it('a rule or evidence opened, then close, a new step or selection, reopen: back to the deciding rule', async () => {
    for (const change of ['step', 'selection', 'change'] as const) {
      const { l } = make({}, {}, false)
      const ins = useInspector()
      const run = useRun()
      const sel = useSelection()
      await flushPromises()
      ins.pick = 'pick_row_0'
      ins.evidence = 1
      ins.head = { sub: 'old' }
      vi.useFakeTimers()
      l.close()
      await flushPromises()
      vi.advanceTimersByTime(300)
      await flushPromises()
      vi.useRealTimers()
      if (change === 'step') run.index = run.index + 1
      else if (change === 'selection') sel.set([{ kind: 'state', id: 'list' }])
      else sel.set([{ kind: 'change', n: 1 }])
      await flushPromises()
      l.open()
      await flushPromises()
      expect([change, ins.pick, ins.evidence]).toEqual([change, undefined, null])
      if (change === 'change') expect(ins.head).toEqual({})
      reset()
    }
  })

  it('× closes the inspector', async () => {
    const { w, l } = make()
    await w.find('button.ih-close').trigger('click')
    expect(l.close).toHaveBeenCalledOnce()
  })

  it('maximise toggles, and double-clicking the header does too', async () => {
    const { w, l } = make()
    await w.find('button.ih-max').trigger('click')
    expect(l.maximised).toBe(true)
    await w.find('.ih').trigger('dblclick')
    expect(l.maximised).toBe(false)
  })

  it('a double-click on a header button does not toggle maximise', async () => {
    const { w, l } = make()
    await w.find('button.ih-max').trigger('dblclick')
    expect(l.maximised).toBe(false)
    await w.find('button.ih-close').trigger('dblclick')
    expect(l.maximised).toBe(false)
  })

  it('the header tip says where it is docked and why', () => {
    expect(make().w.find('.ih-t').attributes('aria-description')).toBe('Drag the header to dock left, right or bottom · now: right (default)')
    reset()
    expect(make({ preferredDock: 'left', width: 400 }).w.find('.ih-t').attributes('aria-description')).toBe(
      'Drag the header to dock left, right or bottom · now: left (too narrow, below for now)',
    )
  })

  it('the ⋯ menu docks to a side, marks the current one, and greys sides that do not fit', async () => {
    const { w, l } = make({ preferredDock: 'right' })
    await w.find('button.ih-more').trigger('click')
    await flushPromises()
    const items = [...document.querySelectorAll('.p-menu [role=menuitem]')]
    expect(items.map((e) => e.querySelector('.dm-label')?.textContent)).toEqual(['Dock: left', 'Dock: right', 'Dock: bottom'])
    expect(items.map((e) => !!e.querySelector('.dm-check'))).toEqual([false, true, false])
    ;(items[0].querySelector('a') ?? (items[0] as HTMLElement)).dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(l.setDock).toHaveBeenCalledWith('left')

    reset()
    const narrow = make({ preferredDock: 'right', width: 400 })
    await narrow.w.find('button.ih-more').trigger('click')
    await flushPromises()
    const n = [...document.querySelectorAll('.p-menu [role=menuitem]')]
    expect(n[0].getAttribute('aria-disabled')).toBe('true')
    expect(n[0].textContent).toContain('too narrow')
    expect(n[2].getAttribute('aria-disabled')).toBe('false')
  })

  it('Esc with the menu open closes the menu, not the inspector', async () => {
    const { w, l } = make()
    await w.find('button.ih-more').trigger('click')
    await flushPromises()
    expect(document.querySelector('.p-menu')).not.toBeNull()
    expect(w.find('button.ih-more').attributes('aria-expanded')).toBe('true')
    expect(handleEscape()).toBe(true)
    await flushPromises()
    expect((w.findComponent(Menu).vm as unknown as { overlayVisible: boolean }).overlayVisible).toBe(false)
    expect(w.find('button.ih-more').attributes('aria-expanded')).toBe('false')
    expect(l.close).not.toHaveBeenCalled()
    expect(handleEscape()).toBe(false) // no inspector layer in this test: nothing else active
  })

  it('a drop sets the side even when it equals the temporary fallback', async () => {
    const { w, l } = make({ preferredDock: 'right', width: 400 })
    await dragHeader(w, { x: 500, y: 600 }) // bottom zone; shown at the bottom already
    expect(l.setDock).toHaveBeenCalledWith('bottom')
  })

  it('a side drop that does not fit only hints, after release too, and keeps the side', async () => {
    vi.useFakeTimers()
    const { w, l } = make({ preferredDock: 'right', width: 400 })
    await dragHeader(w, { x: 100, y: 100 })
    expect(l.setDock).not.toHaveBeenCalled()
    const hint = document.querySelector('.dock-hint')
    expect(hint?.getAttribute('role')).toBe('status')
    expect(hint?.textContent).toContain('Too narrow')
    expect(hint?.textContent).toContain('right')
    await vi.advanceTimersByTimeAsync(4000)
    expect(document.querySelector('.dock-hint')).toBeNull()
  })

  it('losing the pointer capture cancels the drag', async () => {
    const { w, l } = make()
    const h = w.find('.ih')
    await h.trigger('pointerdown', { button: 0, clientX: 900, clientY: 58, pointerId: 1 })
    await h.trigger('pointermove', { clientX: 100, clientY: 100, pointerId: 1 })
    expect(document.querySelector('.dock-drop')).not.toBeNull()
    await h.trigger('lostpointercapture', { pointerId: 1 })
    expect(document.querySelector('.dock-drop')).toBeNull()
    await h.trigger('pointerup', { clientX: 100, clientY: 100, pointerId: 1 })
    expect(l.setDock).not.toHaveBeenCalled()
  })
})

describe('InspectorPane flash', () => {
  it('a flash asked for lights the header once', async () => {
    const { w } = make({}, {}, false)
    const layout = useLayout()
    expect(w.get('.ih').classes()).not.toContain('flash')
    layout.flash()
    await nextTick()
    expect(w.get('.ih').classes()).toContain('flash')
    // the light goes out by itself
    w.get('.ih').trigger('animationend')
    await nextTick()
    expect(w.get('.ih').classes()).not.toContain('flash')
  })
})

describe('「這張其實是…」 in the header', () => {
  function withRun(sel: Record<string, unknown> = {}) {
    const d = structuredClone(toy) as unknown as UiRun
    const r = make({}, { run: { doc: d, index: 1 }, ...sel }, false)
    return r
  }
  it('sits beside the name on the step, not on another state', async () => {
    const { w } = withRun()
    expect(w.find('.ih button.jm-pick').exists()).toBe(true)
    // the step's own state selected: still this step
    useSelection().set([{ kind: 'state', id: 'list' }], { kind: 'state', id: 'list' })
    await nextTick()
    expect(w.find('.ih button.jm-pick').exists()).toBe(true)
    useSelection().set([{ kind: 'state', id: 'result' }], { kind: 'state', id: 'result' })
    await nextTick()
    expect(w.find('.ih button.jm-pick').exists()).toBe(false)
  })

  it('shows while a selection inside a state gives way to the step', async () => {
    const { w } = withRun()
    useSelection().set([{ kind: 'node', state: 'list', event: 'pick_row_1', list: 'conditions', index: 2 }])
    await nextTick()
    expect(w.find('.ih button.jm-pick').exists()).toBe(false)
    useSelection().showStep = true
    await nextTick()
    expect(w.find('.ih button.jm-pick').exists()).toBe(true)
  })

  it('is not offered on the run as it goes on (its picture is no step\'s); a state selected, or looking back, has it', async () => {
    const d = structuredClone(toy) as unknown as UiRun
    d.run!.status = 'running'
    d.run!.steps.length = 2
    const { w } = make({}, { run: { doc: d, index: 1, follow: true }, connection: { status: [{ id: d.scenario.id, run: d.run!.id, run_status: 'running' }] } }, false)
    await nextTick()
    expect(useRun().live).toBe(d.run!.id)
    expect(w.find('.ih button.jm-pick').exists()).toBe(false)
    useSelection().set([{ kind: 'state', id: 'list' }], { kind: 'state', id: 'list' })
    await nextTick()
    expect(w.find('.ih button.jm-pick').exists()).toBe(true)
    useSelection().clear()
    useRun().select(0)
    await nextTick()
    expect(useRun().live).toBeNull()
    expect(w.find('.ih button.jm-pick').exists()).toBe(true)
  })

  it('is not offered on a step where the run waits (held, paused, handed over)', async () => {
    const d = structuredClone(toy) as unknown as UiRun
    const { w } = make({}, { run: { doc: d, index: 6 } }, false)
    await nextTick()
    expect(w.find('.ih button.jm-pick').exists()).toBe(false)
    useRun().select(5)
    await nextTick()
    expect(w.find('.ih button.jm-pick').exists()).toBe(true)
  })

  it('a pick adds no line under the header: it goes to the composer as a mark and words', async () => {
    const { w } = withRun()
    const agent = useAgent()
    agent.judge('result')
    await nextTick()
    expect(w.find('.ih-judge').exists()).toBe(false)
    expect(agent.text).toBe('@image1 Step #1 is really: result')
  })
})
