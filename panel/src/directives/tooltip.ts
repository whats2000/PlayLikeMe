// The panel's v-tooltip: one tip element for the whole page, the demo's behaviour.
//
//   v-tooltip.bottom="'Close · Esc'"            text; a line's trailing " · <key>" is drawn as a key chip,
//                                                and so is a `key` in backticks anywhere in it
//   v-tooltip.left="{ value: x, showDelay: 300 }" a call site may set its own hover wait
//   v-tooltip="null"                             no tip
//
// A hovered anchor shows its tip after 380 ms (or the call site's wait); a key moving focus onto
// it shows the tip at once. After a click no hover tip shows until the pointer itself moves
// 3 px: the click may move the layout under a still pointer. A press on an anchor that cannot be
// used (inside [aria-disabled="true"]) is the exception: it shows that anchor's tip at once, since
// the tip says why nothing happens, and leaves it showing. Focus leaving hides a tip only when it
// is the tip's own anchor that loses it. The tip goes on the side the
// modifier names (below when none, as in the demo), flips to the other side when it does not fit, and is kept
// inside the window. While it shows, the anchor is described by it (aria-describedby).
// The look and the 120 ms fade are in tip.css.
import { onBeforeUnmount, watch, type Directive, type DirectiveBinding } from 'vue'

/** the wait before a hovered tip shows */
export const TIP_DELAY = 380
/** the gap between an anchor and its tip, and the least distance from the window's edge */
const GAP = 6
const EDGE = 6

const KEYS = /^(Esc|Enter|Backspace|Delete|Tab|Space|Home|End|\.|F\d{1,2}|Alt|(?:Ctrl|Shift|Alt)\+\S+|[←→↑↓])$/
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

/** words as HTML: escaped, each `key` in backticks as a chip (anything else in backticks stays as
 * written). Every key the panel names on screen is drawn this way, in tips and elsewhere. */
