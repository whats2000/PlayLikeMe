import { EditorView } from '@codemirror/view'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import PrimeVue from 'primevue/config'
import { nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import { api } from '../api/client'
import type { ScenarioStatus, UiRun } from '../api/contract'
import { handleEscape } from '../domain/escStack'
import { i18n } from '../i18n'
import { useAgent } from '../stores/agent'
import { useCode } from '../stores/code'
import { useConnection } from '../stores/connection'
import { useMarks } from '../stores/marks'
import { useRun } from '../stores/run'
import CodeReader from './CodeReader.vue'

vi.mock('../composables/markShot', () => ({ thumbOf: vi.fn(async () => null), frameThumb: vi.fn(async () => null), imageThumb: vi.fn(() => null), shotScale: () => 1 }))

const MOVE = ['"""Picks the next move."""', 'from playlikeme import Node', '', 'class NextMove(Node):', '    # the board as read', '    def run(self, board):', '        return "left"', ''].join('\n')
const CODE = {
  files: [
    { path: 'nodes/__init__.py', text: 'from .next_move import NextMove\n' },
    { path: 'nodes/next_move.py', text: MOVE },
    { path: 'nodes/requirements.txt', text: 'grid-tools>=1\n' },
    { path: 'nodes/table.bin', text: null },
  ],
  nodes: [{ node: 'local.next_move', file: 'nodes/next_move.py', from: 4, to: 7 }],
}

let w: VueWrapper | undefined
let ground: HTMLElement
function setup() {
  setActivePinia(createPinia())
  const d = structuredClone(toy) as unknown as UiRun
  Object.assign(d.scenario, { version: 3, ref: 'v3' })
  useRun().doc = d
  const conn = useConnection()
  conn.state = 'online'
  conn.status = [{ id: 'toy', run: null, run_status: null, source: null, trusted: true, code: true } as ScenarioStatus]
  w = mount(CodeReader, { attachTo: ground, global: { plugins: [i18n, PrimeVue], directives: { tooltip: {} }, stubs: { transition: false } } })
  return { code: useCode(), marks: useMarks(), agent: useAgent(), run: useRun() }
}
const q = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector<T>(s)
/** the lines picked, counted from 1 */
const on = () => [...document.querySelectorAll('.cm-line')].flatMap((x, i) => (x.classList.contains('cr-on') ? [i + 1] : []))
const number = (n: number) => [...document.querySelectorAll<HTMLElement>('.cm-lineNumbers .cm-gutterElement')].find((x) => x.textContent === String(n) && x.style.visibility !== 'hidden')!
/** the middle of line n, client px, each line 20 px high (there is no layout here) */
const middle = (n: number): number => EditorView.findFromDOM(q('.cm-editor')!)!.documentTop + 20 * n - 10
/** a press on line n's number */
function press(n: number, init: MouseEventInit = {}): void {
  const el = number(n)
  el.getBoundingClientRect = () => new DOMRect(0, middle(n) - 7, 44, 14)
  mouse(el, 'mousedown', init)
}
const mouse = (el: EventTarget, type: string, init: MouseEventInit = {}) => el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...init }))
const key = (el: Element, k: string, init: KeyboardEventInit = {}) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init }))
const content = () => q('.cm-content')!

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  i18n.global.locale.value = 'zh-TW'
  ground = document.createElement('div')
  ground.dataset.region = 'canvas'
  document.body.append(ground)
  vi.spyOn(api, 'scenarioCode').mockImplementation(async () => structuredClone(CODE))
  vi.spyOn(EditorView.prototype, 'lineBlockAtHeight').mockImplementation(function (this: EditorView, h: number) {
    return this.lineBlockAt(this.state.doc.line(Math.max(1, Math.min(this.state.doc.lines, Math.ceil(h / 20)))).from)
  })
})
afterEach(() => {
  w?.unmount()
  w = undefined
  document.body.innerHTML = ''
  i18n.global.locale.value = 'en'
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('the files', () => {
  it('are tabs, the one that does the work open, its lines numbered', async () => {
    const { code } = setup()
    expect(q('.cr')).toBeNull()
    await code.open()
    await flushPromises()
    expect(q('.cr')!.getAttribute('aria-label')).toBe('toy 的程式碼')
    expect([...document.querySelectorAll('.cr-tab')].map((x) => x.textContent)).toEqual(['__init__.py', 'next_move.py', 'requirements.txt', 'table.bin'])
    expect(q('.cr-tab[aria-selected="true"]')!.textContent).toBe('next_move.py')
    // seven lines: the newline at the end starts no eighth
    expect(document.querySelectorAll('.cm-line').length).toBe(7)
    expect(content().getAttribute('contenteditable')).toBe('false')
    expect(on()).toEqual([])
  })
  it('a tab shows its file, with nothing picked', async () => {
    const { code } = setup()
    await code.openNode('local.next_move')
    await flushPromises()
    expect(on()).toEqual([4, 5, 6, 7])
    q('.cr-tab[data-file="nodes/requirements.txt"]')!.click()
    await flushPromises()
    expect(content().textContent).toBe('grid-tools>=1')
    expect(on()).toEqual([])
    q('.cr-tab[data-file="nodes/table.bin"]')!.click()
    await flushPromises()
    expect(q('.cr-no')!.textContent).toBe('這個檔案不是文字，或太大，這裡看不了')
    expect(q('.cr-b')!.style.display).toBe('none')
  })
})

describe('lines', () => {
  it('are picked by their numbers: one, dragged to more, stretched with Shift, let go with a click in the text', async () => {
    const { code } = setup()
    await code.open()
    await flushPromises()
    press(2)
    await nextTick()
    expect(on()).toEqual([2])
    mouse(window, 'mousemove', { clientY: middle(3) })
    await nextTick()
    expect(on()).toEqual([2, 3])
    // the button waits for the end of the press
    expect(q('.cr-ask')).toBeNull()
    mouse(window, 'mouseup')
    await nextTick()
    expect(q('.cr-ask')!.textContent).toBe('問 AI')
    press(5, { shiftKey: true })
    mouse(window, 'mouseup')
    await nextTick()
    expect(on()).toEqual([2, 3, 4, 5])
    press(1, { shiftKey: true })
    mouse(window, 'mouseup')
    await nextTick()
    expect(on()).toEqual([1, 2])
    mouse(content(), 'mousedown', { detail: 1 })
    mouse(content(), 'mouseup', { detail: 1 })
    await nextTick()
    expect(on()).toEqual([])
    expect(q('.cr-ask')).toBeNull()
  })
  it('are picked from the keyboard: Shift+arrows, all with Ctrl+A', async () => {
    const { code } = setup()
    await code.openNode('local.next_move')
    await flushPromises()
    expect(document.activeElement).toBe(content())
    key(content(), 'ArrowUp', { shiftKey: true })
    await nextTick()
    expect(on()).toEqual([4, 5, 6])
    key(content(), 'a', { code: 'KeyA', ctrlKey: true })
    await nextTick()
    expect(on()).toEqual([1, 2, 3, 4, 5, 6, 7])
    // the arrows alone are not taken: they scroll
    const plain = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })
    content().dispatchEvent(plain)
    expect(plain.defaultPrevented).toBe(false)
  })
  it('copied, are those lines as they are written', async () => {
    const { code } = setup()
    await code.openNode('local.next_move')
    await flushPromises()
    const setData = vi.fn()
    const e = new Event('copy', { bubbles: true, cancelable: true })
    Object.assign(e, { clipboardData: { setData, clearData() {} } })
    content().dispatchEvent(e)
    expect(setData).toHaveBeenCalledExactlyOnceWith('text/plain', MOVE.split('\n').slice(3, 7).join('\n'))
  })
  it('問 AI marks them and asks what they do; the code stays open', async () => {
    const { code, marks, agent } = setup()
    await code.openNode('local.next_move')
    await flushPromises()
    q('.cr-ask')!.click()
    await flushPromises()
    expect(marks.marks.map((m) => m.target)).toEqual([{ kind: 'dom', ref: 'code:v3:nodes/next_move.py:4-7', name: 'next_move.py 4–7' }])
    expect(agent.text).toBe('@圖片1 這幾行在做什麼？')
    expect(agent.open).toBe(true)
    expect(code.shown).not.toBeNull()
  })
  it('each line can be marked by itself', async () => {
    const { code } = setup()
    await code.open()
    await flushPromises()
    const l = document.querySelectorAll<HTMLElement>('.cm-line')[5]!
    expect(l.dataset.mark).toBe('code:v3:nodes/next_move.py:6-6')
    expect(l.dataset.markName).toBe('next_move.py 6')
  })
})

