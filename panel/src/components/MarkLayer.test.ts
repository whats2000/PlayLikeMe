import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import toy from '../api/__fixtures__/toy-run.json'
import type { UiRun } from '../api/contract'
import { handleEscape } from '../domain/escStack'
import { addSurface, type MarkTarget } from '../domain/markTarget'
import { i18n } from '../i18n'
import { useAgent } from '../stores/agent'
import { useCanvas } from '../stores/canvas'
import { useConnection } from '../stores/connection'
import { useMarks } from '../stores/marks'
import { useRun } from '../stores/run'
import MarkLayer from './MarkLayer.vue'

vi.mock('../composables/markShot', () => ({
  thumbOf: vi.fn(async () => null),
  panelShot: vi.fn(async () => null),
}))

const menu: MarkTarget = { kind: 'node', ref: { kind: 'state', id: 'menu' }, name: 'menu' }
const R = { x: 100, y: 100, width: 80, height: 40 }
const offs: (() => void)[] = []
const mounted: { unmount(): void }[] = []

async function make() {
  const pinia = createPinia()
  setActivePinia(pinia)
  useRun().doc = structuredClone(toy) as unknown as UiRun
  useConnection().state = 'online'
  // a canvas whose one thing, "menu", sits at R
  const inR = (x: number, y: number) => x >= R.x && x <= R.x + R.width && y >= R.y && y <= R.y + R.height
  offs.push(addSurface('canvas', { hit: (x, y) => (inR(x, y) ? menu : null), rect: (t) => (t.kind === 'node' ? R : null) }))
  const w = mount(MarkLayer, { attachTo: document.body, global: { plugins: [pinia, i18n, PrimeVue] } })
  mounted.push(w)
  return { w, marks: useMarks(), agent: useAgent(), canvas: useCanvas() }
}
function pointer(type: string, x: number, y: number, o: PointerEventInit = {}) {
  const e = new PointerEvent(type, { clientX: x, clientY: y, button: 0, bubbles: true, cancelable: true, ...o })
  document.body.dispatchEvent(e)
  return e
}
async function click(x: number, y: number, o: PointerEventInit = {}) {
  const down = pointer('pointerdown', x, y, o)
  pointer('pointerup', x, y, o)
  // the click a press makes comes in the same turn; anything after is the page's again
  await new Promise((r) => setTimeout(r, 0))
  return down
}
const frame = () => new Promise((r) => requestAnimationFrame(() => r(null)))

beforeEach(() => {
  i18n.global.locale.value = 'en'
})
afterEach(() => {
  // Esc layers outlive a test's pinia: none is left picking
  useMarks().picking = false
  for (const w of mounted.splice(0)) w.unmount()
  while (offs.length) offs.pop()!()
  document.body.innerHTML = ''
})

describe('MarkLayer', () => {
  it('Alt+click starts picking and marks the thing; the click does not reach the page', async () => {
    const { marks } = await make()
    const down = await click(120, 110, { altKey: true })
    expect(down.defaultPrevented).toBe(true)
    expect(marks.picking).toBe(true)
    expect(marks.marks.map((m) => m.target)).toEqual([menu])
    // the bar says what was added, and 完成 ends picking
    const bar = document.querySelector('.mk-bar')!
    expect(bar.textContent).toContain('1 line added to the message')
    bar.querySelector<HTMLButtonElement>('[data-a="done"]')!.click()
    await nextTick()
    expect(marks.picking).toBe(false)
  })

  it('hovering names the target; a second click takes the mark back; a drag marks a free box', async () => {
    const { marks } = await make()
    marks.start()
    await nextTick()
    pointer('pointermove', 120, 110)
    await nextTick()
    expect(document.querySelector('.mk-hl')!.textContent).toContain('menu')
    await click(120, 110)
    pointer('pointermove', 121, 111)
    await nextTick()
    expect(document.querySelector('.mk-hl')!.textContent).toContain('Click again to remove @image1')
    await click(120, 110)
    expect(marks.marks).toEqual([])
    // a press on empty space that never moves marks nothing; a drag past 5 px marks a box
    await click(10, 10)
    expect(marks.marks).toEqual([])
    pointer('pointerdown', 10, 10)
    pointer('pointermove', 60, 40)
    pointer('pointerup', 60, 40)
    await nextTick()
    expect(marks.marks.map((m) => m.target)).toEqual([{ kind: 'box', rect: { x: 10, y: 10, width: 50, height: 30 } }])
  })

  it('Esc ends picking first', async () => {
    const { marks } = await make()
    marks.start()
    expect(handleEscape()).toBe(true)
    expect(marks.picking).toBe(false)
  })

  it('badges: hovering shows a dashed outline only; a click or Enter goes to the mark', async () => {
    const { marks, canvas } = await make()
    marks.pick(menu)
    marks.stop()
    await frame()
    await nextTick()
    const badge = document.querySelector<HTMLButtonElement>('[data-badge="1"]')!
    expect(badge).not.toBeNull()
    badge.dispatchEvent(new MouseEvent('mouseenter'))
    await nextTick()
    expect(document.querySelector('.mk-peek')).not.toBeNull()
    // the canvas does not move for a hover
    expect(canvas.reveal).toBeNull()
    const go = vi.spyOn(marks, 'goTo').mockResolvedValue()
    badge.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    expect(go).toHaveBeenCalledWith(1)
    badge.click()
    expect(go).toHaveBeenCalledTimes(2)
    await flushPromises()
  })

  it('a mark not on screen shows its badge grey with why', async () => {
    const { marks, canvas } = await make()
    marks.pick(menu)
    canvas.enterState('list')
    await frame()
    await nextTick()
    const badge = document.querySelector<HTMLElement>('[data-badge="1"]')!
    expect(badge.classList.contains('away')).toBe(true)
    expect(badge.textContent).toContain('level 1')
  })
})
