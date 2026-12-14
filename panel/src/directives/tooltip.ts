// The panel's v-tooltip: PrimeVue's directive with the panel's defaults. A trailing " · <key>"
// is drawn as a key chip, the text is escaped here (so PrimeVue may set it as HTML), and a hover
// waits 380 ms before the tip shows unless the call site says otherwise. The look is in tip.css.
import Tooltip from 'primevue/tooltip'
import type { Directive, DirectiveBinding } from 'vue'

/** the wait before a hovered tip shows */
export const TIP_DELAY = 380

const KEYS = /^(Esc|Enter|Backspace|Delete|Tab|Space|Home|End|\.|F\d{1,2}|(?:Ctrl|Shift|Alt)\+\S+|[←→↑↓])$/
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

/** the tip's text as HTML: escaped, with a trailing key ("Close · Esc") as a chip */
export function tipHtml(text: string): string {
  const i = text.lastIndexOf(' · ')
  const key = i >= 0 ? text.slice(i + 3) : ''
  if (i >= 0 && KEYS.test(key)) return `${esc(text.slice(0, i))} <kbd>${esc(key)}</kbd>`
  return esc(text)
}

type Opts = { value?: string | null; escape?: boolean; showDelay?: number; [k: string]: unknown }
type Val = string | null | undefined | Opts

/** the binding value PrimeVue gets: HTML we escaped ourselves, and the default delay */
export function tipValue(v: Val): Opts | null | undefined {
  if (v == null) return v
  const o: Opts = typeof v === 'string' ? { value: v } : { ...v }
  if (o.value == null || o.escape === false) return { showDelay: TIP_DELAY, ...o }
  return { showDelay: TIP_DELAY, ...o, value: tipHtml(String(o.value)), escape: false }
}

type Hook = (el: HTMLElement, b: DirectiveBinding, ...rest: unknown[]) => void
const base = Tooltip as unknown as Record<string, Hook | undefined>
const wrap = (b: DirectiveBinding<Val>): DirectiveBinding => ({ ...b, value: tipValue(b.value), oldValue: tipValue(b.oldValue) })
const hook = (name: string): Hook => (el, b, ...rest) => base[name]?.call(base, el, wrap(b as DirectiveBinding<Val>), ...rest)

// --- keyboard focus and clicks, as in the demo -------------------------------------------------
// PrimeVue shows a tip on hover only (or on focus only, with `.focus`). The panel's tips also show
// at once when a key moves focus onto their anchor, and after any click no hover tip shows until
// the pointer itself moves: the click may move the layout under a still pointer.

type Tipped = HTMLElement & { $_ptooltipShowDelay?: number; $_plmTip?: { on: (e: Event) => void; off: () => void } }

/** where the last press was, while the pointer has not moved 3 px from it */
let hush: [number, number] | null = null
/** the anchor whose hover was held back meanwhile: it gets its tip once the pointer moves */
let held: Tipped | null = null
let installed = false
function install() {
  if (installed || typeof document === 'undefined') return
  installed = true
  document.addEventListener('pointerdown', (e) => (hush = [e.clientX, e.clientY]), true)
  document.addEventListener(
    'pointermove',
    (e) => {
      if (!hush || Math.hypot(e.clientX - hush[0], e.clientY - hush[1]) < 3) return
      hush = null
      const a = held
      held = null
      if (a?.isConnected && a.matches(':hover')) a.dispatchEvent(new MouseEvent('mouseenter'))
    },
    true,
  )
  watchRemovals()
}

/** PrimeVue's own handlers, driven as if the pointer came and went */
const enter = (el: Tipped, delay: number) => {
  const d = el.$_ptooltipShowDelay
  el.$_ptooltipShowDelay = delay
  el.dispatchEvent(new MouseEvent('mouseenter'))
  el.$_ptooltipShowDelay = d
}
const leave = (el: Tipped) => el.dispatchEvent(new MouseEvent('mouseleave'))

function listen(el: Tipped) {
  install()
  // registered before PrimeVue's own mouseenter, so a hushed hover never reaches it
  const on = (e: Event) => {
    if (!e.isTrusted || !hush) return
    e.stopImmediatePropagation()
    held = el
  }
  const out = () => {
    if (held === el) held = null
  }
  const focus = (e: Event) => (e.target as Element).matches?.(':focus-visible') && enter(el, 0)
  const blur = () => leave(el)
  el.addEventListener('mouseenter', on)
  el.addEventListener('mouseleave', out)
  el.addEventListener('focusin', focus)
  el.addEventListener('focusout', blur)
  el.$_plmTip = {
    on,
    off: () => {
      el.removeEventListener('mouseenter', on)
      el.removeEventListener('mouseleave', out)
      el.removeEventListener('focusin', focus)
      el.removeEventListener('focusout', blur)
    },
  }
}

// --- the fade out ------------------------------------------------------------------------------
// PrimeVue takes its tip out of the page at once. A copy of it stays for the 120 ms fade (tip.css,
// .plm-tip-out), then goes; the copy has no id or role, so it is neither found nor announced.
let observer: MutationObserver | null = null
function watchRemovals() {
  if (observer || typeof MutationObserver === 'undefined') return
  observer = new MutationObserver((list) => {
    for (const m of list)
      for (const n of m.removedNodes) {
        if (!(n instanceof HTMLElement) || !n.classList.contains('p-tooltip') || n.classList.contains('plm-tip-out')) continue
        const ghost = n.cloneNode(true) as HTMLElement
        ghost.removeAttribute('id')
        ghost.removeAttribute('role')
        ghost.setAttribute('aria-hidden', 'true')
        ghost.classList.add('plm-tip-out')
        document.body.append(ghost)
        const text = ghost.querySelector('.p-tooltip-text')
        const ms = text ? parseFloat(getComputedStyle(text).animationDuration) * 1000 : 0
        if (!text || !(ms > 0)) ghost.remove()
        else {
          text.addEventListener('animationend', () => ghost.remove(), { once: true })
          setTimeout(() => ghost.remove(), ms + 100)
        }
      }
  })
  observer.observe(document.body, { childList: true })
}

export const vTooltip: Directive<HTMLElement, Val> = {
  ...(Tooltip as object),
  created: (el, b, ...rest) => {
    listen(el)
    hook('created')(el, b as DirectiveBinding, ...rest)
  },
  beforeMount: hook('beforeMount'),
  mounted: hook('mounted'),
  beforeUpdate: hook('beforeUpdate'),
  updated: hook('updated'),
  beforeUnmount: hook('beforeUnmount'),
  unmounted: (el, b, ...rest) => {
    ;(el as Tipped).$_plmTip?.off()
    hook('unmounted')(el, b as DirectiveBinding, ...rest)
  },
} as Directive<HTMLElement, Val>
