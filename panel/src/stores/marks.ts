// Feedback marks: the author points at things on the panel for the agent. The composer's 標記 toggle
// turns marking on (off at first, never remembered), and Alt+click marks once without it; each thing
// picked becomes a numbered mark and a line "@圖片N note" in the composer, the caret right after the
// chip, so the rest of the line - the mark's note - is typed in the prompt itself. A mark keeps where the author was when
// it was made (run, step, level, panes, selection), so goTo can take them back there and open the
// composer beside it. The composer's text is the one source of the notes: a token deleted there
// takes its mark with it, and taking a mark out renumbers the others in both.
import { defineStore } from 'pinia'
import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import { api } from '../api/client'
import { frameThumb, imageThumb, thumbOf } from '../composables/markShot'
import { History } from '../domain/history'
import { addLine, moveToken, noteOf, reconcile, removeToken, setNote as setLineNote, tokenSpans } from '../domain/markText'
import { loadSession } from '../domain/session'
import { domOf, imageOf, pictureRect, rectOf, sameTarget, seenOf, targetKey, type MarkTarget, type Rect } from '../domain/markTarget'
import { t } from '../i18n'
import { useAgent } from './agent'
import { useConnection } from './connection'
import { useToasts } from './toasts'
import { levelKey, useCanvas, type Level } from './canvas'
import { useCode } from './code'
import { useInspector } from './inspector'
import { useLayout } from './layout'
import { useLog } from './log'
import { baseName, codeLines } from '../domain/codeRef'
import { frameRefFor } from '../domain/frameRanges'
import { useRun } from './run'
import { useSelection, type Ref } from './selection'

/** where the author was when a mark was made */
export interface Place {
  run: string | null
  seq: number | null
  level: Level
  inspector: boolean
  log: boolean
  items: Ref[]
  primary: Ref | null
  showStep: boolean
}
export interface Kept {
  n: number
  target: MarkTarget
  place: Place
  /** the mark's own picture, cut when it was marked: its peek, its 預覽 thumbnail, what shows when
   * the thing is gone, and the picture the handoff sends for it */
  thumb: string | null
  /** a mark of an item written again: the scenario and the address it was sent with */
  sent?: { scenario: string | null; address: string | null }
  /** a mark on packages that would not install: what the installer printed then. It goes with the
   * mark: the bar may say something else by the time it is sent, and a mark taken out takes it. */
  install?: string[]
}
export interface Mark extends Kept {
  /** its note: the rest of its line in the composer */
  text: string
}

/** what marks need of the composer (the agent store), typed apart so the two stores do not infer
 * each other */
interface Composer {
  text: string
  open: boolean
  beside: number | null
  caretTo(n: number | null): void
}

/** how long goTo waits for the thing to be drawn (a level change, a pane opening) */
const WAIT_MS = 900

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null
/** a run frame's ref, as the daemon writes it */
const RUN_REF = /^run\/[^\W_][\w.-]*\/[0-9a-f]{16}$/
/** the run frames a mark's target names (its frame, a span's head, …) */
export function frameRefs(x: unknown, out: Set<string> = new Set()): Set<string> {
  if (typeof x === 'string') {
    if (RUN_REF.test(x)) out.add(x)
  } else if (Array.isArray(x)) for (const v of x) frameRefs(v, out)
  else if (isObj(x)) for (const v of Object.values(x)) frameRefs(v, out)
  return out
}
/** marks saved in this tab (a reload): the well formed ones */
function restored(): Kept[] {
  const saved = loadSession('compose', (x): x is { marks: unknown[] } => isObj(x) && Array.isArray(x.marks))
  return (saved?.marks ?? []).filter(
    (m): m is Kept => isObj(m) && typeof m.n === 'number' && isObj(m.target) && typeof m.target.kind === 'string' && isObj(m.place),
  )
}
/** text and marks agreeing: marks without a token go (the rest count down), a token without a mark
 * (or a second of one) is no mark */
