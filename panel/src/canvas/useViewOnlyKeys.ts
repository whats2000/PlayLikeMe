// This version only views: keys that would edit (Delete, Ctrl+Z/Y/X/C/V) and Backspace on level 1
// only say so; Backspace on level 2 goes back up, and Enter enters the one selected state, from the
// canvas, the inspector or the page alike (not from a field, a menu, a dialog or a button that
// takes Enter itself). Keys pressed on the canvas while the level changes wait for it to end.
import { useI18n } from 'vue-i18n'
import { takenHere } from '../domain/takenHere'
import { useCanvas } from '../stores/canvas'
import { useCode } from '../stores/code'
import { useReview } from '../stores/review'
import { useSelection } from '../stores/selection'
import type { CanvasHost } from './host'

const FIELD = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]'
/** a menu, a dialog or a popover keeps its keys to itself */
const FLOATING = '[role="menu"], [role="menubar"], [role="dialog"], [role="alertdialog"], [role="listbox"], .p-popover, .p-menu'
/** what takes Enter itself (the frame viewer, a plain tab stop with no Enter of its own, is not one) */
const TAKES_ENTER = 'button, a[href], summary, [role="button"], [role="menuitem"], [role="option"], [role="treeitem"], [role="tab"], [role="switch"], [role="checkbox"], [role="radio"], [role="slider"], [role="separator"], canvas'

/** Whether the panel's own keys (Enter into a state, Backspace up a level) answer for the focus
 * on `el`: on the page itself, or anywhere in the canvas area or the inspector, except in a field,
 * a menu, a dialog or a popover, and not in the event log. A click on the inspector's body leaves
 * the focus on the page or on a tab stop in it, and these keys must go on working there. */
export function inKeyArea(el: Element | null): boolean {
  if (!el || el === document.body || el === document.documentElement) return true
  if (el.closest(FIELD) || el.closest(FLOATING) || el.closest('[data-region="log"]')) return false
  return !!el.closest('[data-region="canvas"], [data-region="inspector"]')
}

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
  const sel = useSelection()
  const review = useReview()
  const code = useCode()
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
    // the graph is behind the scenario's code: a key goes through that to nothing
    if (code.shown) return
    const el = e.target as HTMLElement | null
    if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return
    const inCanvas = !!el && el === h.cv.value
    const free = inCanvas || el === document.body || !el
    // Backspace also from the inspector (a click there leaves the focus on its frame or a rule's row),
    // but not from a button of the canvas area: the breadcrumb's ☰ is a menu's own
    const inArea = free || (!!el?.closest('[data-region="inspector"]') && inKeyArea(el))
    const ctrl = e.ctrlKey || e.metaKey
    const k = editLetter(e) ?? ''
    if (e.key === 'Backspace') {
      // from the canvas, the page or the inspector: not from a field, a menu, a dialog or the canvas area's buttons
      if (!inArea) return
      if (store.level.kind === 'state' || h.at.kind === 'state') {
        e.preventDefault()
        store.leave()
      } else if (free) {
        e.preventDefault()
        if (performance.now() - h.leftAt > 700 && !h.busy) refuse()
      }
      return
    }
    if (e.key === 'Enter' && !ctrl && !e.altKey && !e.shiftKey) return enterSelected(e, el)
    if (e.key === 'Delete' || (ctrl && !e.altKey && k)) {
      if (!free || (!inCanvas && (k === 'c' || k === 'x') && e.key !== 'Delete')) return
      e.preventDefault()
      e.stopImmediatePropagation()
      refuse()
    }
  }

  /** Enter off the canvas (the canvas answers its own): the one selected state is entered, as the
   * header's 進入 does; with several selected it says to pick one. Not while a draft is reviewed. */
  function enterSelected(e: KeyboardEvent, el: HTMLElement | null): void {
    if (takenHere(e) || e.repeat || el === h.cv.value || !inKeyArea(el) || el?.closest(TAKES_ENTER)) return
    if (review.active || h.busy || store.level.kind !== 'states' || h.at.kind !== 'states') return
    const items = sel.items
    if (items.length > 1 && items.every((x) => x.kind === 'state')) {
      e.preventDefault()
      h.showToast(t('canvas.enterOne'), null)
    } else if (items.length === 1 && sel.primary?.kind === 'state') {
      e.preventDefault()
      store.enterState(sel.primary.id)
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
