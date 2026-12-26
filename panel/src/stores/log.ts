// The event log: its lines (grown step by step from the run being looked at), the filter, and
// whether the list follows the tail. The rows, counts and matches live in a `LogIndex` that grows
// with each step; `rev` moves whenever it changed. The timeline reads `match` to dim the steps the
// filter drops.
import { defineStore } from 'pinia'
import { computed, ref, shallowRef, triggerRef, watch } from 'vue'
import type { UiRun, UiRunInfo, UiStep } from '../api/contract'
import { i18n } from '../i18n'
import { LogIndex } from '../domain/logIndex'
import { parseFilter } from '../domain/logFilter'
import { appendStep, endLine, expectsIn, startLine, type LogLevel, type LogLine, type Row } from '../domain/logLines'
import { loadLaunch } from '../domain/runStart'
import * as prefs from '../domain/prefs'
import { clock, dayName } from '../domain/clock'
import { formatDuration } from '../domain/timelineBands'
import { useCanvas } from './canvas'
import { useConnection } from './connection'
import { useRun } from './run'

export const LEVELS: readonly LogLevel[] = ['error', 'warn', 'info']

const NONE: readonly UiStep[] = []

/** `localStorage plm.logFilter`: the words and the levels switched off */
const KEY = 'logFilter'
interface Kept {
  text: string
  off: LogLevel[]
}
const isKept = (x: unknown): x is Kept => {
  const o = x as Kept
  return (
    !!o &&
    typeof o === 'object' &&
    typeof o.text === 'string' &&
    Array.isArray(o.off) &&
    o.off.every((l) => (LEVELS as readonly unknown[]).includes(l))
  )
}

