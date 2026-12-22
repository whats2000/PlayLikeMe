import { createTestingPinia } from '@pinia/testing'
import { mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { outsideTaken } from '../testing/keys'
import { nextTick } from 'vue'
import toy from '../api/__fixtures__/toy-run.json'
import type { FrameRange, UiRun } from '../api/contract'
import { dayClock } from '../domain/clock'
import { i18n } from '../i18n'
import { api } from '../api/client'
import { useConnection } from '../stores/connection'
import { useRun } from '../stores/run'
import Timeline from './Timeline.vue'
import TimelineBands from './TimelineBands.vue'
import { hitTest, rectOf } from '../domain/markTarget'
import { positions } from '../domain/timelineBands'
import { TIP_EVENT, tipShown } from '../directives/tooltip'

const mounted: { unmount(): void }[] = []

function make(run: Partial<{ doc: UiRun | null; index: number; follow: boolean }>) {
  const errors = vi.spyOn(console, 'error')
  const warns = vi.spyOn(console, 'warn')
  const w = mount(Timeline, {
    attachTo: document.body,
    global: { plugins: [createTestingPinia({ createSpy: vi.fn, stubActions: false, initialState: { run } }), i18n, PrimeVue] },
  })
  mounted.push(w)
  return { w, r: useRun(), errors, warns }
}

function withRanges(ranges: FrameRange[]): UiRun {
  const d = structuredClone(toy) as unknown as UiRun
  d.run!.frame_ranges = ranges
  return d
}

beforeEach(() => {
  i18n.global.locale.value = 'en'
})
afterEach(() => {
  // unmounted, so no earlier instance's window key listener answers this test's keys
  for (const w of mounted.splice(0)) w.unmount()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

/** Count the renders of the band layer from now on. */
function countRenders(w: ReturnType<typeof make>['w']) {
  const inst = w.findComponent(TimelineBands).vm.$ as unknown as { render: (...a: unknown[]) => unknown }
  const counter = { n: 0 }
  const render = inst.render
  inst.render = function (this: unknown, ...a: unknown[]) {
    counter.n++
    return render.apply(this, a)
  }
  return counter
}

function sized(el: Element, width = 800) {
  el.getBoundingClientRect = () => ({ left: 0, top: 100, right: width, bottom: 124, width, height: 24, x: 0, y: 100, toJSON() {} }) as DOMRect
}

/** step `i`'s wall-clock time as the track says it */
const timeOf = (i: number) => dayClock(withRanges([]).run!.steps[i].at, true)

describe('Timeline', () => {
  it('the track can be marked, named by the step it stands on', () => {
    const { w } = make({ doc: withRanges([[0, 7, true]]), index: 2, follow: false })
    const tr = w.get('.tl-track')
    expect(tr.attributes('data-mark')).toBe('timeline')
    expect(tr.attributes('data-mark-name')).toBe('Timeline #2')
  })

  it('a mark on the track is the step under the pointer, and stays on that step\'s x', async () => {
    const { w, r } = make({ doc: withRanges([[0, 7, true]]), index: 2, follow: false })
    const tr = w.get('.tl-track').element as HTMLElement
    sized(tr)
    document.elementFromPoint = () => tr
    const p = positions(r.steps)
    const j = 5
    const x = ((p[j] + p[j + 1]) / 2) * 800
    const seq = r.steps[j].seq
    const tg = hitTest(x, 110)
    expect(tg).toEqual({ kind: 'step', ref: `#${seq}`, seq, name: `Timeline #${seq}` })
    const at = rectOf(tg!)!
    expect([Math.round(at.x + at.width / 2), at.y, at.height]).toEqual([Math.round(x), 100, 24])
    // the playhead moves elsewhere: the mark stays on its step
    r.select(1)
    await nextTick()
    expect(Math.round(rectOf(tg!)!.x + 4)).toBe(Math.round(x))
    // a step this run does not have is not on screen
    expect(rectOf({ kind: 'step', ref: '#999', seq: 999, name: 'x' })).toBeNull()
  })

  it('timeline renders empty for a null run', () => {
    const { w, errors, warns } = make({ doc: null, index: 0, follow: true })
    expect(w.findAll('.tl-band')).toHaveLength(0)
    expect(w.findAll('.tl-tick')).toHaveLength(0)
    expect(w.find('.tl-cur').exists()).toBe(false)
    expect(errors).not.toHaveBeenCalled()
    expect(warns).not.toHaveBeenCalled()
  })

  it('draws kept, cleared and none bands and a red tick per incident', () => {
    const { w } = make({ doc: withRanges([[0, 1, null], [2, 3, false], [4, 7, true]]), index: 7, follow: true })
    const kinds = w.findAll('.tl-band').map((b) => b.attributes('data-frame'))
    expect(kinds).toContain('kept')
    expect(kinds).toContain('cleared')
    expect(kinds).toContain('none')
    expect(w.findAll('.tl-tick')).toHaveLength(1)
  })

  it('arrow keys step one at a time across cleared steps', async () => {
    const { w, r } = make({ doc: withRanges([[0, 1, null], [2, 3, false], [4, 7, true]]), index: 0, follow: false })
    const track = w.get('.tl-track')
    const seen: number[] = [r.index]
    for (let k = 0; k < 7; k++) {
      await track.trigger('keydown', { key: 'ArrowRight' })
      seen.push(r.index)
    }
    expect(seen).toEqual([0, 1, 2, 3, 4, 5, 6, 7])
    for (let k = 0; k < 3; k++) await track.trigger('keydown', { key: 'ArrowLeft' })
    expect(r.index).toBe(4)
    await track.trigger('keydown', { key: 'Home' })
    expect([r.index, r.follow]).toEqual([0, false])
    await track.trigger('keydown', { key: 'End' })
    expect([r.index, r.follow]).toEqual([7, true])
  })

  it('viewing another run while one is hosted: ⏭ shows, names that run, and it and End go to it', async () => {
    const load = vi.spyOn(api, 'uiRun').mockResolvedValue(structuredClone(toy) as unknown as UiRun)
    const { w } = make({ doc: structuredClone(toy) as unknown as UiRun, index: 7, follow: true })
    useConnection().status = [{ id: 'toy', run: 'toy-0003', run_status: 'running' } as never]
    await nextTick()
    const live = w.get('.tl-live')
    expect(live.classes()).not.toContain('ghost')
    expect(live.attributes('aria-label')).toBe('Back to the running #0003')
    await live.trigger('click')
    expect(load).toHaveBeenLastCalledWith('toy', 'toy-0003', 900_000)
    load.mockClear()
    await w.get('.tl-track').trigger('keydown', { key: 'End' })
    expect(load).toHaveBeenLastCalledWith('toy', 'toy-0003', 900_000)
  })

  it('dragging to the far right of a past run stays on that run: its newest step, followed', async () => {
    const load = vi.spyOn(api, 'uiRun')
    const { w, r } = make({ doc: structuredClone(toy) as unknown as UiRun, index: 2, follow: false })
    useConnection().status = [{ id: 'toy', run: 'toy-0003', run_status: 'running' } as never]
    await nextTick()
    const track = w.get('.tl-track')
    sized(track.element)
    await track.trigger('pointerdown', { button: 0, clientX: 799, clientY: 110, pointerId: 1 })
    await track.trigger('pointerup', { clientX: 799, clientY: 110, pointerId: 1 })
    expect(load).not.toHaveBeenCalled()
    expect([r.index, r.follow]).toEqual([7, true])
  })

  it('a press on an incident\'s line is its own step, however many steps share the pixel; a drag on from it scrubs', async () => {
    const d = withRanges([])
    const s0 = d.run!.steps[0]!
    d.run!.steps = Array.from({ length: 20000 }, (_, k) => ({ ...s0, seq: k, t_ms: k * 100 }))
    d.run!.incidents = [{ ...d.run!.incidents[0]!, seq: 22, recovered: true }]
    const { w, r } = make({ doc: d, index: 5000, follow: false })
    const track = w.get('.tl-track')
    sized(track.element)
    const b = track.element.getBoundingClientRect()
    const y = b.top + b.height / 2
    const x = b.left + (22.5 / 20000) * b.width
    await track.trigger('pointermove', { clientX: x + 4, clientY: y, pointerId: 1 })
    expect(document.querySelector('.tl-tip')!.textContent).toContain('#22 ')
    await track.trigger('pointerdown', { button: 0, clientX: x + 4, clientY: y, pointerId: 1 })
    await track.trigger('pointermove', { clientX: x + 5, clientY: y, pointerId: 1 })
    expect(r.index).toBe(22)
    await track.trigger('pointermove', { clientX: b.left + b.width / 2, clientY: y, pointerId: 1 })
    expect(Math.abs(r.index - 10000)).toBeLessThan(3)
    await track.trigger('pointerup', { clientX: b.left + b.width / 2, clientY: y, pointerId: 1 })
  })

  it('with a log filter the tip says by icon whether it keeps the step; the slider still says it in words', async () => {
    const { w } = make({ doc: withRanges([[0, 7, true]]), index: 2, follow: false })
    const track = w.get('.tl-track')
    sized(track.element)
    const hover = (j: number) => track.trigger('pointermove', { clientX: ((j + 0.5) / 8) * 800, clientY: 102, pointerId: 1 })
    await hover(2)
    expect(document.querySelector('.tl-match')).toBeNull()
    await w.setProps({ match: (i: number) => i === 2 })
    for (const [j, kept] of [[2, 'true'], [4, 'false']] as const) {
      await hover(j)
      await nextTick()
      expect(document.querySelector('.tl-match')!.getAttribute('data-match')).toBe(kept)
      expect(document.querySelector('.tl-tip')!.textContent).not.toContain('filter')
    }
    expect(document.querySelector('.tl-match')!.getAttribute('aria-label')).toBe('does not match the filter')
    expect(track.attributes('aria-valuetext')).toContain('matches the filter')
  })

  it('waiting, transit and unknown steps look and read apart; a recovered incident is green and says where', async () => {
    const d = withRanges([[0, 7, true]])
    d.run!.steps[3]!.fired = ['start']
    d.run!.steps[3]!.status = 'expecting'
    d.run!.steps[4]!.status = 'expecting'
    d.run!.incidents = [{ ...d.run!.incidents[0]!, recovered: true }]
    const { w } = make({ doc: d, index: 4, follow: false })
    const kinds = w.findAll('rect.tl-band').map((b) => b.attributes('data-kind'))
    expect(kinds).toEqual(expect.arrayContaining(['state', 'transit', 'unknown', 'wait']))
    expect(w.get('rect.tl-band[data-kind="wait"]').attributes('style')).toContain('var(--border-strong)')
    expect(w.get('rect.tl-band[data-kind="transit"]').attributes('style')).toContain('var(--border)')
    expect(w.get('rect.tl-band[data-kind="unknown"]').attributes('style')).toContain('var(--warn)')
    expect(w.get('.tl-track').attributes('aria-valuetext')).toBe(`#4 · ${timeOf(4)} · transit · waiting for list 0.1s / 2.0s`)
    expect(w.get('.tl-tick').attributes('data-ok')).toBe('true')
    Object.assign(useRun().doc!.run!.steps[7]!, { seq: 7, status: 'running' })
    useRun().index = 6
    await nextTick()
    expect(w.get('.tl-track').attributes('aria-valuetext')).toMatch(/ · incident · later recovered at #7$/)
  })

  it('a paused step reads as paused; a step with a log warning says so', () => {
    const { w, r } = make({ doc: withRanges([[0, 7, true]]), index: 6, follow: false })
    expect(w.get('.tl-track').attributes('aria-valuetext')).toBe(`#6 · ${timeOf(6)} · Needs you · incident`)
    r.index = 4
    return nextTick().then(() => expect(w.get('.tl-track').attributes('aria-valuetext')).toBe(`#4 · ${timeOf(4)} · unknown screen · warning`))
  })

  it('the slider says the step it is on, with the frame state', async () => {
    const { w } = make({ doc: withRanges([[0, 1, null], [2, 3, false], [4, 7, true]]), index: 2, follow: false })
    const track = w.get('.tl-track')
    expect(track.attributes('aria-valuenow')).toBe('2')
    expect(track.attributes('aria-valuemax')).toBe('7')
    expect(track.attributes('aria-valuetext')).toBe(`#2 · ${timeOf(2)} · result · cleared`)
  })

  it('a step the storage limit cleared says so', () => {
    const doc = withRanges([[0, 1, null], [2, 3, false], [4, 7, true]])
    doc.run!.limit_cut = true
    const { w } = make({ doc, index: 2, follow: false })
    expect(w.get('.tl-track').attributes('aria-valuetext')).toBe(`#2 · ${timeOf(2)} · result · frame cleared by the storage limit`)
  })

  it('⏭ is dimmed while live, in its place; looking back it returns to live', async () => {
    const { w, r } = make({ doc: withRanges([[0, 7, true]]), index: 3, follow: false })
    const live = w.get('.tl-live')
    expect(live.attributes('aria-disabled')).toBeUndefined()
    await live.trigger('click')
    expect([r.index, r.follow]).toEqual([7, true])
    expect(w.get('.tl-live').attributes('aria-disabled')).toBe('true')
  })

  it('hovering and scrubbing do not re-render the band layer; a live step does', async () => {
    const { w, r } = make({ doc: withRanges([[0, 1, null], [2, 3, false], [4, 7, true]]), index: 7, follow: true })
    const track = w.get('.tl-track')
    sized(track.element)
    const renders = countRenders(w)
    for (const x of [50, 150, 300, 450, 600]) await track.trigger('pointermove', { clientX: x, clientY: 110 })
    expect(w.find('.tl-hov').exists()).toBe(true)
    await track.trigger('keydown', { key: 'ArrowLeft' })
    await track.trigger('keydown', { key: 'Home' })
    expect(r.index).toBe(0)
    expect(renders.n).toBe(0)
    r.stepItem({ type: 'step', scenario: 'toy', run: 'toy-0001', seq: 7, t_ms: 800, state: 'menu', status: 'running', fired: [], swapped: false, frame: 'run/toy-0001/x' })
    await nextTick()
    expect(renders.n).toBe(1)
    expect(w.get('.tl-track').attributes('aria-valuemax')).toBe('8')
  })

  it('its tip gives way to another tip, and says it shows (one tip at a time, as the demo)', async () => {
    const { w } = make({ doc: withRanges([[0, 7, true]]), index: 3, follow: false })
    const track = w.get('.tl-track')
    sized(track.element)
    const seen: string[] = []
    const f = (e: Event) => seen.push((e as CustomEvent).detail)
    document.addEventListener(TIP_EVENT, f)
    await track.trigger('pointermove', { clientX: 300, clientY: 110 })
    await nextTick()
    expect(document.querySelector('.tl-tip')).not.toBeNull()
    expect(seen).toContain('timeline')
    tipShown('shared')
    await nextTick()
    // (teleported to the body; it leaves through its fade)
    expect(document.querySelector('.tl-tip-at:not(.plm-tip-leave-active)')).toBeNull()
    document.removeEventListener(TIP_EVENT, f)
  })

  it('a focus that has moved on before its tip is drawn shows no tip (Tab passes through)', async () => {
    const { w } = make({ doc: withRanges([[0, 7, true]]), index: 3, follow: false })
    const track = w.get('.tl-track')
    sized(track.element)
    const next = document.createElement('button')
    document.body.append(next)
    const seen: string[] = []
    const f = (e: Event) => seen.push((e as CustomEvent).detail)
    document.addEventListener(TIP_EVENT, f)
    ;(track.element as HTMLElement).focus()
    next.focus()
    await new Promise((r) => requestAnimationFrame(() => r(null)))
    await nextTick()
    expect(document.querySelector('.tl-tip')).toBeNull()
    expect(seen).not.toContain('timeline')
    // focus that stays: its tip shows
    ;(track.element as HTMLElement).focus()
    await new Promise((r) => requestAnimationFrame(() => r(null)))
    await nextTick()
    expect(document.querySelector('.tl-tip')).not.toBeNull()
    document.removeEventListener(TIP_EVENT, f)
  })

  it('← → step from anywhere inside the canvas region, not from other controls', async () => {
    const { r } = make({ doc: withRanges([[0, 7, true]]), index: 3, follow: false })
    const region = document.createElement('div')
    region.dataset.region = 'canvas'
    region.tabIndex = -1
    const inner = document.createElement('button')
    region.appendChild(inner)
    const field = document.createElement('input')
    document.body.append(region, field)
    const press = (el: HTMLElement, key: string) =>
      el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
    inner.focus()
    press(inner, 'ArrowRight')
    expect(r.index).toBe(4)
    region.focus()
    press(region, 'ArrowLeft')
    expect(r.index).toBe(3)
    field.focus()
    press(field, 'ArrowRight')
    expect(r.index).toBe(3)
  })

  it('PageUp and PageDown on the track step by 10', async () => {
    const doc = withRanges([[0, 7, true]])
    const { w, r } = make({ doc, index: 0, follow: false })
    const track = w.get('.tl-track')
    await track.trigger('keydown', { key: 'PageDown' })
    expect(r.index).toBe(7)
    r.select(7)
    await track.trigger('keydown', { key: 'PageUp' })
    expect(r.index).toBe(0)
  })

  it('← → still step though something outside the page marked the key handled', () => {
    const { r } = make({ doc: withRanges([[0, 7, true]]), index: 3, follow: false })
    const b = document.createElement('button')
    document.body.append(b)
    b.focus()
    b.dispatchEvent(outsideTaken('ArrowRight'))
    expect(r.index).toBe(4)
    b.remove()
  })

  it('← → Home End step from any button, not from fields, sliders, separators, menus or scrolling lists', async () => {
    const { r } = make({ doc: withRanges([[0, 7, true]]), index: 3, follow: false })
    const press = (el: HTMLElement, key: string, opts: KeyboardEventInit = {}) =>
      el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...opts }))
    const titleButton = document.createElement('button')
    const sash = document.createElement('div')
    sash.setAttribute('role', 'separator')
    sash.tabIndex = 0
    const menu = document.createElement('div')
    menu.setAttribute('role', 'menu')
    const item = document.createElement('button')
    menu.appendChild(item)
    const list = document.createElement('div')
    list.className = 'ib-sc'
    const inList = document.createElement('button')
    list.appendChild(inList)
    document.body.append(titleButton, sash, list)
    titleButton.focus()
    press(titleButton, 'ArrowRight')
    expect(r.index).toBe(4)
    press(titleButton, 'ArrowRight', { shiftKey: true })
    expect(r.index).toBe(4)
    sash.focus()
    press(sash, 'ArrowRight')
    expect(r.index).toBe(4)
    inList.focus()
    press(inList, 'ArrowLeft')
    expect(r.index).toBe(3)
    press(inList, 'End')
    expect(r.index).toBe(3)
    document.body.append(menu)
    item.focus()
    press(item, 'ArrowRight')
    expect(r.index).toBe(3)
    menu.remove()
    titleButton.focus()
    press(titleButton, 'End')
    expect([r.index, r.follow]).toEqual([7, true])
  })
})
