// This version only views: keys that would edit (Delete, Ctrl+Z/Y/X/C/V) and Backspace on level 1
// only say so; Backspace on level 2 goes back up. Keys pressed on the canvas while the level
// changes wait for it to end.
import { useI18n } from 'vue-i18n'
import { useCanvas } from '../stores/canvas'
import type { CanvasHost } from './host'

/** Whether litegraph's own key handler may have this key. It does not get the keys this panel
 * answers itself: with something selected litegraph takes Delete and Backspace as "delete the
 * selection" and Ctrl+C as "copy", and stops the key, so Backspace never went back up from
 * level 2 and none of the three said this version only views. */
export function litegraphKey(e: Pick<KeyboardEvent, 'type' | 'key' | 'code' | 'ctrlKey' | 'metaKey'>): boolean {
  if (e.type !== 'keydown') return true
  if (e.key === 'Delete' || e.key === 'Backspace') return false
  return !((e.ctrlKey || e.metaKey) && editLetter(e) === 'c')
}

/** The editing letter (z, y, x, c, v) of a key, by where it sits (its code), so a layout that
 * types another letter there (Cyrillic с on the C key) still means Ctrl+C; null for any other. */
export function editLetter(e: Pick<KeyboardEvent, 'code' | 'key'>): string | null {
  const m = /^Key([ZYXCV])$/.exec(e.code ?? '')
  return m ? m[1].toLowerCase() : null
}

export function useViewOnlyKeys(h: CanvasHost) {
  const { t } = useI18n()
  const store = useCanvas()
  let refusedAt = -1e9

  /** An editing key or item: this version only views. One quiet note, not more than every 1.5 s. */
  function refuse(): void {
    const now = performance.now()
    if (now - refusedAt < 1500) return
    refusedAt = now
    h.showToast(t('menu.editLater'), null)
  }

  /** Keys that would edit (Delete, Ctrl+Z/Y/X/C/V) and Backspace. On level 2 Backspace goes back
   * up; on level 1 it only says this version views (quiet right after coming back up). */
  function onWinKey(e: KeyboardEvent): void {
    const el = e.target as HTMLElement | null
    if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return
    const inCanvas = !!el && el === h.cv.value
    const free = inCanvas || el === document.body || !el
    const ctrl = e.ctrlKey || e.metaKey
    const k = editLetter(e) ?? ''
    if (e.key === 'Backspace') {
      // only from the canvas or the page: not from a menu, the breadcrumb or the inspector
      if (!free) return
      if (store.level.kind === 'state' || h.at.kind === 'state') {
        e.preventDefault()
        store.leave()
      } else {
        e.preventDefault()
        if (performance.now() - h.leftAt > 700 && !h.busy) refuse()
      }
      return
    }
    if (e.key === 'Delete' || (ctrl && !e.altKey && k)) {
      if (!free || (!inCanvas && (k === 'c' || k === 'x') && e.key !== 'Delete')) return
      e.preventDefault()
      e.stopImmediatePropagation()
      refuse()
    }
  }

  /** Keys pressed on the canvas while the level changes wait for it to end. */
  function onKeyCapture(e: KeyboardEvent): void {
    if (!h.busy || e.target !== h.cv.value) return
    const keep = ['.', 'Enter', 'Tab', 'ArrowLeft', 'ArrowRight'].includes(e.key) || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a')
    if (!keep) return
    e.preventDefault()
    e.stopImmediatePropagation()
    const init: KeyboardEventInit = { key: e.key, code: e.code, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey, altKey: e.altKey, bubbles: true, cancelable: true }
    h.pending.push(() => h.cv.value?.dispatchEvent(new KeyboardEvent('keydown', init)))
  }

  return { refuse, onWinKey, onKeyCapture }
}