function settle(text: string, list: Kept[]): { text: string; kept: Kept[] } {
  const spans = tokenSpans(text)
  const have = new Set(spans.map((x) => x.n))
  const gone = list.filter((m) => !have.has(m.n)).map((m) => m.n)
  const known = new Set(list.map((m) => m.n))
  let out = text
  for (const t of [...spans].reverse()) {
    const first = spans.find((x) => x.n === t.n) === t
    if (!known.has(t.n) || !first) out = `${out.slice(0, t.start)}＠${out.slice(t.start + 1)}`
  }
  if (!gone.length) return { text: out, kept: list }
  const at = (n: number) => n - gone.filter((g) => g < n).length
  out = out.replace(/@(圖片|图片|画像|image)(\d+)(?!\d)/g, (_a, w: string, d: string) => `@${w}${at(Number(d))}`)
  return { text: out, kept: list.filter((m) => !gone.includes(m.n)).map((m) => ({ ...m, n: at(m.n) })) }
}

const frameMs = () => new Promise<void>((r) => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(() => r()) : setTimeout(r, 16)))

/** the part of the panel a badge click opens first */
export type Where = 'run' | 'canvas' | 'timeline' | 'inspector' | 'log'

export const useMarks = defineStore('marks', () => {
  const run = useRun()
  const canvas = useCanvas()
  const sel = useSelection()
  const layout = useLayout()
  const log = useLog()
  const ins = useInspector()

  const picking = ref(false)
  /** Alt is held: things are outlined as the pointer passes (the canvas keeps its own tip away) */
  const alt = ref(false)
  /** the mark whose token the pointer is on in the composer: its thing lights on the page */
  const hovered = ref<number | null>(null)
  const kept = ref<Kept[]>(restored())
  /** a box is being drawn (past the drag threshold): the composer fades out of its way */
  const drawing = ref(false)
  /** the composer's hook: a thing found by goTo (or just marked) that lies under a composer the
   * author placed is brought out beside it - the content moves, the composer stays */
  const revealer = shallowRef<((tg: MarkTarget) => Promise<void>) | null>(null)
  /** the outline to flash once (goTo); `k` tells repeats apart */
  const flash = shallowRef<{ n: number; k: number } | null>(null)
  /** the mark goTo found gone (its thumbnail and 「原本的位置已不在」 show in the composer) */
  const lost = ref<number | null>(null)

  const word = () => t('mk.word')
  // the agent store is read lazily (it reads this one in its own setup), through what marks need of it
  const agent = (): Composer => useAgent()

  // ---- one history for the composer: its words and the marks together ------------------------
  interface Snap {
    text: string
    kept: Kept[]
    caret: number
  }
  const history = new History<Snap>({ text: '', kept: [], caret: 0 })
  /** the text as this store last wrote or saw it: anything else was written from outside */
  let mine = ''
  // the composer's state is read on first use (the agent store, which restores it, is still being
  // set up when this one is)
  let started = false
  function ensure(): void {
    if (started) return
    started = true
    mine = agent().text ?? ''
    history.reset({ text: mine, kept: kept.value, caret: mine.length })
  }
  /** Text and marks change together, as one step of the history (`key` groups a run of one kind). */
  function commit(text: string, next: Kept[], key?: string, caret = text.length): void {
    ensure()
    mine = text
    kept.value = next
    agent().text = text
    history.push({ text, kept: next, caret }, key)
  }
  function restore(sn: Snap): number {
    mine = sn.text
    kept.value = sn.kept
    agent().text = sn.text
    return sn.caret
  }
  /** Ctrl+Z / Ctrl+Y in the composer: the caret to put back, or null when there is nothing */
  function undo(): number | null {
    ensure()
    const sn = history.undo()
    return sn ? restore(sn) : null
  }
  function redo(): number | null {
    ensure()
    const sn = history.redo()
    return sn ? restore(sn) : null
  }
  /** the marks numbered again after some were removed (by their old numbers) */
  const without = (list: Kept[], gone: number[]) =>
    list.filter((m) => !gone.includes(m.n)).map((m) => ({ ...m, n: m.n - gone.filter((g) => g < m.n).length }))

  /** The composer's own edit (its textarea now `next`, the caret at `caret`), made whole for
   * tokens: what text and caret the composer should show. */
  function edit(next: string, caret: number): { text: string; caret: number } {
    const r = reconcile(agent().text ?? '', next, caret)
    const list = r.removed.length ? without(kept.value, r.removed) : kept.value
    if (r.removed.length) fixRefs(r.removed)
    commit(r.text, list, r.removed.length ? undefined : 'type', r.caret)
    return { text: r.text, caret: r.caret }
  }
  /** a chip dragged in the composer: its token goes to `to` */
  function moveTo(n: number, to: number): number {
    const r = moveToken(agent().text ?? '', n, to)
    commit(r.text, kept.value, 'move', r.caret)
    return r.caret
  }
  /** the numbers other state holds (the lost mark, the composer beside one) follow a removal */
  function fixRefs(gone: number[]): void {
    const at = (n: number | null) => (n === null || gone.includes(n) ? null : n - gone.filter((g) => g < n).length)
    lost.value = at(lost.value)
    agent().beside = at(agent().beside)
    hovered.value = null
  }

  const marks = computed<Mark[]>(() => {
    const text = agent().text ?? ''
    return kept.value.map((k) => ({ ...k, text: noteOf(text, k.n) ?? '' }))
  })

  function start(): void {
    picking.value = true
  }
  /** a second press of 標記, Esc, or the composer closing: marking ends; the composer stays as it is */
  function stop(): void {
    picking.value = false
    drawing.value = false
  }

  function placeNow(): Place {
    const s = run.doc?.run ? run.steps[run.index] : undefined
    return {
      run: run.doc?.run?.id ?? null,
      seq: s ? s.seq : null,
      level: canvas.level.kind === 'state' ? { kind: 'state', id: canvas.level.id } : { kind: 'states' },
      inspector: layout.inspectorOpen,
      log: log.open,
      items: [...sel.items],
      primary: sel.primary,
      showStep: sel.showStep,
    }
  }

  /** Mark `target`: a new numbered mark, its line at the end of the composer (opened if it was
   * closed), the caret right after its chip. */
  function pick(target: MarkTarget, at?: Partial<Place>): Mark {
    const m = add(target, (n) => addLine(agent().text ?? '', n, word()), at)
    agent().caretTo(m.n)
    return m
  }
  /** Mark `target` with the composer's whole text written by `make` (given the mark's token, as
   * "@圖片1"): a prefilled message with the chip in its sentence, as the author would have typed it.
   * `at`: where the mark says it was made, over where the panel is now. */
  function pickIn(target: MarkTarget, make: (token: string) => string, at?: Partial<Place>): Mark {
    return add(target, (n) => make(`@${word()}${n}`), at)
  }
  /** Say a line about `target` as the author would type it: its mark (the one the composer already
   * holds, else a new one) and `make(token)` on a line of its own at the end of the words. The
   * composer opens, the caret at the end. `install`: what the mark carries for the agent to read. */
  function say(target: MarkTarget, make: (token: string) => string, at?: Partial<Place>, install?: string[]): Mark {
    const had = find(target)
    const text = agent().text ?? ''
    const next = (tok: string) => (!text ? make(tok) : text.endsWith('\n') ? text + make(tok) : `${text}\n${make(tok)}`)
    let m: Mark
    if (had) {
      commit(next(`@${word()}${had.n}`), install ? kept.value.map((k) => (k.n === had.n ? { ...k, install } : k)) : kept.value)
      agent().open = true
      m = marks.value[had.n - 1]
    } else m = add(target, (n) => next(`@${word()}${n}`), at, install)
    agent().caretTo(null)
    return m
  }
  function add(target: MarkTarget, textFor: (n: number) => string, at: Partial<Place> = {}, install?: string[]): Mark {
    const n = kept.value.length + 1
    const k: Kept = { n, target, place: { ...placeNow(), ...at }, thumb: null, ...(install ? { install } : {}) }
    commit(textFor(n), [...kept.value, k])
    lost.value = null
    agent().open = true
    void revealer.value?.(target)
    void cut(target)
    keep(target)
    return marks.value[n - 1]
  }

  // ---- the frames a draft references stay as long as their run (an ordinary frame would be
  // cleared as the run goes on); what could not be told for a lost connection is told again
  const conn = useConnection()
  const untold = new Set<string>()
  function keep(target: MarkTarget): void {
    const refs = [...frameRefs(target)]
    if (refs.length) tell(refs)
  }
  function tell(refs: string[]): void {
    for (const r of refs) untold.add(r)
    api.keepFrames(refs).then(
      () => refs.forEach((r) => untold.delete(r)),
      () => {}, // offline: told again once the connection is back
    )
  }
  watch(
    () => conn.state,
    (s) => {
      if (s === 'online' && untold.size) tell([...untold])
    },
  )

  // ---- each mark's own picture: the thing alone (a canvas item from the canvas, a frame mark from
  // the frame, a part of the panel by that element), never the whole panel ---------------------
  /** the marks whose picture is being cut (by targetKey): 預覽 shows a spinner for them */
  const cutting = ref<Set<string>>(new Set())
  /** the whole-frame marks (by targetKey) whose frame could not be loaded: it is gone, so they have
   * no picture, and their peek and 預覽 say why */
  const frameGone = ref<Set<string>>(new Set())
  // (a box laid over the thing has nothing drawn in it: its picture is of what it lies on, its
  // parent or the part it names)
  const hostOf = (tg: MarkTarget) => {
    const el = tg.kind === 'dom' || tg.kind === 'around' ? domOf(tg.ref) : null
    const over = el?.getAttribute('data-mark-over')
    return over == null ? el : over ? el!.closest<HTMLElement>(over) : el!.parentElement
  }
  /** Cut `target`'s picture now, if it is on screen, and keep it on its mark. */
  async function cut(target: MarkTarget): Promise<void> {
    const key = targetKey(target)
    if (cutting.value.has(key)) return
    cutting.value = new Set([...cutting.value, key])
    let url: string | null = null
    try {
      // the whole frame: the frame itself, not the part of it on screen. A surface that shows
      // that very frame gives its picture; with none (the viewer is on another frame, or none), the
      // frame is loaded by its ref, as the viewer loads it. Only a frame that is gone has none.
      if (target.kind === 'frame' && target.whole) {
        url = imageThumb(imageOf(target)) ?? (await frameThumb(target.frame))
        const gone = new Set(frameGone.value)
        if (url) gone.delete(key)
        else gone.add(key)
        frameGone.value = gone
      } else url = await thumbOf(pictureRect(target, rectOf(target)), hostOf(target))
    } finally {
      const left = new Set(cutting.value)
      left.delete(key)
      cutting.value = left
    }
    const x = kept.value.find((m) => sameTarget(m.target, target))
    if (x && url) kept.value = kept.value.map((m) => (m === x ? { ...m, thumb: url } : m))
  }
  /** the marks with no picture yet (made off screen, or restored without one): cut now where they
   * are on screen; resolves once each is done */
  async function cutMissing(): Promise<void> {
    await Promise.all(kept.value.filter((m) => !m.thumb).map((m) => cut(m.target)))
  }
  /** what a mark points at, told better (an incident's span once its story comes): the same mark,
   * its number and its note kept; nothing when no mark points at `was` */
  function retarget(was: MarkTarget, now: MarkTarget): void {
    if (kept.value.some((m) => sameTarget(m.target, was))) {
      kept.value = kept.value.map((m) => (sameTarget(m.target, was) ? { ...m, target: now, sent: undefined } : m))
      keep(now)
    }
  }
  /** what the mark on `target` carries for the agent, newer: the same mark, its words as they are */
  function carry(target: MarkTarget, install: string[]): void {
    kept.value = kept.value.map((m) => (sameTarget(m.target, target) ? { ...m, install } : m))
  }
  /** Alt+click: one mark, without entering marking (the page and the composer stay as they are) */
  function markOnce(target: MarkTarget): void {
    const had = find(target)
    if (had) remove(had.n)
    else pick(target)
  }
  const find = (target: MarkTarget) => kept.value.find((m) => sameTarget(m.target, target)) ?? null
  /** the composer already holds a mark of this very thing */
  const holds = (target: MarkTarget) => find(target) !== null
  /** a click while picking: a new mark, or the one already on it taken back */
  function toggle(target: MarkTarget): void {
    const had = find(target)
    if (had) remove(had.n)
    else pick(target)
  }

  /** Take mark n out: its token and note go, the later marks count one down (here and in the text). */
  function remove(n: number): void {
    if (!kept.value.some((m) => m.n === n)) return
    // the mark and its note go together; a line left empty goes too
    const text = removeToken(setLineNote(agent().text ?? '', n, ''), n)
    fixRefs([n])
    commit(text, without(kept.value, [n]))
  }

  /** mark n's note written into its line (as if typed after its chip) */
  function setNote(n: number, note: string): void {
    commit(setLineNote(agent().text ?? '', n, note), kept.value, `note:${n}`)
  }

  /** everything at once (sent); `put` brings a set back (復原) */
  function clear(): Kept[] {
    const was = kept.value
    kept.value = []
    // sent: the history starts again from the empty composer (復原 is the way back, and it
    // withdraws the handoff)
    started = true
    mine = ''
    history.reset({ text: '', kept: [], caret: 0 })
    lost.value = null
    picking.value = false
    drawing.value = false
    return was
  }
  function put(was: Kept[]): void {
    kept.value = was.map((m) => ({ ...m }))
  }
  /** Another run's draft in the composer: its marks, with `text` its words, and the history
   * starts again from it (an undo never reaches into the draft of another run). */
  function swap(text: string, list: Kept[]): void {
    kept.value = list.map((m) => ({ ...m }))
    started = true
    mine = text
    history.reset({ text, kept: kept.value, caret: text.length })
    lost.value = null
    picking.value = false
    drawing.value = false
  }

  // Text written from outside (a send clears it, 復原 or Debug with agent writes it): a mark whose
  // token is gone goes, a token with no mark (or a second one of the same mark) is no mark; it is
  // one step of the history.
  watch(
    () => agent().text ?? '',
    (text, was) => {
      if (!started) {
        started = true
        history.reset({ text: was, kept: kept.value, caret: was.length })
      }
      if (text === mine) return
      const fixed = settle(text, kept.value)
      mine = fixed.text
      kept.value = fixed.kept
      if (fixed.text !== text) agent().text = fixed.text
      history.push({ text: fixed.text, kept: fixed.kept, caret: fixed.text.length })
    },
  )

  /** why mark `m` is not on screen now, in the panel's words; null when nothing stands between */
  function away(m: Kept): string | null {
    return block(m)?.tag ?? null
  }
  /** the whole of why (a badge's tip): which run, step, level, or which pane is closed */
  function awayWhy(m: Kept): string | null {
    return block(m)?.why ?? null
  }
  /** what a badge click opens first for mark `m` (its hover outlines it); null when nothing */
  function whereTo(m: Kept): Where | null {
    return block(m)?.where ?? null
  }
  /** a ref of a thing in the log or the inspector pane (which may be closed) */
  function inPane(ref: string, pane: 'log' | 'inspector'): boolean {
    if (pane === 'log') return ref.startsWith('log:') || ref === 'log-header' || ref === 'region:log'
    return ref === 'region:inspector' || ref === 'inspector-header' || /^(alert|section|kv|row|review-card|review-row):/.test(ref)
  }
  /** something the canvas shows, which the code reader lies over while it is open */
  const onCanvas = (tg: MarkTarget, ref: string) => tg.kind === 'node' || tg.kind === 'area' || tg.kind === 'wire' || /^(breadcrumb|canvas-controls|minimap|review-pill)$/.test(ref)
  /** a whole frame something on screen shows, whatever the step */
  const inSight = (tg: MarkTarget) => tg.kind === 'frame' && !!tg.whole && rectOf(tg) !== null
  /** The step mark `m` is found at: where it was made, or, for a whole frame that step does not show
   * (a picture of the incident report), the frame's own step. */
  function stepOf(m: Kept): number | null {
    const tg = m.target
    const seq = m.place.seq
    if (tg.kind !== 'frame' || !tg.whole || tg.span || tg.step == null || seq === null || seq === tg.step) return seq
    const at = run.steps.findIndex((s) => s.seq === seq)
    if (at < 0 || !run.steps.some((s) => s.seq === tg.step)) return seq
    return frameRefFor(run.steps, run.doc?.run?.frame_ranges ?? [], at) === tg.frame ? seq : tg.step
  }
  /** why mark `m` is not on screen: a short tag for its badge, the whole reason, where a click goes */
  function block(m: Kept): { tag: string; why: string; where: Where } | null {
    const p = m.place
    const tg = m.target
    if (p.run && p.run !== (run.doc?.run?.id ?? null)) return { tag: t('mk.otherRun'), why: t('mk.goneRun', { r: p.run }), where: 'run' }
    const lv = tg.kind === 'node' ? levelKey(p.level) : tg.kind === 'area' || tg.kind === 'wire' ? tg.level : null
    if (lv !== null && lv !== levelKey(canvas.level)) {
      const s = lv.startsWith('state:') ? lv.slice('state:'.length) : null
      return s ? { tag: t('mk.inState', { s }), why: t('mk.goneL2', { s }), where: 'canvas' } : { tag: t('mk.level1'), why: t('mk.goneL1'), where: 'canvas' }
    }
    const ref = tg.kind === 'dom' || tg.kind === 'around' ? tg.ref : ''
    const open = useCode().shown
    // lines of the scenario's own code show while the reader has their file open, in their version
    const lines = codeLines(ref)
    if (lines) {
      if (open?.ref !== lines.ref) return { tag: t('trust.codeClosed'), why: t('trust.goneCode'), where: 'canvas' }
      if (open.file === lines.file) return null
      const tag = t('mk.inState', { s: baseName(lines.file) })
      return { tag, why: tag, where: 'canvas' }
    }
    if (open && onCanvas(tg, ref)) return { tag: t('trust.behind'), why: t('trust.goneBehind'), where: 'canvas' }
    // a rule or a condition row is of the step it was marked at
    const ruled = /^(rule|cond):/.test(ref)
    const stepBound = tg.kind === 'frame' || ref === 'timeline' || ruled
    const s = run.steps[run.index]
    const home = stepOf(m)
    if (stepBound && home !== null && s?.seq !== home && !inSight(tg))
      return { tag: `#${home}`, why: t(tg.kind === 'frame' ? 'mk.goneFrame' : 'mk.goneStep', { n: home }), where: 'timeline' }
    if ((tg.kind === 'frame' || ruled || inPane(ref, 'inspector')) && !layout.inspectorOpen) return { tag: t('mk.viewerClosed'), why: t('mk.goneInsp'), where: 'inspector' }
    if (inPane(ref, 'log') && !log.open) return { tag: t('mk.logClosed'), why: t('mk.goneLog'), where: 'log' }
    return null
  }
  /** a mark made on another step than the one shown (not one of a step's own): that step, else null */
  function otherStep(m: Kept): number | null {
    const tg = m.target
    const ref = tg.kind === 'dom' || tg.kind === 'around' ? tg.ref : ''
    if (tg.kind === 'frame' || tg.kind === 'step' || ref === 'timeline' || /^(rule|cond):/.test(ref)) return null
    const s = run.steps[run.index]
    return m.place.seq !== null && s && s.seq !== m.place.seq ? m.place.seq : null
  }

  async function waitRect(tg: MarkTarget, ms: number): Promise<Rect | null> {
    const until = Date.now() + ms
    for (;;) {
      const r = rectOf(tg)
      if (r || Date.now() >= until) return r
      await frameMs()
    }
  }

  /** a thing goTo could not find: why, in the panel's words (a toast says it) */
  function goneReason(m: Kept): string {
    const why = awayWhy(m)
    if (why) return why
    const tg = m.target
    if (tg.kind === 'node' || tg.kind === 'area' || tg.kind === 'wire') {
      const cv = typeof document === 'undefined' ? null : document.querySelector('[data-region="canvas"]')?.getBoundingClientRect()
      if (cv && (cv.width < 4 || cv.height < 4)) return t('mk.goneCanvas')
      if (tg.kind === 'node') return t('mk.goneNode')
    }
    return t('mk.gone')
  }

  /** Back to where mark n points (a click on its badge, or on its chip in the prompt; marking stays
   * as it was): its run, step, level, panes and selection; the canvas pans to it. The composer opens
   * beside it with the caret at the end of its line; one the author placed stays, and the thing is
   * brought out from under it instead. Its outline flashes once. A thing no longer there: a toast
   * says why; from a chip nothing else moves, from a badge the composer opens beside the badge. */
  async function goTo(n: number, wait = WAIT_MS, fromChip = false): Promise<void> {
    const m = kept.value.find((x) => x.n === n)
    if (!m) return
    const p = m.place
    const tg = m.target
    const id = run.doc?.scenario.id
    if (p.run && id && p.run !== (run.doc?.run?.id ?? null)) {
      try {
        await run.load(id, p.run)
      } catch {
        // the run is no longer kept: the place is gone
      }
      if (p.run !== (run.doc?.run?.id ?? null)) return gone(m, fromChip)
    }
    // a timeline step goes to its own step
    const seq = tg.kind === 'step' ? tg.seq : stepOf(m)
    if (seq !== null && !inSight(tg)) {
      const i = run.steps.findIndex((s) => s.seq === seq)
      if (i < 0) await run.goSeq(seq)
      else if (i !== run.index) run.select(i)
    }
    if (levelKey(p.level) !== levelKey(canvas.level)) canvas.level = p.level.kind === 'state' ? { kind: 'state', id: p.level.id } : { kind: 'states' }
    // the step's own selection change has played before the mark's place is put back
    await nextTick()
    // put now, and again by the canvas once a change of level has played (leaving a level selects
    // the state left)
    if (tg.kind === 'node' && !(tg.ref.kind === 'group' && !tg.ref.state)) {
      sel.set([tg.ref], tg.ref)
      canvas.revealRef(tg.ref)
    } else if (tg.kind === 'node') {
      // a fold group of level 1 is no selection (the inspector has no view of it): what was
      // selected then comes back, and the canvas pans to the group
      sel.set([...p.items], p.primary)
      sel.showStep = p.showStep
      canvas.revealRef(tg.ref, { items: [...p.items], primary: p.primary, showStep: p.showStep })
    } else {
      sel.set([...p.items], p.primary)
      sel.showStep = p.showStep
      canvas.revealRef(null, {
        items: [...p.items],
        primary: p.primary,
        showStep: p.showStep,
        // an area is framed; a wire's point with room round it
        ...(tg.kind === 'area' ? { box: [...tg.box] } : tg.kind === 'wire' ? { box: [tg.at[0] - 40, tg.at[1] - 30, 80, 60] } : {}),
      })
    }
    const ref = tg.kind === 'dom' || tg.kind === 'around' ? tg.ref : ''
    if (tg.kind === 'frame' || /^(rule|cond):/.test(ref) || inPane(ref, 'inspector') || p.inspector) layout.open()
    if (inPane(ref, 'log') || p.log) log.open = true
    const lines = codeLines(ref)
    // (not there any more: the wait below finds nothing, and says so)
    if (lines && block(m)) await useCode().openLines(lines)
    else if (onCanvas(tg, ref)) useCode().close()
    // a rule or condition row: its rule is the one open
    const rule = /^(?:rule|cond):(?:[\w-]+\.)*?([\w-]+)(?:\.conditions\[\d+\])?@\d+$/.exec(ref)
    if (rule) ins.pick = rule[1]
    const r = await waitRect(tg, wait)
    if (!r) return gone(m, fromChip)
    show(tg)
    opened(n, r)
    await revealer.value?.(tg)
    flash.value = { n, k: (flash.value?.k ?? 0) + 1 }
  }
  function gone(m: Kept, fromChip: boolean): void {
    useToasts().show(goneReason(m))
    if (!fromChip) opened(m.n, null)
  }
  /** after goTo, the thing whole in its pane: a frame box zoomed or panned off the viewer fits the
   * viewer again; a part of a pane scrolls into view */
  function show(tg: MarkTarget): void {
    const seen = seenOf(tg)
    if (tg.kind === 'frame') {
      const c = seen?.clip
      const r = seen?.r
      if (c && r && !(r.x >= c.x && r.y >= c.y && r.x + r.width <= c.x + c.width && r.y + r.height <= c.y + c.height)) ins.view = null
      return
    }
    const ref = tg.kind === 'dom' || tg.kind === 'around' ? tg.ref : null
    if (ref) domOf(ref)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }
  /** after goTo: the outline flashes (or, with reduced motion, lights) once; the composer opens
   * beside the mark at its line, or says the place is gone */
  function opened(n: number, r: Rect | null): void {
    lost.value = r ? null : n
    const a = agent()
    a.beside = n
    a.caretTo(n)
    a.open = true
  }

  return {
    picking, alt, drawing, hovered, kept, marks, flash, lost, cutting, frameGone, cutMissing, start, stop, pick, pickIn, say, holds, carry, retarget, markOnce, toggle, remove, setNote, edit, moveTo, undo, redo, clear, put, swap, away, awayWhy, otherStep, whereTo, goTo, goneReason, revealer,
  }
})
export type MarkSet = ReturnType<typeof useMarks>
