// The event log kept up to date as lines arrive: rows, counts, gutter widths and the steps the
// filter keeps all grow with each new line, and nothing written before is looked at again. Each
// line's words are formatted once and kept; a new filter re-reads those, a new language
// formats them again.
import { isEmpty, matches, type LogFilter } from './logFilter'
import { opensSection, type LogLevel, type LogLine, type Row } from './logLines'

/** the three columns of a line as the row shows them: time, step, words */
export type Columns = (l: LogLine) => [string, string, string]

type Head = Extract<Row, { type: 'head' }>
type Line = Extract<Row, { type: 'line' }>

interface Words {
  cols: [string, string, string]
  /** the columns joined, lower case: what the filter reads */
  low: string
}

interface Section {
  head: Head
  /** the head row's position in `rows`; -1 while none of its lines is visible */
  at: number
}

const sameText = (a: LogLine, b: LogLine) => {
  if (a.level !== b.level || a.key !== b.key) return false
  const ka = Object.keys(a.args)
  return ka.length === Object.keys(b.args).length && ka.every((k) => a.args[k] === b.args[k])
}

export class LogIndex {
  readonly lines: LogLine[] = []
  rows: Row[] = []
  readonly count: Record<LogLevel, number> = { error: 0, warn: 0, info: 0 }
  /** the longest time and step texts, in characters */
  readonly widths = { time: 0, step: 0 }
  /** while filtering: the steps with a visible line, ascending */
  steps: number[] = []
  /** while filtering: how many lines are visible */
  matched = 0

  private words = new WeakMap<LogLine, Words>()
  private words0: Columns
  private terms: LogFilter | null = null
  private hidden = new Set<LogLevel>()
  private sections: Section[] = []
  /** per row: the position of its section's head row */
  private headAt: number[] = []
  /** per head row: its ordinal among the head rows; per line row: its ordinal in its section */
  private nth: number[] = []
  /** per head row: how many line rows it has */
  private under = new Map<number, number>()
  /** the row each visible line is shown in */
  private rowOfL = new WeakMap<LogLine, number>()
  /** the last visible line became (or merged into) the last row: the next equal one merges */
  private open = false

  constructor(columns: Columns) {
    this.words0 = columns
  }

  get active(): boolean {
    return this.terms !== null || this.hidden.size > 0
  }

  /** the line's columns, formatted the first time they are asked for */
  cols(l: LogLine): [string, string, string] {
    return this.wordsOf(l).cols
  }

  private wordsOf(l: LogLine): Words {
    let w = this.words.get(l)
    if (!w) {
      const cols = this.words0(l)
      w = { cols, low: cols.join(' ').toLowerCase() }
      this.words.set(l, w)
    }
    return w
  }

  private shows(l: LogLine): boolean {
    if (this.hidden.has(l.level)) return false
    if (!this.terms) return true
    const w = this.wordsOf(l)
    return matches(w.low, this.terms)
  }

  /** Add lines at the end. */
  push(add: readonly LogLine[]): void {
    for (const l of add) this.take(l)
  }

  private take(l: LogLine): void {
    this.lines.push(l)
    this.count[l.level]++
    const [time, step] = this.wordsOf(l).cols
    if (time.length > this.widths.time) this.widths.time = time.length
    if (step.length > this.widths.step) this.widths.step = step.length

    const opens = opensSection(l) || !this.sections.length
    if (opens) {
      const prev = this.sections[this.sections.length - 1]
      if (prev) prev.head.dwellMs = l.tMs - prev.head.line.tMs
      this.sections.push({
        head: { type: 'head', section: this.sections.length, line: l, count: 0, matched: 0, dwellMs: 0, warns: 0, errors: 0 },
        at: -1,
      })
      this.open = false
    }
    const sec = this.sections[this.sections.length - 1]
    const h = sec.head
    h.count++
    h.dwellMs = l.tMs - h.line.tMs
    if (l.level === 'warn') h.warns++
    else if (l.level === 'error') h.errors++

    if (!this.shows(l)) {
      this.open = false
      return
    }
    h.matched++
    if (this.active) {
      this.matched++
      if (this.steps[this.steps.length - 1] !== l.i) this.steps.push(l.i)
    }
    if (sec.at < 0) {
      sec.at = this.rows.length
      this.rows.push(h)
      this.headAt.push(sec.at)
      this.nth.push(this.under.size + 1)
      this.under.set(sec.at, 0)
      this.rowOfL.set(h.line, sec.at)
    }
    // the entry line is its section's header, not a row of its own
    if (opens && opensSection(l)) return
    const last = this.rows[this.rows.length - 1]
    if (this.open && last.type === 'line' && sameText(last.line, l)) {
      last.times++
      last.last = l
      this.rowOfL.set(l, this.rows.length - 1)
    } else {
      this.rowOfL.set(l, this.rows.length)
      const n = (this.under.get(sec.at) ?? 0) + 1
      this.under.set(sec.at, n)
      this.rows.push({ type: 'line', line: l, times: 1, last: l } satisfies Line)
      this.headAt.push(sec.at)
      this.nth.push(n)
    }
    this.open = true
  }

  /** A new filter (null words and no levels: none). Re-reads the kept words; formats nothing. */
  filter(f: LogFilter | null, off: readonly LogLevel[]): void {
    this.terms = f && !isEmpty(f) ? f : null
    this.hidden = new Set(off)
    this.regrow()
  }

  /** The words changed (another language): format every line again. */
  reword(columns: Columns = this.words0): void {
    this.words0 = columns
    this.words = new WeakMap()
    this.widths.time = 0
    this.widths.step = 0
    this.regrow()
  }

  /** Forget every line. */
  clear(): void {
    this.lines.length = 0
    this.widths.time = 0
    this.widths.step = 0
    this.regrow()
  }

  private regrow(): void {
    const all = this.lines.splice(0)
    this.rows = []
    this.steps = []
    this.matched = 0
    this.sections = []
    this.headAt = []
    this.nth = []
    this.under = new Map()
    this.rowOfL = new WeakMap()
    this.open = false
    this.count.error = this.count.warn = this.count.info = 0
    for (const l of all) this.take(l)
  }

  /** Does step `i` have a visible line (while filtering)? */
  has(i: number): boolean {
    const s = this.steps
    let lo = 0
    let hi = s.length
    while (lo < hi) {
      const m = (lo + hi) >>> 1
      if (s[m] < i) lo = m + 1
      else hi = m
    }
    return s[lo] === i
  }

  /** The row showing step `v`: one of its own, else the last row before it (-1: none). */
  rowOf(v: number): number {
    const r = this.rows
    let lo = 0
    let hi = r.length
    while (lo < hi) {
      const m = (lo + hi) >>> 1
      if (r[m].line.i < v) lo = m + 1
      else hi = m
    }
    return lo < r.length && r[lo].line.i === v ? lo : lo - 1
  }

  /** The row a line is shown in; a hidden line, its step's row. */
  rowOfLine(l: LogLine): number {
    return this.rowOfL.get(l) ?? this.rowOf(l.i)
  }

  /** Row `p` in the tree: its level, position and set size, and how many header rows there are up
   * to and including it. */
  place(p: number): { level: 1 | 2; pos: number; size: number; heads: number } {
    const h = this.headAt[p]
    const heads = this.nth[h]
    if (h === p) return { level: 1, pos: heads, size: this.under.size, heads }
    return { level: 2, pos: this.nth[p], size: this.under.get(h) ?? 0, heads }
  }
}
