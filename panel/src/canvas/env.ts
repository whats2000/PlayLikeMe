// What node drawing reads from the page: the palette (from the CSS tokens), the zoom, the
// frame images and the UI words. The canvas host fills it; tests use the defaults.
import { frameUrl } from '../api/client'

export interface Palette {
  bg: string
  dot: string
  node: string
  text: string
  sub: string
  faint: string
  border: string
  link: string
  ok: string
  bad: string
  sel: string
  /** what asks for care (the trust bar, the code of a scenario not trusted yet) */
  warn: string
  past: string
  ph: string
  group: string
  chip: string
  /** a level-2 slot's colour by what flows through it (the demo's typed connections) */
  types: Record<SlotType, string>
  dark: boolean
}

export type SlotType = 'state' | 'image' | 'result' | 'bool' | 'act'

const LIGHT: Palette = {
  bg: '#fafafb', dot: '#d4d4da', node: '#ffffff', text: '#1f2328', sub: '#656d76', faint: '#a3a3aa',
  border: '#d0d7de', link: '#a6a6b0', ok: '#1a7f37', bad: '#cf222e', sel: '#0969da', warn: '#9a6700', past: '#3f6fb5',
  ph: '#efeff2', group: '#66728a', chip: '#f0f0f3', dark: false,
  types: { state: '#a6a6b0', image: '#5b8bd0', result: '#c08a3a', bool: '#3a9a6a', act: '#8a5ab0' },
}
const DARK: Palette = {
  bg: '#16181d', dot: '#30363d', node: '#22262c', text: '#e6edf3', sub: '#8b949e', faint: '#6e7681',
  border: '#30363d', link: '#7b7b85', ok: '#3fb950', bad: '#ff7b72', sel: '#58a6ff', warn: '#d29922', past: '#7aa6e6',
  ph: '#2a2f36', group: '#8b95ad', chip: '#2d333b', dark: true,
  types: { state: '#7b7b85', image: '#6a9bd8', result: '#c49a5a', bool: '#5ab88a', act: '#b07ad0' },
}

/** Read the palette from the CSS tokens of the page (light or dark). */
export function readPalette(): Palette {
  if (typeof document === 'undefined') return LIGHT
  const dark = document.documentElement.classList.contains('dark')
  const base = dark ? DARK : LIGHT
  const css = getComputedStyle(document.documentElement)
  const v = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback
  return {
    ...base,
    text: v('--fg', base.text),
    sub: v('--muted', base.sub),
    border: v('--border', base.border),
    ok: v('--ok', base.ok),
    bad: v('--danger', base.bad),
    sel: v('--accent', base.sel),
    warn: v('--warn', base.warn),
    past: v('--past', base.past),
    ph: v('--track', base.ph),
  }
}

/** A state's title colour: its timeline hue, tinted for the theme. */
export const stateColor = (hue: number, dark: boolean) => (dark ? `hsl(${hue} 24% 28%)` : `hsl(${hue} 45% 88%)`)

type Words = (key: string, args?: Record<string, unknown>) => string

export const env = {
  pal: LIGHT,
  scale: 1,
  /** how much titles and their bars are grown (the view's titleScale, see setTitleK) */
  k: 1,
  /** whether titles say what runs the scenario's own code (null: no), and that it waits to be trusted */
  code: null as null | 'own' | 'waits',
  t: ((key: string) => key) as Words,
  /** a loaded frame image, or null while it loads or when it failed */
  img: (_ref: string): HTMLImageElement | null => null,
  /** a frame that could not be loaded (gone, or the daemon refused it) */
  failed: (_ref: string): boolean => false,
  /** the daemon is reachable: what is still loading says … online, offline (離線中) when it is not */
  online: (): boolean => true,
}

/** Longest side asked of the daemon: a node is at most ~500 css px wide at the top zoom, and
 *  re-encoding full frames for every node is the daemon's heaviest work. */
export const THUMB_MAX = 640

/** A frame that fails (the file briefly missing, the daemon busy) or never answers is asked for
 * again this long after each try, under a fresh address so a cached failure cannot answer; only after
 * the last is it given up on (the demo's IMG_WAIT and its 15 s stall guard). */
export const IMG_WAIT = [1000, 3000, 8000, 20000]
const IMG_STALL = 15000

/** How many images are kept beside those being drawn: each takes over a megabyte, and the browser's
 * own cache has one let go at once. */
export const IMG_KEPT = 40
const IMG_TRIM = 1000
/** Frame images, loaded once (retried while they fail); `onLoad` redraws the canvas, `onDead` hears of one given up on. */
export function imageCache(onLoad: () => void, onDead: () => void = onLoad) {
  type Entry = { el: HTMLImageElement; used: number; ok: boolean; bad: boolean; n: number; wait?: ReturnType<typeof setTimeout>; stall?: ReturnType<typeof setTimeout> }
  const cache = new Map<string, Entry>()
  let trimming: ReturnType<typeof setTimeout> | undefined
  /** The least recently drawn go first: a run of days shows thousands of frames. One drawn since the
   * newest was asked for is on screen, however many there are. */
  function trim(since: number): void {
    trimming = undefined
    for (const [ref, e] of cache) {
      if (cache.size <= IMG_KEPT || e.used >= since) return
      clearTimeout(e.wait)
      clearTimeout(e.stall)
      e.el.onload = e.el.onerror = null
      e.el.removeAttribute('src')
      cache.delete(ref)
    }
  }
  function get(ref: string) {
    let e = cache.get(ref)
    if (e) {
      e.used = Date.now()
      cache.delete(ref)
      cache.set(ref, e)
    } else if (cache.size >= IMG_KEPT) {
      const since = Date.now() - 100 // (the rest of this draw)
      trimming ??= setTimeout(() => trim(since), IMG_TRIM)
    }
    if (!e) {
      const el = new Image()
      el.decoding = 'async'
      const entry: Entry = { el, used: Date.now(), ok: false, bad: false, n: 0 }
      const url = frameUrl(ref, THUMB_MAX)
      const retry = () => {
        clearTimeout(entry.wait)
        clearTimeout(entry.stall)
        if (entry.ok) return
        if (entry.n >= IMG_WAIT.length) {
          entry.bad = true
          onDead()
          return
        }
        entry.wait = setTimeout(() => {
          entry.n++
          el.src = `${url}${url.includes('?') ? '&' : '?'}_r=${entry.n}`
          entry.stall = setTimeout(retry, IMG_STALL)
        }, IMG_WAIT[entry.n])
      }
      el.onload = () => {
        clearTimeout(entry.wait)
        clearTimeout(entry.stall)
        entry.ok = true
        entry.bad = false
        onLoad()
      }
      el.onerror = () => retry()
      el.src = url
      entry.stall = setTimeout(() => {
        if (!entry.ok) retry()
      }, IMG_STALL)
      cache.set(ref, (e = entry))
    }
    return e
  }
  return {
    img: (ref: string) => {
      const e = get(ref)
      return e.ok ? e.el : null
    },
    failed: (ref: string) => get(ref).bad,
  }
}