describe('Esc', () => {
  it('closes it at once over the lines it was opened at', async () => {
    const { code } = setup()
    await code.openNode('local.next_move')
    await flushPromises()
    expect(handleEscape()).toBe(true)
    expect(code.shown).toBeNull()
  })
  it('lets go of lines picked by hand first', async () => {
    const { code } = setup()
    await code.openNode('local.next_move')
    await flushPromises()
    press(2)
    mouse(window, 'mouseup')
    await nextTick()
    handleEscape()
    await nextTick()
    expect(code.shown).not.toBeNull()
    expect(on()).toEqual([])
    handleEscape()
    expect(code.shown).toBeNull()
  })
  it('closes the search first', async () => {
    const { code } = setup()
    await code.openNode('local.next_move')
    await flushPromises()
    key(content(), 'f', { code: 'KeyF', ctrlKey: true })
    await flushPromises()
    const field = q<HTMLInputElement>('.cr-find input')!
    expect(document.activeElement).toBe(field)
    key(field, 'Escape')
    await nextTick()
    expect(q('.cr-find')).toBeNull()
    expect(document.activeElement).toBe(content())
    expect(code.shown).not.toBeNull()
  })
})

it('the search finds in the whole file, capitals or not, and goes round', async () => {
  const { code } = setup()
  await code.open()
  await flushPromises()
  key(content(), 'f', { code: 'KeyF', ctrlKey: true })
  await flushPromises()
  const field = q<HTMLInputElement>('.cr-find input')!
  field.value = 'node'
  field.dispatchEvent(new Event('input', { bubbles: true }))
  await flushPromises()
  expect(q('.cr-n')!.textContent).toBe('1/2')
  expect(document.querySelectorAll('.cr-hit').length).toBe(2)
  key(field, 'Enter')
  await flushPromises()
  expect(q('.cr-n')!.textContent).toBe('2/2')
  key(field, 'Enter')
  await flushPromises()
  expect(q('.cr-n')!.textContent).toBe('1/2')
  field.value = 'nowhere'
  field.dispatchEvent(new Event('input', { bubbles: true }))
  await flushPromises()
  expect(q('.cr-n')!.textContent).toBe('找不到')
})

describe('the focus', () => {
  it('goes back to the button that opened it', async () => {
    const { code } = setup()
    const b = document.createElement('button')
    document.body.append(b)
    b.focus()
    await code.open()
    await flushPromises()
    expect(document.activeElement).toBe(content())
    q('.cr-h > [data-a="close"]')!.click()
    await flushPromises()
    expect(document.activeElement).toBe(b)
  })
  it('goes to the canvas when what opened it is gone', async () => {
    const { code } = setup()
    const c = document.createElement('canvas')
    c.tabIndex = 0
    ground.prepend(c)
    await code.open()
    await flushPromises()
    code.close()
    await flushPromises()
    expect(document.activeElement).toBe(c)
  })
  it('stays in the composer when the reader closes behind it', async () => {
    const { code } = setup()
    await code.open()
    await flushPromises()
    const f = document.createElement('textarea')
    document.body.append(f)
    f.focus()
    code.close()
    await flushPromises()
    expect(document.activeElement).toBe(f)
  })
})
