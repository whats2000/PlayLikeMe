import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import { api } from '../api/client'
import type { UiRun } from '../api/contract'
import { i18n } from '../i18n'
import { useCanvas } from '../stores/canvas'
import { useCode } from '../stores/code'
import { useRun } from '../stores/run'
import type { CanvasHost } from './host'
import { editLetter, inKeyArea, litegraphKey, useViewOnlyKeys } from './useViewOnlyKeys'

const codeOf = (k: string) => (k.length === 1 && /[a-z]/i.test(k) ? `Key${k.toUpperCase()}` : k)
const key = (key: string, mods: { ctrlKey?: boolean; metaKey?: boolean } = {}, type = 'keydown') => ({ type, key, code: codeOf(key), ctrlKey: false, metaKey: false, ...mods })

describe('litegraphKey', () => {
  it('keeps Backspace from litegraph, which would take it as delete and stop it', () => {
    expect(litegraphKey(key('Backspace'))).toBe(false)
  })
  it('keeps Delete and Ctrl/Cmd+C from litegraph, which would delete or copy and stop the key', () => {
    for (const k of [key('Delete'), key('c', { ctrlKey: true }), key('C', { ctrlKey: true }), key('c', { metaKey: true })]) expect(litegraphKey(k)).toBe(false)
  })
  it('still gives litegraph the keys it navigates with and every key up', () => {
    for (const k of [key(' '), key('c'), key('a', { ctrlKey: true }), key('Escape'), key('Backspace', {}, 'keyup')]) expect(litegraphKey(k)).toBe(true)
  })
})

describe('keys by where they sit, not what they type', () => {
  it('Ctrl+C on a non-Latin layout (the key types another letter) is still kept from litegraph', () => {
    // a Cyrillic layout: the C key types с, but its code is still KeyC
    expect(litegraphKey({ type: 'keydown', key: 'с', code: 'KeyC', ctrlKey: true, metaKey: false })).toBe(false)
    expect(litegraphKey({ type: 'keydown', key: 'с', code: 'KeyC', ctrlKey: false, metaKey: true })).toBe(false)
  })
  it('names the editing letter by its code: Ctrl+Z/Y/X/C/V on any layout, nothing else', () => {
    expect(editLetter({ code: 'KeyC', key: 'с' })).toBe('c')
    expect(editLetter({ code: 'KeyV', key: 'м' })).toBe('v')
    expect(editLetter({ code: 'KeyZ', key: 'я' })).toBe('z')
    expect(editLetter({ code: 'KeyA', key: 'ф' })).toBe(null)
    expect(editLetter({ code: 'Digit1', key: '1' })).toBe(null)
  })
})

describe('inKeyArea: where Enter and Backspace answer', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })
  const put = (html: string): HTMLElement => {
    document.body.innerHTML = html
    return document.body.querySelector('#x') as HTMLElement
  }
  it('answers on the page itself and on anything in the canvas area or the inspector', () => {
    expect(inKeyArea(null)).toBe(true)
    expect(inKeyArea(document.body)).toBe(true)
    expect(inKeyArea(put('<div data-region="inspector"><div id="x" tabindex="0"></div></div>'))).toBe(true)
    expect(inKeyArea(put('<div data-region="canvas"><button id="x"></button></div>'))).toBe(true)
  })
  it('does not answer in a field, a menu, a dialog, a popover, the log or elsewhere', () => {
    expect(inKeyArea(put('<div data-region="inspector"><input id="x"></div>'))).toBe(false)
    expect(inKeyArea(put('<div data-region="inspector"><div contenteditable="true"><b id="x"></b></div></div>'))).toBe(false)
    expect(inKeyArea(put('<div data-region="canvas"><div role="menu"><button id="x"></button></div></div>'))).toBe(false)
    expect(inKeyArea(put('<div data-region="inspector"><div role="dialog"><button id="x"></button></div></div>'))).toBe(false)
    expect(inKeyArea(put('<div class="p-popover"><button id="x"></button></div>'))).toBe(false)
    expect(inKeyArea(put('<div data-region="canvas"><div data-region="log"><div id="x" tabindex="0"></div></div></div>'))).toBe(false)
    expect(inKeyArea(put('<div data-region="timeline"><div id="x" tabindex="0"></div></div>'))).toBe(false)
  })
})

it('while a scenario\'s code is open over the graph no key reaches the graph behind it', async () => {
  setActivePinia(createPinia())
  useRun().doc = structuredClone(toy) as unknown as UiRun
  vi.spyOn(api, 'scenarioCode').mockResolvedValue({ files: [{ path: 'nodes/a.py', text: 'x' }], nodes: [] })
  const code = useCode()
  const canvas = useCanvas()
  let keys!: ReturnType<typeof useViewOnlyKeys>
  const showToast = vi.fn()
  const host = { cv: ref(null), at: { kind: 'state', id: 'list' }, busy: false, leftAt: 0, showToast, pending: [] } as unknown as CanvasHost
  mount({ setup: () => ((keys = useViewOnlyKeys(host)), () => null) }, { global: { plugins: [i18n] } })
  canvas.enterState('list')
  await code.open()
  const back = new KeyboardEvent('keydown', { key: 'Backspace', cancelable: true })
  keys.onWinKey(back)
  keys.onWinKey(new KeyboardEvent('keydown', { key: 'Delete', cancelable: true }))
  expect(canvas.level).toEqual({ kind: 'state', id: 'list' })
  expect(showToast).not.toHaveBeenCalled()
  code.close()
  keys.onWinKey(back)
  expect(canvas.level).toEqual({ kind: 'states' })
  vi.restoreAllMocks()
})
