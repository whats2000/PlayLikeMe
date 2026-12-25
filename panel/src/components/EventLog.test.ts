import { createTestingPinia } from '@pinia/testing'
import { flushPromises, mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import toy from '../api/__fixtures__/toy-run.json'
import type { UiRun, UiStep } from '../api/contract'
import { api } from '../api/client'
import { i18n } from '../i18n'
import { useConnection } from '../stores/connection'
import { useInspector } from '../stores/inspector'
import { useLayout } from '../stores/layout'
import { useLog } from '../stores/log'
import { useRun } from '../stores/run'
import EventLog from './EventLog.vue'

const STATES = ['menu', 'list', 'result']

/** A run of `n` steps: a state every 10 steps, each step firing one of three events. */
function bigRun(n: number): UiRun {
  const d = structuredClone(toy) as unknown as UiRun
  const base = d.run!.steps[0]
  const steps: UiStep[] = []
  for (let k = 0; k < n; k++)
    steps.push({ ...structuredClone(base), seq: k, t_ms: 100 * k, state: STATES[Math.floor(k / 10) % 3], fired: [`e${k % 3}`], status: 'running', pause: null })
  d.run!.steps = steps
  d.run!.frame_ranges = [[0, n - 1, true]]
  d.run!.incidents = []
  d.run!.status = 'running'
  return d
}

const mounted: { unmount(): void }[] = []
let height = 600

function make(doc: UiRun) {
  const w = mount(EventLog, {
    attachTo: document.body,
    global: {
      plugins: [
        createTestingPinia({
          createSpy: vi.fn,
          stubActions: false,
          initialState: { run: { doc, index: doc.run!.steps.length - 1, follow: true }, log: { open: true } },
        }),
        i18n,
        PrimeVue,
      ],
    },
  })
  mounted.push(w)
  return { w, log: useLog(), run: useRun(), tree: () => w.get<HTMLElement>('[role="tree"]').element }
}

const settle = async () => {
  for (let k = 0; k < 4; k++) {
    await flushPromises()
    await nextTick()
  }
}

beforeEach(() => {
  i18n.global.locale.value = 'en'
  localStorage.clear()
  height = 600
  // jsdom does not scroll: a scroll puts the offset where asked and says so
  Element.prototype.scrollTo = function (this: Element, o?: ScrollToOptions | number) {
    if (typeof o === 'object' && o && typeof o.top === 'number') (this as HTMLElement).scrollTop = o.top
    this.dispatchEvent(new Event('scroll'))
  } as typeof Element.prototype.scrollTo
  // jsdom lays nothing out: the list's scroller is `height` px tall
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return this.getAttribute?.('role') === 'tree' ? height : 0
    },
  })
  // and as tall inside as the block that holds the rows
  Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return this.getAttribute?.('role') === 'tree' ? parseFloat((this.firstElementChild as HTMLElement | null)?.style.height ?? '') || 0 : 0
    },
  })
})
afterEach(() => {
  for (const w of mounted.splice(0)) w.unmount()
  document.body.innerHTML = ''
  delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientHeight
  delete (HTMLElement.prototype as unknown as Record<string, unknown>).scrollHeight
  vi.restoreAllMocks()
})