export function keyHtml(text: string): string {
  return text
    .split(/`([^`\n]+)`/)
    .map((x, i) => (i % 2 === 0 ? esc(x) : KEYS.test(x) ? `<kbd>${esc(x)}</kbd>` : `\`${esc(x)}\``))
    .join('')
}
/** the same words as plain text, for a label */
export const keyless = (text: string): string => text.replace(/`([^`\n]+)`/g, (m, k: string) => (KEYS.test(k) ? k : m))

/** a tip's text as HTML: as keyHtml, and a key that ends a line ("Close · Esc") is a chip too */
export function tipHtml(text: string): string {
  return text
    .split('\n')
    .map((line) => {
      const i = line.lastIndexOf(' · ')
      const key = i >= 0 ? line.slice(i + 3) : ''
      return i >= 0 && KEYS.test(key) ? `${keyHtml(line.slice(0, i))} <kbd>${esc(key)}</kbd>` : keyHtml(line)
    })
    .join('\n')
}

/** One tip on screen at a time (the demo's one Tip): every tip that shows says so on the document
 * with `tipShown(who)`, and every other tip gives way (`onOtherTip`). The shared tip is 'shared'; a
 * tip a component draws itself (the timeline's) names itself. */
export const TIP_EVENT = 'plm-tip-shown'
export function tipShown(who: string): void {
  document.dispatchEvent(new CustomEvent(TIP_EVENT, { detail: who }))
}
/** `hide` runs whenever a tip other than `who` shows; the answer stops listening */
export function onOtherTip(who: string, hide: () => void): () => void {
  const f = (e: Event) => {
    if ((e as CustomEvent).detail !== who) hide()
  }
  document.addEventListener(TIP_EVENT, f)
  return () => document.removeEventListener(TIP_EVENT, f)
}

/** A component's own tip (`on` says when it shows) joins the one-at-a-time rule: it says when it
 * shows, and `hide` runs when another shows. */
export function useOneTip(who: string, on: () => boolean, hide: () => void): void {
  watch(on, (v) => v && tipShown(who), { flush: 'sync' })
  onBeforeUnmount(onOtherTip(who, hide))
}

export type Side = 'top' | 'bottom' | 'left' | 'right'
type Opts = { value?: string | null; showDelay?: number }
type Val = string | null | undefined | Opts
export interface Spec {
  text: string
  delay: number
  side: Side
}

/** what a binding asks for: its text, its hover wait and its side; null when there is no tip */
export function tipSpec(v: Val, mods: Partial<Record<string, boolean>> = {}): Spec | null {
  const o: Opts = v == null || typeof v === 'string' ? { value: v } : v
  if (o.value == null || o.value === '') return null
  const side: Side = mods.top ? 'top' : mods.left ? 'left' : mods.right ? 'right' : 'bottom'
  return { text: String(o.value), delay: o.showDelay ?? TIP_DELAY, side }
}

interface Box {
  left: number
  top: number
  right: number
  bottom: number
}
/** where a tip of size w x h goes beside the anchor `r` in a window vw x vh: on `side`, or the
    opposite side when it does not fit there, or below/above when neither side fits; then kept
    inside the window */
export function placeTip(r: Box, w: number, h: number, side: Side, vw: number, vh: number): { x: number; y: number; side: Side } {
  const fitsBelow = r.bottom + GAP + h <= vh - EDGE
  const fitsAbove = r.top - GAP - h >= EDGE
  const fitsRight = r.right + GAP + w <= vw - EDGE
  const fitsLeft = r.left - GAP - w >= EDGE
  let s = side
  if (s === 'bottom' && !fitsBelow && fitsAbove) s = 'top'
  else if (s === 'top' && !fitsAbove) s = 'bottom'
  else if (s === 'right' && !fitsRight) s = fitsLeft ? 'left' : fitsBelow || !fitsAbove ? 'bottom' : 'top'
  else if (s === 'left' && !fitsLeft) s = fitsRight ? 'right' : fitsBelow || !fitsAbove ? 'bottom' : 'top'
  const cx = (r.left + r.right) / 2 - w / 2
  const cy = (r.top + r.bottom) / 2 - h / 2
  let x = s === 'right' ? r.right + GAP : s === 'left' ? r.left - GAP - w : cx
  let y = s === 'bottom' ? r.bottom + GAP : s === 'top' ? r.top - GAP - h : cy
  x = Math.max(EDGE, Math.min(vw - w - EDGE, x))
  y = Math.max(EDGE, Math.min(vh - h - EDGE, y))
  return { x, y, side: s }
}

/** where the tip starts its slide: 3 px toward its anchor, so it grows out of it */
const FROM: Record<Side, string> = {
  bottom: 'translateY(-3px)',
  top: 'translateY(3px)',
  right: 'translateX(-3px)',
  left: 'translateX(3px)',
}

// ---------------------------------------------------------------- the one tip on the page

type Anchor = HTMLElement & { _plmTip?: Spec | null }
const ID = 'plm-vtip'
let tipEl: HTMLElement | null = null
let anchor: Anchor | null = null // the anchor whose tip shows
let timer = 0
let clearTimer = 0 // the clean-up after a fade out (see hide)
let shown = '' // the words the tip has
let frame = 0
let over: Anchor | null = null // the anchor under the pointer
let quiet: Anchor | null = null // the anchor just clicked: no tip until the pointer leaves it
let hush: [number, number] | null = null // where the last press was, until the pointer moves 3 px

function el(): HTMLElement {
  if (tipEl?.isConnected) return tipEl
  tipEl = document.createElement('div')
  tipEl.id = ID
  tipEl.className = 'plm-tip plm-vtip'
  tipEl.setAttribute('role', 'tooltip')
  tipEl.hidden = true
  tipEl.addEventListener('transitionend', clearIfHidden)
  document.body.append(tipEl)
  return tipEl
}
function clearIfHidden() {
  clearTimeout(clearTimer)
  if (!tipEl || anchor || tipEl.classList.contains('on')) return
  tipEl.hidden = true
  tipEl.innerHTML = ''
}

const describe = (a: Anchor, on: boolean) => {
  const ids = (a.getAttribute('aria-describedby') ?? '').split(/\s+/).filter((x) => x && x !== ID)
  if (on) ids.push(ID)
  if (ids.length) a.setAttribute('aria-describedby', ids.join(' '))
  else a.removeAttribute('aria-describedby')
}

function show(a: Anchor) {
  clearTimeout(timer)
  const spec = a._plmTip
  if (!spec || !a.isConnected) return hide()
  if (anchor && anchor !== a) describe(anchor, false)
  // an earlier fade's clean-up must not empty this tip
  clearTimeout(clearTimer)
  anchor = a
  describe(a, true)
  const t = el()
  t.classList.remove('on')
  t.hidden = false
  t.removeAttribute('aria-hidden')
  place(t, a, spec)
  tipShown('shared')
  cancelAnimationFrame(frame)
  frame = requestAnimationFrame(() => {
    // the frame before drew it at its start (faded, 3 px toward the anchor); now it moves in
    frame = requestAnimationFrame(() => anchor === a && t.classList.add('on'))
  })
}

/** the words, and where they go beside `a` for their size */
function place(t: HTMLElement, a: Anchor, spec: Spec) {
  shown = spec.text
  t.innerHTML = tipHtml(spec.text)
  t.style.left = '0px'
  t.style.top = '0px'
  const p = placeTip(a.getBoundingClientRect(), t.offsetWidth, t.offsetHeight, spec.side, innerWidth, innerHeight)
  t.style.left = `${p.x}px`
  t.style.top = `${p.y}px`
  t.style.setProperty('--tip-from', FROM[p.side])
}

function hide() {
  clearTimeout(timer)
  clearTimeout(clearTimer)
  cancelAnimationFrame(frame)
  if (anchor) describe(anchor, false)
  anchor = null
  if (!tipEl) return
  const was = tipEl.classList.contains('on')
  tipEl.classList.remove('on')
  // fading out it describes nothing: out of the accessibility tree at once
  tipEl.setAttribute('aria-hidden', 'true')
  // the fade out runs on a transition; with none (not faded in yet, or reduced motion), clear at
  // once; the timer covers a transition that never ends (a tab in the background)
  const ms = parseFloat(getComputedStyle(tipEl).transitionDuration) * 1000
  if (!was || !(ms > 0)) clearIfHidden()
  else clearTimer = window.setTimeout(clearIfHidden, ms + 50)
}

function wait(a: Anchor) {
  clearTimeout(timer)
  const spec = a._plmTip
  if (!spec) return
  timer = window.setTimeout(() => a !== quiet && !hush && over === a && show(a), spec.delay)
}

const anchorOf = (t: EventTarget | null) => ((t as Element | null)?.closest?.('[data-plm-tip]') as Anchor | null) ?? null

let installed = false
function install() {
  if (installed) return
  installed = true
  onOtherTip('shared', () => anchor && hide())
  document.addEventListener('pointerover', (e) => {
    const a = anchorOf(e.target)
    if (a === over) return
    over = a
    if (a === anchor) return
    hide()
    if (a && a !== quiet && !hush) wait(a)
  })
  document.addEventListener('pointerout', (e) => {
    if (e.relatedTarget) return
    over = null // the pointer left the window
    hide()
  })
  document.addEventListener(
    'pointermove',
    (e) => {
      if (quiet && anchorOf(e.target) !== quiet) quiet = null
      if (!hush || Math.hypot(e.clientX - hush[0], e.clientY - hush[1]) < 3) return
      hush = null
      // the pointer moved: the anchor it is on gets its tip as if just entered
      if (over && over !== quiet && over !== anchor) wait(over)
    },
    true,
  )
  document.addEventListener(
    'pointerdown',
    (e) => {
      const a = anchorOf(e.target)
      // a press on something that cannot be used says why, at once, and does not quiet it
      if (a && (e.target as Element).closest?.('[aria-disabled="true"]')) {
        hush = null
        quiet = null
        if (anchor !== a) show(a)
        return
      }
      hide()
      hush = [e.clientX, e.clientY]
      quiet = a
    },
    true,
  )
  document.addEventListener('focusin', (e) => {
    const a = anchorOf(e.target)
    if (a && (e.target as Element).matches(':focus-visible')) show(a)
    else if (anchor && anchor !== a) hide()
  })
  // only the tip's own anchor losing focus hides it: a press elsewhere moves focus too
  document.addEventListener('focusout', (e) => anchor && anchorOf(e.target) === anchor && hide())
  // Esc hides the tip first, before anything that handles Esc can stop it; it is not consumed,
  // so it goes on to do what it does (close a popover, the inspector, ...)
  window.addEventListener('keydown', (e) => e.key === 'Escape' && anchor && hide(), true)
  // what holds the anchor scrolled it away from under its tip; a list elsewhere that scrolls (the
  // inspector does so by itself at a step) leaves the tip alone
  document.addEventListener('scroll', (e) => anchor && (e.target as Node).contains(anchor) && hide(), true)
  window.addEventListener('blur', () => anchor && hide())
  window.addEventListener('resize', () => anchor && hide())
}

function bind(a: Anchor, b: DirectiveBinding<Val>) {
  const spec = tipSpec(b.value, b.modifiers)
  a._plmTip = spec
  if (spec) a.setAttribute('data-plm-tip', '')
  else a.removeAttribute('data-plm-tip')
  if (anchor !== a) return
  // the tip showing changed: new words, placed again for their size; or gone
  if (!spec) hide()
  else if (tipEl && spec.text !== shown) place(tipEl, a, spec)
}

function unbind(a: Anchor) {
  if (anchor === a) hide()
  if (over === a) {
    over = null
    clearTimeout(timer)
  }
  if (quiet === a) quiet = null
  a._plmTip = null
  a.removeAttribute('data-plm-tip')
}

export const vTooltip: Directive<HTMLElement, Val> = {
  mounted(a, b) {
    install()
    bind(a, b)
  },
  updated(a, b) {
    bind(a, b)
  },
  beforeUnmount(a) {
    unbind(a)
  },
}
