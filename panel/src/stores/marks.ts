// Feedback marks: the author points at things on the panel for the agent. 📍 in the composer, or
// Alt+click, starts picking; each thing picked becomes a numbered mark and a line "@圖片N note" in
// the composer, whose rest of the line is the mark's note. A mark keeps where the author was when
// it was made (run, step, level, panes, selection), so goTo can take them back there and open the
// composer beside it. The composer's text is the one source of the notes: a token deleted there
// takes its mark with it, and taking a mark out renumbers the others in both.
import { defineStore } from 'pinia'
import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import { thumbOf } from '../composables/markShot'
import { register } from '../domain/escStack'
import { addLine, noteOf, removeToken, setNote as setLineNote, tokensIn } from '../domain/markText'
import { rectOf, sameTarget, type MarkTarget, type Rect } from '../domain/markTarget'
import { t } from '../i18n'
import { useAgent } from './agent'
import { levelKey, useCanvas, type Level } from './canvas'
import { useLayout } from './layout'
import { useLog } from './log'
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
interface Kept {
  n: number
  target: MarkTarget
  place: Place
  /** a small picture of the thing when it was marked (shown when it is gone) */
  thumb: string | null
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
  caretTo(n: number): void
}

/** how long goTo waits for the thing to be drawn (a level change, a pane opening) */
const WAIT_MS = 900

const frameMs = () => new Promise<void>((r) => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(() => r()) : setTimeout(r, 16)))