export const useLog = defineStore('log', () => {
  const run = useRun()
  const conn = useConnection()
  const kept = prefs.load<Kept>(KEY, { text: '', off: [] }, isKept)

  /** folded by default */
  const open = ref(false)
  const text = ref(kept.text)
  /** the levels switched off */
  const off = ref<LogLevel[]>([...new Set(kept.off)])
  /** the list follows the newest line (false once scrolled up) */
  const stick = ref(true)
  /** lines that arrived while the list was scrolled up */
  const fresh = ref(0)
  /** the line last opened from the list */
  const selected = shallowRef<LogLine | null>(null)

  watch([text, off], () => prefs.save(KEY, { text: text.value, off: off.value }), { deep: true, flush: 'sync' })

  // -- the words of a line ---------------------------------------------------------------------
  function say(l: LogLine): string {
    const t = i18n.global.t
    if (l.kind === 'stop') return t(l.key, { ...l.args, s: t(`log.st.${l.args.s}`), r: l.args.w ? t(String(l.args.w)) : (l.args.r ?? '') })
    if (l.kind === 'start') return t(l.key, { ...l.args, m: t(`start.modes.${l.args.m}`) }) + (l.args.dr ? t('log.startDrafts') : '')
    if (l.kind === 'wait' && 'e' in l.args) return t(l.key, { ...l.args, e: formatDuration(Number(l.args.e)), l: formatDuration(Number(l.args.l)) })
    return t(l.key, l.args)
  }
  const time = (l: LogLine) => [dayName(l.at), clock(l.at)].filter(Boolean).join(' ')
  const stepOf = (l: LogLine) => `#${l.seq}`

  const index = new LogIndex((l) => [time(l), stepOf(l), say(l)])
  /** moves whenever the index changed */
  const rev = shallowRef(0)
  /** the index's own arrays, not copies: they grow in place, and each change triggers them */
  const lines = shallowRef<LogLine[]>(index.lines)
  const rows = shallowRef<Row[]>(index.rows)
  const bump = () => {
    rev.value++
    lines.value = index.lines
    rows.value = index.rows
    triggerRef(lines)
    triggerRef(rows)
  }
  /** moves when what the filter keeps may change without a new step (a new filter, words) */
  const filterRev = ref(0)

  // -- lines: grown as steps arrive; another run starts afresh -----------------------------------
  /** the steps' lines (the run's end is not one): `appendStep` keeps its place in the run with them */
  let body: LogLine[] = []
  let from: { run: string; steps: number; lastSeq: number; end: LogLine | null; odd: readonly UiStep[] } | null = null
  /** The lines of steps outside the stretch held. Each is read by itself, under the state it was
   * in. Their places are before 0 and past the stretch's end (`goLine` goes to them by step). */
  function oddLines(steps: readonly UiStep[], at: number): LogLine[] {
    return steps.flatMap((s, k) => {
      const out: LogLine[] = []
      appendStep(out, s, at + k)
      return out
    })
  }
  /** the stretch held begins where the run does */
  const atStart = (r: UiRunInfo) => (r.stretch.from ?? 0) <= (r.wall_start ?? 0)
  function sync(): void {
    const d: UiRun | null = run.doc
    const r = d?.run ?? null
    const steps = r?.steps ?? []
    const odd = searching.value ? run.odd : NONE
    // the run's end is not the end of an older stretch
    const end = run.back ? null : endLine(r)
    // the same run, its earlier steps unchanged, its end (if any) still last: grow it
    const same =
      !!from &&
      !!r &&
      r.id === from.run &&
      from.odd === odd &&
      steps.length >= from.steps &&
      (from.steps === 0 || steps[from.steps - 1]?.seq === from.lastSeq) &&
      (!from.end || (steps.length === from.steps && sameEnd(from.end, end)))
    if (!same) {
      const otherRun = !from || !r || r.id !== from.run
      index.clear()
      body = []
      if (otherRun) {
        stick.value = true
        fresh.value = 0
        selected.value = null
      }
      from = r ? { run: r.id, steps: 0, lastSeq: -1, end: null, odd } : null
      const tab = conn.status.find((e) => e.run === r?.id)?.title ?? null
      const start = d && r && atStart(r) ? startLine(d, loadLaunch(r.id), tab) : null
      if (start) index.push([start])
      const before = steps.length ? odd.filter((s) => s.seq < steps[0].seq) : []
      index.push(oddLines(before, -before.length))
    }
    if (!d || !r || !from) return bump()
    if (steps.length > from.steps) {
      const before = body.length
      const ex = expectsIn(d)
      for (let i = from.steps; i < steps.length; i++) appendStep(body, steps[i], i, ex)
      // a stretch may begin in the middle of an unknown screen: its first step is then not where
      // that began, which is what the warning is about (the run keeps that step's frame, too)
      if (before === 0 && body[0]?.i === 0 && body[0].kind === 'unknown' && !atStart(r)) body[0].level = 'info'
      index.push(body.slice(before))
      from.steps = steps.length
      from.lastSeq = steps[steps.length - 1].seq
      if (!same && run.back) index.push(oddLines(odd.filter((s) => s.seq > from!.lastSeq), steps.length))
    }
    if (end && !from.end) {
      index.push([end])
      from.end = end
    }
    bump()
  }
  /** to a line's step, also one outside the stretch held */
  function goLine(l: LogLine): void {
    if (l.i >= 0 && l.i < run.steps.length) run.select(l.i)
    else void run.goSeq(l.seq, l.at)
  }
  /** something is searched for: the warnings and errors of the whole run are wanted too */
  const searching = computed(() => !!text.value.trim() || off.value.length > 0)
  watch(searching, (on) => run.seekOdd(on), { immediate: true, flush: 'sync' })
  watch(() => [run.doc, run.steps.length, run.odd, run.back, searching.value] as const, sync, { immediate: true, flush: 'sync' })

  watch(
    () => i18n.global.locale.value,
    () => {
      index.reword()
      filterRev.value++
      bump()
    },
  )

  // -- the filter ----------------------------------------------------------------------------------
  const parsed = computed(() => parseFilter(text.value))
  watch(
    [parsed, off],
    () => {
      index.filter(parsed.value, off.value)
      filterRev.value++
      bump()
    },
    { immediate: true, flush: 'sync', deep: true },
  )


  const active = computed(() => {
    void rev.value
    return index.active
  })
  /** how many lines the list shows: all, or the matching ones while filtering */
  const shownCount = computed(() => {
    void rev.value
    return index.active ? index.matched : index.lines.length
  })
  const count = computed(() => {
    void rev.value
    return { ...index.count }
  })
  const widths = computed(() => {
    void rev.value
    return { ...index.widths }
  })
  /** for the timeline: which steps the filter keeps (null: no filter). Its identity changes only
   * with the filter, so the timeline's bands do not redraw for every step. */
  const match = computed<((i: number) => boolean) | null>(() => {
    void filterRev.value
    return index.active ? (i) => index.has(i) : null
  })

  function cols(l: LogLine): [string, string, string] {
    return index.cols(l)
  }
  /** row `p` in the tree (see `LogIndex.place`) */
  const place = (p: number) => index.place(p)
  /** the row showing step `v` (-1: none) */
  const rowOf = (v: number) => index.rowOf(v)
  /** the row a line is shown in */
  const rowOfLine = (l: LogLine) => index.rowOfLine(l)

  function toggleLevel(l: LogLevel): void {
    off.value = off.value.includes(l) ? off.value.filter((x) => x !== l) : [...off.value, l]
  }
  /** Esc's order: the words first, then the levels. False when there was nothing to clear. */
  function clearStep(): boolean {
    if (text.value) text.value = ''
    else if (off.value.length) off.value = []
    else return false
    return true
  }
  function clear(): void {
    text.value = ''
    off.value = []
  }

  /** F8 / Shift+F8: the step with a match after (or before) the step on screen; past the last (or
   * first) it goes round to the other end and says so. Returns the step gone to, null when none. */
  function jump(dir: 1 | -1): number | null {
    const s = index.steps
    if (!index.active || !s.length) return null
    const v = run.index
    // the first matching step after v, by halving
    let lo = 0
    let hi = s.length
    while (lo < hi) {
      const m = (lo + hi) >>> 1
      if (s[m] <= v) lo = m + 1
      else hi = m
    }
    const atV = lo > 0 && s[lo - 1] === v
    const canvas = useCanvas()
    const t = i18n.global.t
    if (s.length === 1 && atV) {
      canvas.notify(t('log.onlyOne'))
      return v
    }
    let k = dir > 0 ? lo : atV ? lo - 2 : lo - 1
    const wrapped = k < 0 || k >= s.length
    if (wrapped) k = dir > 0 ? 0 : s.length - 1
    // following the live run, coming round to the first match forward is no news
    const say = wrapped && !(run.follow && dir > 0)
    const to = s[k]
    const line = index.rows[index.rowOf(to)]?.line
    const seq = line?.seq ?? run.steps[to]?.seq ?? to
    if (line && line.i === to) goLine(line)
    else run.select(to)
    if (say) canvas.notify(t(dir > 0 ? 'log.wrapNext' : 'log.wrapPrev', { n: seq }))
    return to
  }

  function toggle(): void {
    open.value = !open.value
    if (open.value) {
      stick.value = true
      fresh.value = 0
    }
  }

  return {
    open,
    text,
    off,
    stick,
    fresh,
    selected,
    rev,
    lines,
    rows,
    active,
    shownCount,
    match,
    count,
    widths,
    time,
    stepOf,
    say,
    cols,
    place,
    rowOf,
    rowOfLine,
    toggleLevel,
    clearStep,
    clear,
    jump,
    goLine,
    toggle,
  }
})

const sameEnd = (a: LogLine, b: LogLine | null) => !!b && a.key === b.key && a.args.s === b.args.s && a.args.r === b.args.r && a.i === b.i
