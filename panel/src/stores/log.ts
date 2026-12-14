// The event log: its lines (grown step by step from the run being looked at), the filter, and
// whether the list follows the tail. The timeline reads `match` to dim the steps the filter drops.
import { defineStore } from 'pinia'
import { computed, ref, shallowRef, triggerRef, watch } from 'vue'
import type { UiRun } from '../api/contract'
import { i18n } from '../i18n'
import { isEmpty, matches, parseFilter } from '../domain/logFilter'
import { appendStep, endLine, expectsIn, sectionize, type LogLevel, type LogLine, type Row } from '../domain/logLines'
import { formatDuration } from '../domain/timelineBands'
import { useRun } from './run'

export const LEVELS: readonly LogLevel[] = ['error', 'warn', 'info']

export const useLog = defineStore('log', () => {
  const run = useRun()

  /** folded by default */
  const open = ref(false)
  const text = ref('')
  /** the levels switched off */
  const off = ref<LogLevel[]>([])
  /** the list follows the newest line (false once scrolled up) */
  const stick = ref(true)
  /** lines that arrived while the list was scrolled up */
  const fresh = ref(0)
  /** the line last opened from the list: its step, kind and words */
  const selected = ref<Pick<LogLine, 'i' | 'kind' | 'key'> | null>(null)

  // -- lines: grown as steps arrive, rebuilt when another document is loaded ---------------------
  const body = shallowRef<LogLine[]>([])
  let from: UiRun | null = null
  let done = 0
  function sync(): void {
    const d = run.doc
    const steps = d?.run?.steps ?? []
    if (d !== from || steps.length < done) {
      // another document (a load, a run's status moving): its steps from the start
      from = d
      done = 0
      body.value = []
    }
    if (!d || steps.length === done) return
    const ex = expectsIn(d)
    const out = body.value
    for (let i = done; i < steps.length; i++) appendStep(out, steps[i], i, ex)
    done = steps.length
    triggerRef(body)
  }
  // at once, not before the next render: what reads the lines right after a step sees it
  watch(() => [run.doc, run.steps.length] as const, sync, { immediate: true, flush: 'sync' })

  const end = computed(() => {
    void body.value
    return endLine(run.doc?.run ?? null)
  })
  const lines = computed<LogLine[]>(() => (end.value ? [...body.value, end.value] : body.value.slice()))

  // -- the words of a line, as the row shows them ------------------------------------------------
  const t0 = computed(() => run.doc?.run?.start_ms ?? run.doc?.run?.steps[0]?.t_ms ?? 0)
  const time = (l: LogLine) => formatDuration(l.tMs - t0.value)
  const stepOf = (l: LogLine) => `#${l.seq}`
  function say(l: LogLine): string {
    const t = i18n.global.t
    if (l.kind === 'stop') return t(l.key, { ...l.args, s: t(`log.st.${l.args.s}`) })
    return t(l.key, l.args)
  }
  /** the three columns, as on screen: what the filter reads */
  const cols = (l: LogLine): [string, string, string] => [time(l), stepOf(l), say(l)]

  // -- the filter ----------------------------------------------------------------------------------
  const parsed = computed(() => parseFilter(text.value))
  const active = computed(() => !isEmpty(parsed.value) || off.value.length > 0)
  const visible = computed<(l: LogLine) => boolean>(() => {
    void i18n.global.locale.value // the words, and so the matches, follow the language
    const f = parsed.value
    const hidden = new Set(off.value)
    const words = !isEmpty(f)
    return (l) => !hidden.has(l.level) && (!words || matches(cols(l).join(' '), f))
  })
  const shown = computed(() => (active.value ? lines.value.filter(visible.value) : lines.value))
  const rows = computed<Row[]>(() => sectionize(lines.value, active.value ? visible.value : () => true))

  /** the steps with a matching line (null: no filter) */
  const matchSteps = computed<Set<number> | null>(() => (active.value ? new Set(shown.value.map((l) => l.i)) : null))
  /** for the timeline: which steps the filter keeps (null: no filter) */
  const match = computed<((i: number) => boolean) | null>(() => {
    const s = matchSteps.value
    return s ? (i) => s.has(i) : null
  })

  const count = computed(() => {
    const c = { error: 0, warn: 0, info: 0 }
    for (const l of lines.value) c[l.level]++
    return c
  })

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

  /** F8 / Shift+F8: the next or previous step with a match, counted from the step on screen, wrapping
   * around. Returns the step gone to (null: no match). */
  function jump(dir: 1 | -1): number | null {
    const s = matchSteps.value
    if (!s || !s.size) return null
    const a = [...s].sort((x, y) => x - y)
    const v = run.index
    let to = dir > 0 ? a.find((x) => x > v) : [...a].reverse().find((x) => x < v)
    if (to === undefined) to = dir > 0 ? a[0] : a[a.length - 1]
    run.select(to)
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
    lines,
    rows,
    shown,
    active,
    match,
    matchSteps,
    count,
    time,
    stepOf,
    say,
    cols,
    toggleLevel,
    clearStep,
    clear,
    jump,
    toggle,
  }
})