export const useMarks = defineStore('marks', () => {
  const run = useRun()
  const canvas = useCanvas()
  const sel = useSelection()
  const layout = useLayout()
  const log = useLog()

  const picking = ref(false)
  const kept = ref<Kept[]>([])
  /** the mark whose note box is open beside it (picking), or null */
  const editing = ref<number | null>(null)
  /** the outline to flash once (goTo); `k` tells repeats apart */
  const flash = shallowRef<{ n: number; k: number } | null>(null)
  /** the mark goTo found gone (its thumbnail and 「原本的位置已不在」 show in the composer) */
  const lost = ref<number | null>(null)

  const word = () => t('mk.word')
  // the agent store is read lazily (it reads this one in its own setup), through what marks need of it
  const agent = (): Composer => useAgent()

  const marks = computed<Mark[]>(() => {
    const text = agent().text ?? ''
    return kept.value.map((k) => ({ ...k, text: noteOf(text, k.n) ?? '' }))
  })

  function start(): void {
    picking.value = true
  }
  /** 完成 / Esc: picking ends and the composer grows back with the new lines */
  function stop(): void {
    if (!picking.value) return
    picking.value = false
    editing.value = null
    agent().open = true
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

  /** Mark `target`: a new numbered mark, its line at the end of the composer, its note box open. */
  function pick(target: MarkTarget): Mark {
    const n = kept.value.length + 1
    const k: Kept = { n, target, place: placeNow(), thumb: null }
    kept.value = [...kept.value, k]
    const a = agent()
    a.text = addLine(a.text, n, word())
    editing.value = n
    lost.value = null
    void thumbOf(rectOf(target)).then((url) => {
      const x = kept.value.find((m) => m === k || sameTarget(m.target, target))
      if (x && url) kept.value = kept.value.map((m) => (m === x ? { ...m, thumb: url } : m))
    })
    return marks.value[n - 1]
  }
  const find = (target: MarkTarget) => kept.value.find((m) => sameTarget(m.target, target)) ?? null
  /** a click while picking: a new mark, or the one already on it taken back */
  function toggle(target: MarkTarget): void {
    const had = find(target)
    if (had) remove(had.n)
    else pick(target)
  }

  /** Take mark n out: its token and note go, the later marks count one down (here and in the text). */
  function remove(n: number): void {
    if (!kept.value.some((m) => m.n === n)) return
    kept.value = kept.value.filter((m) => m.n !== n).map((m) => (m.n > n ? { ...m, n: m.n - 1 } : m))
    const a = agent()
    // the mark and its note go together; a line left empty goes too
    a.text = removeToken(setLineNote(a.text, n, ''), n)
    if (editing.value === n) editing.value = null
    else if (editing.value !== null && editing.value > n) editing.value--
    if (lost.value === n) lost.value = null
    if (a.beside === n) a.beside = null
    else if (a.beside !== null && a.beside > n) a.beside--
  }

  function setNote(n: number, note: string): void {
    const a = agent()
    a.text = setLineNote(a.text, n, note)
  }

  /** everything at once (sent); `put` brings a set back (復原) */
  function clear(): Kept[] {
    const was = kept.value
    kept.value = []
    editing.value = null
    lost.value = null
    picking.value = false
    return was
  }
  function put(was: Kept[]): void {
    kept.value = was.map((m) => ({ ...m }))
  }

  // a token deleted from the composer takes its mark with it (the highest first: no renumbering
  // of one removal disturbs the next)
  watch(
    () => agent().text ?? '',
    (text) => {
      const have = tokensIn(text)
      const gone = kept.value.filter((m) => !have.has(m.n)).map((m) => m.n).sort((a, b) => b - a)
      for (const n of gone) remove(n)
    },
  )

  /** why mark `m` is not on screen now, in the panel's words; null when nothing stands between */
  function away(m: Kept): string | null {
    const p = m.place
    const tg = m.target
    if (p.run && p.run !== (run.doc?.run?.id ?? null)) return t('mk.otherRun')
    if (tg.kind === 'node' && levelKey(p.level) !== levelKey(canvas.level))
      return p.level.kind === 'state' ? t('mk.inState', { s: p.level.id }) : t('mk.level1')
    const stepBound = tg.kind === 'frame' || (tg.kind === 'dom' && tg.ref === 'timeline')
    const s = run.steps[run.index]
    if (stepBound && p.seq !== null && s?.seq !== p.seq) return `#${p.seq}`
    if (tg.kind === 'frame' && !layout.inspectorOpen) return t('mk.viewerClosed')
    if (tg.kind === 'dom' && tg.ref.startsWith('log:') && !log.open) return t('mk.logClosed')
    return null
  }

  async function waitRect(tg: MarkTarget, ms: number): Promise<Rect | null> {
    const until = Date.now() + ms
    for (;;) {
      const r = rectOf(tg)
      if (r || Date.now() >= until) return r
      await frameMs()
    }
  }

  /** Back to where mark n points: its run, step, level, panes and selection; the canvas pans to it.
   * Its outline flashes once, and the composer opens beside it with the caret at the end of its
   * line. A thing no longer there is said so (lost), with its thumbnail. */
  async function goTo(n: number, wait = WAIT_MS): Promise<void> {
    const m = kept.value.find((x) => x.n === n)
    if (!m) return
    // a badge clicked while picking ends picking first
    picking.value = false
    editing.value = null
    const p = m.place
    const tg = m.target
    const id = run.doc?.scenario.id
    if (p.run && id && p.run !== (run.doc?.run?.id ?? null)) await run.load(id, p.run)
    if (p.seq !== null) {
      const i = run.steps.findIndex((s) => s.seq === p.seq)
      if (i >= 0 && i !== run.index) run.select(i)
    }
    if (levelKey(p.level) !== levelKey(canvas.level)) canvas.level = p.level.kind === 'state' ? { kind: 'state', id: p.level.id } : { kind: 'states' }
    // the step's own selection change has played before the mark's place is put back
    await nextTick()
    if (tg.kind === 'node') {
      sel.set([tg.ref], tg.ref)
      canvas.revealRef(tg.ref)
    } else if (p.items.length) {
      sel.set([...p.items], p.primary)
      sel.showStep = p.showStep
    }
    if (tg.kind === 'frame' || p.inspector) layout.open()
    if ((tg.kind === 'dom' && tg.ref.startsWith('log:')) || p.log) log.open = true
    const r = await waitRect(tg, wait)
    // the outline flashes (or, with reduced motion, lights) once
    flash.value = { n, k: (flash.value?.k ?? 0) + 1 }
    lost.value = r ? null : n
    const a = agent()
    a.beside = n
    a.caretTo(n)
    a.open = true
  }

  // Esc while picking ends it (the first layer)
  register('marking', () => picking.value, stop)

  return { picking, marks, editing, flash, lost, start, stop, pick, toggle, remove, setNote, clear, put, away, goTo }
})
export type MarkSet = ReturnType<typeof useMarks>
