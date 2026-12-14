import { createTestingPinia } from '@pinia/testing'
import { flushPromises, mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import toy from '../api/__fixtures__/toy-run.json'
import type { UiRun, UiStep } from '../api/contract'
import { i18n } from '../i18n'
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
  height = 600
  // jsdom lays nothing out: the list's scroller is `height` px tall
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return this.getAttribute?.('role') === 'tree' ? height : 0
    },
  })
})
afterEach(() => {
  for (const w of mounted.splice(0)) w.unmount()
  document.body.innerHTML = ''
  delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientHeight
  vi.restoreAllMocks()
})

describe('EventLog', () => {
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
    const fresh = w.get('.lnew')
    expect(fresh.text()).toContain('22 new')
    // its button goes back to the end and follows again
    window.matchMedia = vi.fn().mockReturnValue({ matches: true }) as unknown as typeof window.matchMedia
    tree().scrollTo = vi.fn() as unknown as typeof Element.prototype.scrollTo
    await fresh.trigger('click')
    expect(log.stick).toBe(true)
    expect(log.fresh).toBe(0)
    expect(tree().scrollTo).toHaveBeenCalled()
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

  it('the count shows matches / total only while filtering; no match says so and offers to clear', async () => {
    height = 2000
    const { w, log } = make(bigRun(12))
    await settle()
    expect(w.find('[data-testid="log-count"]').exists()).toBe(false)
    log.text = 'e1'
    await settle()
    expect(w.get('[data-testid="log-count"]').text()).toMatch(/^\d+ \/ \d+$/)
    log.text = 'nothing-here'
    await settle()
    expect(w.get('.lf-none').text()).toContain('No events match “nothing-here”')
    await w.get('.lf-none button').trigger('click')
    expect(log.text).toBe('')
  })

  it('Esc clears the words first, then the levels, then closes', async () => {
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
    await input.trigger('keydown', { key: 'Escape' })
    expect(w.emitted('close')).toHaveLength(1)
  })
})
