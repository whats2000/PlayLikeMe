// The panel was rebuilt (the daemon says `ui_changed`): it reloads, but only when the author is
// idle (no pointer pressed, no text field focused, not marking), saying so while it waits. What
// was on screen comes back after the reload: scenario, run, step, level, selection, the log and
// each level's view. (The composer's draft keeps itself.)
import { defineStore } from 'pinia'
import { i18n } from '../i18n'
import { useCanvas, type Level } from './canvas'
import { useLog } from './log'
import { useMarks } from './marks'
import { useRun } from './run'
import { useSelection } from './selection'
import { useToasts } from './toasts'

export const RESTORE_KEY = 'plm.restore'
const RETRY_MS = 800

interface Saved {
  scenario: string
  run: string
  /** its seq */
  step: number | null
  follow: boolean
  log: boolean
  level: Level
  sel: unknown[]
  views: Record<string, { offset: [number, number]; scale: number }>
}

/** what the last page kept, read once */
let kept: Saved | null | undefined
export function savedView(): Saved | null {
  if (kept === undefined) {
    try {
      const raw = sessionStorage.getItem(RESTORE_KEY)
      kept = raw ? (JSON.parse(raw) as Saved) : null
    } catch {
      kept = null
    }
  }
  return kept
}

let pressed = 0
if (typeof document !== 'undefined') {
  document.addEventListener('pointerdown', () => { pressed++ }, true)
  const up = () => { pressed = 0 }
  document.addEventListener('pointerup', up, true)
  document.addEventListener('pointercancel', up, true)
}
const typing = () => {
  const a = typeof document === 'undefined' ? null : document.activeElement
  return !!a && (a.tagName === 'TEXTAREA' || (a.tagName === 'INPUT' && !['button', 'checkbox', 'radio'].includes((a as HTMLInputElement).type)) || (a as HTMLElement).isContentEditable)
}

export const useReload = defineStore('reload', () => {
  const toasts = useToasts()
  let pending = false
  let told = false

  function busy(): boolean {
    return pressed > 0 || typing() || useMarks().picking
  }
  function save(): void {
    const run = useRun()
    const canvas = useCanvas()
    const d = run.doc
    if (!d) return
    const s: Saved = {
      scenario: d.scenario.id,
      run: run.follow ? 'latest' : (d.run?.id ?? 'latest'),
      step: run.follow ? null : (run.steps[run.index]?.seq ?? null),
      follow: run.follow,
      log: useLog().open,
      level: { ...canvas.level },
      sel: useSelection().items.map((x) => ({ ...x })),
      views: JSON.parse(JSON.stringify(canvas.views)),
    }
    if (!run.follow && d.run) s.run = d.run.id
    try { sessionStorage.setItem(RESTORE_KEY, JSON.stringify(s)) } catch { /* not kept: a plain reload */ }
  }
  function go(): void {
    const t = i18n.global.t
    if (busy()) {
      if (!told) {
        told = true
        toasts.show(t('reload.wait'))
      }
      setTimeout(go, RETRY_MS)
      return
    }
    toasts.show(t('reload.now'))
    save()
    location.reload()
  }
  /** The daemon's `ui_changed`: once, whenever it comes again meanwhile. */
  function uiChanged(): void {
    if (pending) return
    pending = true
    go()
  }
  /** After the reload's first load: the step, the log, the level, the selection and the views. */
  function restore(): void {
    const s = savedView()
    if (!s) return
    try { sessionStorage.removeItem(RESTORE_KEY) } catch { /* nothing to remove */ }
    kept = null
    const run = useRun()
    if (run.doc?.scenario.id !== s.scenario) return
    if (!s.follow && s.step != null) void run.goSeq(s.step)
    useLog().open = s.log
    const canvas = useCanvas()
    Object.assign(canvas.views, s.views)
    if (s.level.kind === 'state') canvas.enterState(s.level.id)
    if (s.sel.length) useSelection().set(s.sel as never)
  }
  return { uiChanged, restore }
})
