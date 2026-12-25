// Starting a run: the three modes, the tab picked last time and what the panel remembers about the
// run it started. Observe and safe are remembered for next time; live never is.
import type { RunMode, Target } from '../api/contract'
import * as prefs from './prefs'

export const MODES: readonly RunMode[] = ['observe', 'safe', 'live']
export const isMode = (x: unknown): x is RunMode => typeof x === 'string' && (MODES as readonly string[]).includes(x)
export type Remembered = Exclude<RunMode, 'live'>
export const isRemembered = (x: unknown): x is Remembered => x === 'observe' || x === 'safe'

/** The neighbouring segment toward `dir`; the ends stop, so nothing ever wraps onto live. */
export function stepMode(from: RunMode, dir: 1 | -1): RunMode {
  const i = MODES.indexOf(from) + dir
  return MODES[Math.min(MODES.length - 1, Math.max(0, i))]
}

/** The port a field holds, or null: a whole number from 1024 to 65535 (spaces around it allowed). */
export function parsePort(text: string): number | null {
  const s = text.trim()
  if (!/^[0-9]+$/.test(s)) return null
  const n = Number(s)
  return n >= 1024 && n <= 65535 ? n : null
}

/** A tab's host for the list; a URL with none (about:blank) shows as it is. */
export function hostOf(url: string): string {
  try {
    return new URL(url).host || url
  } catch {
    return url
  }
}

/** A tab that shows no page yet: Chrome's own blank and new-tab pages. */
export function isBlankUrl(url: string): boolean {
  return url === '' || url === 'about:blank' || url.startsWith('chrome://newtab') || url.startsWith('chrome-search://')
}

/** The page a field holds, or null: an http(s) address; one typed without a scheme gets https. */
export function parsePage(text: string): string | null {
  const s = text.trim()
  const whole = /^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`
  if (/\s/.test(whole)) return null
  try {
    const u = new URL(whole)
    return (u.protocol === 'http:' || u.protocol === 'https:') && u.hostname ? whole : null
  } catch {
    return null
  }
}

/** larger than any screen: a typo, not a window (the daemon's own limit) */
const MAX_PAGE_PX = 16384
/** The window size a field holds, or null: two whole numbers with ×, x, *, a comma or a space between. */
export function parseWindow(text: string): [number, number] | null {
  const m = /^([0-9]+)(?:\s*[×x*,]\s*|\s+)([0-9]+)$/i.exec(text.trim())
  if (!m) return null
  const size: [number, number] = [Number(m[1]), Number(m[2])]
  return size.every((n) => n >= 1 && n <= MAX_PAGE_PX) ? size : null
}
export const windowLabel = (w: readonly [number, number]): string => `${w[0]} × ${w[1]}`

export interface LastTarget {
  id: string
  url: string
}
export const isLastTarget = (x: unknown): x is LastTarget =>
  !!x && typeof x === 'object' && typeof (x as LastTarget).id === 'string' && typeof (x as LastTarget).url === 'string'

/** The tab to preselect: the one used last (by id, else on the same host), else the first. */
export function preselect(tabs: readonly Target[], last: LastTarget | null): string | null {
  if (!tabs.length) return null
  if (last) {
    const same = tabs.find((t) => t.id === last.id) ?? tabs.find((t) => hostOf(t.url) === hostOf(last.url))
    if (same) return same.id
  }
  return tabs[0].id
}

/** "#0012": a run is named by what follows its scenario's id in its own. */
export function runLabel(scenario: string, run: string): string {
  return '#' + (run.startsWith(`${scenario}-`) ? run.slice(scenario.length + 1) : run)
}

/** What the panel knows of the run it started: the log's first line names its tab and version. */
export interface Launch {
  run: string
  mode: RunMode
  tab: string
  v: number | null
  /** drafts waiting when it started: the run does not use them */
  drafts?: number
}
const LAUNCH = 'runStart.launch'
const isLaunch = (x: unknown): x is Launch => {
  const l = x as Launch
  return !!x && typeof x === 'object' && typeof l.run === 'string' && isMode(l.mode) && typeof l.tab === 'string' &&
    (l.v === null || typeof l.v === 'number') && (l.drafts === undefined || typeof l.drafts === 'number')
}
export const saveLaunch = (l: Launch): void => prefs.save(LAUNCH, l)
/** The record for `run`, or null (another run's, or unreadable). */
export function loadLaunch(run: string): Launch | null {
  const l = prefs.load<Launch | null>(LAUNCH, null, isLaunch)
  return l && l.run === run ? l : null
}