describe('EventLog', () => {
  it('each row can be marked, by its step and line', async () => {
    const { w } = make(bigRun(20))
    await settle()
    const rows = w.findAll('[role="treeitem"]')
    expect(rows.length).toBeGreaterThan(0)
    for (const r of rows) {
      expect(r.attributes('data-mark')).toMatch(/^log:\d+:/)
      expect(r.attributes('data-mark-name')).toMatch(/^Log #\d+/)
    }
    expect(new Set(rows.map((r) => r.attributes('data-mark'))).size).toBe(rows.length)
  })

  it('5000 lines render under 60 row elements', async () => {
    const { w, log } = make(bigRun(5000))
    await settle()
    expect(log.lines.length).toBeGreaterThanOrEqual(5000)
    const n = w.findAll('[role="treeitem"]').length
    expect(n).toBeGreaterThan(0)
    expect(n).toBeLessThan(60)
  })

  it('follow stops when scrolled up and counts new lines', async () => {
    const { w, log, run, tree } = make(bigRun(300))
    await settle()
    expect(log.stick).toBe(true)
    // scrolled up: no longer following
    tree().scrollTop = 0
    await w.get('[role="tree"]').trigger('scroll')
    expect(log.stick).toBe(false)
    // new lines leave the view where it is and are counted
    run.doc = bigRun(320)
    await settle()
    // 20 steps: 20 fired events and 2 state entries
    expect(log.fresh).toBe(22)
    expect(tree().scrollTop).toBe(0)
    const fresh = w.get('[data-testid="log-new"]')
    expect(fresh.text()).toContain('22 new')
    // its button goes back to the end and follows again
    window.matchMedia = vi.fn().mockReturnValue({ matches: true }) as unknown as typeof window.matchMedia
    await fresh.trigger('click')
    await settle()
    expect(log.stick).toBe(true)
    expect(log.fresh).toBe(0)
    expect(tree().scrollTop).toBeGreaterThan(0)
  })

  it('at the end it follows: new lines scroll the list to the end', async () => {
    const { log, run, tree } = make(bigRun(100))
    await settle()
    run.doc = bigRun(140)
    await settle()
    expect(log.stick).toBe(true)
    expect(log.fresh).toBe(0)
    expect(tree().scrollTop).toBeGreaterThan(0)
  })

  it('rows are a tree: headers at level 1, lines at level 2, with set size and position', async () => {
    height = 2000
    const { w } = make(bigRun(12))
    await settle()
    const items = w.findAll('[role="treeitem"]')
    const attrs = items.map((x) => [x.attributes('aria-level'), x.attributes('aria-posinset'), x.attributes('aria-setsize')])
    // 12 steps: 10 in menu, 2 in list; each fires one event
    expect(attrs.slice(0, 3)).toEqual([
      ['1', '1', '2'],
      ['2', '1', '10'],
      ['2', '2', '10'],
    ])
    expect(attrs[11]).toEqual(['1', '2', '2'])
    // one tab stop: the list itself
    expect(w.get('[role="tree"]').attributes('tabindex')).toBe('0')
    expect(w.findAll('[role="treeitem"][tabindex]').length).toBe(0)
  })

  it('a click on a row jumps to its step', async () => {
    height = 2000
    const { w, run } = make(bigRun(12))
    await settle()
    await w.findAll('[role="treeitem"]')[3].trigger('click')
    expect(run.index).toBe(2)
    expect(run.follow).toBe(false)
  })

  it('a click on the last line of a past run stays on that run', async () => {
    height = 2000
    const load = vi.spyOn(api, 'uiRun')
    const { w, run } = make(bigRun(12))
    useConnection().status = [{ id: 'toy', run: 'toy-0009', run_status: 'running' } as never]
    await settle()
    run.select(0)
    const rows = w.findAll('[role="treeitem"]')
    await rows[rows.length - 1].trigger('click')
    expect(load).not.toHaveBeenCalled()
    expect([run.index, run.follow]).toEqual([11, true])
  })

  it('↓ and Enter move in the list and jump', async () => {
    height = 2000
    const { w, run } = make(bigRun(12))
    await settle()
    const tree = w.get('[role="tree"]')
    await tree.trigger('keydown', { key: 'Home' })
    await tree.trigger('keydown', { key: 'ArrowDown' })
    await tree.trigger('keydown', { key: 'ArrowDown' })
    expect(tree.attributes('aria-activedescendant')).toBe('log-row-2')
    await tree.trigger('keydown', { key: 'Enter' })
    expect(run.index).toBe(1)
  })

  it('the count is always the rows in view of all rows, and while filtering the matching lines too', async () => {
    height = 2000
    const { w, log } = make(bigRun(12))
    await settle()
    // 12 steps: 2 headers and 12 lines, all in view
    expect(w.get('[data-testid="log-count"]').text()).toBe('1–14 / 14 rows · 14 lines')
    log.text = 'e1'
    await settle()
    expect(w.get('[data-testid="log-count"]').text()).toBe('1–6 / 6 rows · 4 / 14 lines')
    log.text = 'nothing-here'
    await settle()
    expect(w.get('[data-testid="log-none"]').text()).toContain('No events match “nothing-here”')
    // the message is not a row of the tree
    expect(w.find('[role="tree"] [data-testid="log-none"]').exists()).toBe(false)
    await w.get('[data-testid="log-none"] button').trigger('click')
    expect(log.text).toBe('')
  })

  it('Esc in the filter clears the words first, then the levels, and with nothing left closes the log', async () => {
    const { w, log } = make(bigRun(12))
    await settle()
    log.text = 'menu'
    log.off = ['info']
    await settle()
    const input = w.get('input')
    await input.trigger('keydown', { key: 'Escape' })
    expect([log.text, log.off]).toEqual(['', ['info']])
    await input.trigger('keydown', { key: 'Escape' })
    expect(log.off).toEqual([])
    expect(w.emitted('close')).toBeUndefined()
    const e = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    input.element.dispatchEvent(e)
    expect(w.emitted('close')).toHaveLength(1)
    // and it is not passed on (it would close the inspector or drop the selection)
    expect(e.defaultPrevented).toBe(true)
  })

  it('Esc in the list closes the log; Ctrl+F in the log goes to the filter', async () => {
    const { w, tree } = make(bigRun(12))
    await settle()
    tree().focus()
    const f = new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true, cancelable: true })
    tree().dispatchEvent(f)
    expect(f.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(w.get('input').element)
    tree().focus()
    const e = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    tree().dispatchEvent(e)
    expect(w.emitted('close')).toHaveLength(1)
    expect(e.defaultPrevented).toBe(true)
  })

  it('the close button names Esc; the count, the list and the way between matches explain themselves', async () => {
    const { w, log, tree } = make(bigRun(12))
    await settle()
    const tipOf = async (el: HTMLElement) => {
      el.focus()
      await settle()
      return document.querySelector('[role="tooltip"]')?.textContent ?? ''
    }
    expect(await tipOf(w.get<HTMLElement>('button[aria-label="Close"]').element)).toContain('Esc')
    expect(await tipOf(tree())).toContain('↑ ↓ one by one · Enter opens')
    log.text = 'menu'
    await settle()
    expect(await tipOf(w.get<HTMLElement>('[data-testid="log-count"]').element)).toMatch(/^\d+ lines? match(es)? the filter, of \d+ lines$/)
    expect(await tipOf(w.get<HTMLElement>('button[aria-label="Next matching step"]').element)).toContain('past the last it goes round to the first')
  })

  it('a scenario that cannot be read says so in the log', async () => {
    const { w, run } = make(bigRun(3))
    run.doc = null
    run.error = 'bad yaml'
    await settle()
    expect(w.get('[data-testid="log-none"]').text()).toBe('Cannot read this scenario')
  })

  it('the end line with an English reason says it is in the tip, and the tip has it', async () => {
    const d = bigRun(3)
    d.run!.status = 'stopped'
    d.run!.reason = 'the frame source closed'
    const { w } = make(d)
    await settle()
    const row = w.findAll('[role="treeitem"]').at(-1)!
    expect(row.text()).toContain('reason in the tip')
    row.element.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }))
    await new Promise((r) => setTimeout(r, 500))
    expect(document.querySelector('[role="tooltip"]')?.textContent).toContain('the frame source closed')
  })

  it('a click on a row with the inspector closed opens it and flashes it', async () => {
    height = 2000
    const { w } = make(bigRun(12))
    await settle()
    const layout = useLayout()
    layout.inspectorOpen = false
    const before = layout.flashes
    await w.findAll('[role="treeitem"]')[2].trigger('click')
    expect(layout.inspectorOpen).toBe(true)
    expect(layout.flashes).toBe(before + 1)
    // open already: no flash
    await w.findAll('[role="treeitem"]')[3].trigger('click')
    expect(layout.flashes).toBe(before + 1)
  })

  it('headers say they are open; a click on the stuck header brings its section head to the top', async () => {
    height = 200
    const { w, tree } = make(bigRun(60))
    await settle()
    expect(w.get('[aria-level="1"]').attributes('aria-expanded')).toBe('true')
    // scrolled into the middle of a section: its header sticks
    tree().scrollTop = 560
    await w.get('[role="tree"]').trigger('scroll')
    await settle()
    const pin = w.get('[data-testid="log-pin"]')
    await pin.trigger('click')
    await settle()
    const step = pin.attributes('data-step')
    const head = w.get(`[aria-level="1"][data-step="${step}"]`)
    expect(head.attributes('style')).toContain(`translateY(${tree().scrollTop}px)`)
  })

  it('a click on an event row opens that event in the inspector', async () => {
    height = 2000
    const { w } = make(bigRun(12))
    await settle()
    // rows: the head, then step 0 fires e0, step 1 fires e1
    await w.findAll('[role="treeitem"]')[2].trigger('click')
    await settle()
    expect(useInspector().pick).toBe('e1')
  })
})
