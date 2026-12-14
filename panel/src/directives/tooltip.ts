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

export const vTooltip: Directive<HTMLElement, Val> = {
  ...(Tooltip as object),
  created: hook('created'),
  beforeMount: hook('beforeMount'),
  mounted: hook('mounted'),
  beforeUpdate: hook('beforeUpdate'),
  updated: hook('updated'),
  beforeUnmount: hook('beforeUnmount'),
  unmounted: hook('unmounted'),
} as Directive<HTMLElement, Val>
