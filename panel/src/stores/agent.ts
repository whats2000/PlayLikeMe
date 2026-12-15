// The agent composer: what the author is writing, the judgements ("step #N is really …") that go
// with it, and where they are, gathered live from the panel's stores. 預覽 is exactly what is sent.
// A handoff is only recorded by the panel's own daemon (POST /api/handoffs), never sent anywhere
// else; its toast's 復原 takes it back (withdraw) and puts the words and judgements back in the
// composer. Nothing is sent offline, and nothing is sent twice.
import { defineStore } from 'pinia'
import { computed, ref, shallowRef, watch } from 'vue'
import { api } from '../api/client'
import { PIC_MAX, pngOf } from '../composables/markShot'
import type { DraftChange, UiRule } from '../api/contract'
import { frameRefFor, frameStateAt } from '../domain/frameRanges'
import { buildHandoff, markAddress, type Decision, type HandoffContext, type Judgement } from '../domain/handoff'
import type { MarkTarget } from '../domain/markTarget'
import { runLabel } from '../domain/runStart'
import type { Status } from '../domain/status'
import { statusWords } from '../domain/statusWords'
import { loadSession, saveSession } from '../domain/session'
import { formatDuration } from '../domain/timelineBands'
import { t } from '../i18n'
import { useCanvas } from './canvas'
import { useConnection } from './connection'
import { useMarks } from './marks'
import { useReview } from './review'
import { useRun } from './run'
import { refKey, useSelection, type Ref } from './selection'
import { useToasts } from './toasts'
import { useVersions } from './versions'

/** a mark's target as plain data (a dragged box's DOMRect is not) */
function plain(tg: MarkTarget): MarkTarget {
  return tg.kind === 'box' ? { kind: 'box', rect: { x: tg.rect.x, y: tg.rect.y, width: tg.rect.width, height: tg.rect.height } } : tg
}

/** what a tab keeps of the composer across a reload */
interface Saved {
  text: string
  kept?: Record<string, Kept>
  incident?: string | null
  marks?: unknown[]
}

/** a judgement as kept: the run it is about, so another run's step is never mistaken for it */
interface Kept {
  run: string
  seq: number
  as: string
}
const keyOf = (run: string, seq: number) => `${run}#${seq}`
const tr = t as unknown as (k: string, a?: Record<string, unknown>) => string

function nameOf(r: Ref): string {
  switch (r.kind) {
    case 'state':
      return r.id
    case 'event':
      return r.id
    case 'node':
      return `${r.event} · ${r.list} ${r.index + 1}`
    case 'incident':
      return r.id
    case 'change':
      return `#${r.n}`
    case 'group':
      return tr(r.id === '@perceive' ? 'canvas.perceive' : r.id === '@maybe' ? 'canvas.groupMaybe' : 'canvas.groupAny')
  }
}
/** the selection in words for the agent: its kind, then its name */
function namedOf(r: Ref): string {
  const kind = r.kind === 'event' && !r.state ? 'anyEvent' : r.kind
  return t(`ho.kind.${kind}`, { x: nameOf(r) })
}

/** what decided a step: the rule that fired, by its tightest condition against the bar; with none,
 * the candidate that scored highest */
export function decisionOf(rules: readonly UiRule[] | null, next: (event: string) => string | null): Decision | null {
  if (!rules) return null
  const scored = (r: UiRule) => r.conditions.filter((c) => c.score !== null)
  const fired = rules.find((r) => r.outcome === 'fired')
  if (fired) {
    const cs = scored(fired)
    const c = cs.reduce<(typeof cs)[number] | null>((m, x) => (!m || (x.score! - (x.bar ?? 0)) < (m.score! - (m.bar ?? 0)) ? x : m), null)
    return { kind: 'fired', event: fired.event_id, score: c?.score ?? null, bar: c?.bar ?? null, to: next(fired.event_id) }
  }
  let best: Decision | null = null
  for (const r of rules)
    for (const c of scored(r)) if (!best || c.score! > (best.score ?? -Infinity)) best = { kind: 'best', event: r.event_id, score: c.score, bar: c.bar, to: null }
  return best
}

const shown = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v))
/** a draft's change in one line: where · what · before → after */
function changeLine(c: DraftChange): string {
  const what = c.fields.length ? c.fields.map((f) => `${f.label} ${shown(f.before)} → ${shown(f.after)}`).join('; ') : c.summary.text
  return [c.place, what].filter(Boolean).join(' · ')
}

export const useAgent = defineStore('agent', () => {
  const run = useRun()
  const sel = useSelection()
  const canvas = useCanvas()
  const review = useReview()
  const versions = useVersions()
  const conn = useConnection()
  const toasts = useToasts()
  const marks = useMarks()

  // what this tab had not sent yet comes back after a reload: words, judgements, incident, marks
  const saved = loadSession('compose', (x): x is Saved => typeof x === 'object' && x !== null && typeof (x as Saved).text === 'string')
  const open = ref(false)
  const text = ref(saved?.text ?? '')
  /** the incident a Debug with agent attached; null for a free message */
  const incident = ref<string | null>(typeof saved?.incident === 'string' ? saved.incident : null)
  const kept = ref<Record<string, Kept>>(saved?.kept && typeof saved.kept === 'object' ? saved.kept : {})
  const sending = ref(false)
  /** the mark the composer is open beside (a badge's goTo), null in its usual place */
  const beside = ref<number | null>(null)
  /** where the caret goes next: the end of mark n's line; `k` tells repeats apart */
  const caret = shallowRef<{ n: number; k: number } | null>(null)
  function caretTo(n: number): void {
    caret.value = { n, k: (caret.value?.k ?? 0) + 1 }
  }
  /** the title bar's status (its composable runs where a component can host its clock) */
  const runStatus = shallowRef<Status | null>(null)

  const runId = computed(() => run.doc?.run?.id ?? null)
  const step = computed(() => (run.doc?.run ? (run.steps[run.index] ?? null) : null))

  // the shown step's decision record: in the document, else fetched once by the run store
  const rules = shallowRef<UiRule[] | null>(null)
  let ask = 0
  watch(
    [() => run.index, () => run.doc],
    () => {
      const n = ++ask
      const s = step.value
      rules.value = s?.rules ?? null
      if (s && !s.rules) void run.rulesAt(run.index).then((r) => n === ask && (rules.value = r))
    },
    { immediate: true },
  )

  const nextOf = (event: string): string | null => {
    const sc = run.doc?.scenario
    if (!sc) return null
    for (const e of [...sc.global_events, ...sc.on_unknown, ...sc.states.flatMap((x) => x.events)]) if (e.id === event) return e.expect?.state ?? null
    return null
  }

  /** the viewed run's judgements, in step order, each with what the panel recognised and its frame */
  const judgements = computed<Judgement[]>(() => {
    const id = runId.value
    if (!id) return []
    const steps = run.steps
    const ranges = run.doc?.run?.frame_ranges ?? []
    return Object.values(kept.value)
      .filter((k) => k.run === id)
      .sort((a, b) => a.seq - b.seq)
      .map((k) => {
        const i = steps.findIndex((s) => s.seq === k.seq)
        return {
          seq: k.seq,
          as: k.as,
          was: i >= 0 ? steps[i].state : null,
          frameRef: i >= 0 ? frameRefFor(steps, ranges, i) : null,
          frameState: i >= 0 ? frameStateAt(ranges, i) : 'none',
        }
      })
  })
  /** the judgement on the step shown, if any: the inspector's line shows only on its own step */
  const here = computed(() => {
    const s = step.value
    return s ? (judgements.value.find((j) => j.seq === s.seq) ?? null) : null
  })

  /** Judge the step shown: it is really state `as` (or TRANSITION); null takes it back. */
  function judge(as: string | null): void {
    const id = runId.value
    const s = step.value
    if (!id || !s) return
    if (as === null) drop(s.seq)
    else kept.value = { ...kept.value, [keyOf(id, s.seq)]: { run: id, seq: s.seq, as } }
  }
  function drop(seq: number): void {
    const id = runId.value
    if (!id) return
    const { [keyOf(id, seq)]: _gone, ...rest } = kept.value
    void _gone
    kept.value = rest
  }

  const context = computed<HandoffContext>(() => {
    const d = run.doc
    const r = d?.run ?? null
    const s = step.value
    const ranges = r?.frame_ranges ?? []
    const st = runStatus.value
    const words = st ? statusWords(st, tr) : null
    const entry = d ? conn.status.find((e) => e.id === d.scenario.id) : undefined
    const ctx: HandoffContext = {
      said: text.value,
      scenario: { id: d?.scenario.id ?? '', version: versions.live, drafts: versions.pending },
      run: r
        ? {
            id: r.id,
            mode: r.mode,
            status: r.status,
            reason: words ? words.raw || words.why : r.reason,
            ...(words ? { statusText: words.tx } : {}),
            label: runLabel(d!.scenario.id, r.id),
            ...(r.mode ? { modeText: t(`start.modes.${r.mode}`) } : {}),
            target: entry?.run === r.id ? entry.title : null,
            past: run.past,
          }
        : null,
      place: {
        level: canvas.level.kind === 'state' ? canvas.level.id : null,
        selection: sel.items.map(refKey),
        named: sel.items.map(namedOf),
      },
      step: s
        ? {
            seq: s.seq,
            state: s.state,
            fired: s.fired,
            frameRef: frameRefFor(run.steps, ranges, run.index),
            frameState: frameStateAt(ranges, run.index),
            at: formatDuration(s.t_ms - (run.steps[0]?.t_ms ?? s.t_ms)),
            decision: decisionOf(rules.value, nextOf),
          }
        : null,
      judgements: judgements.value,
      // each mark with where the agent's tools find it (the run it was made on, for a step)
      marks: marks.marks.map((m) => ({
        n: m.n,
        target: plain(m.target),
        text: m.text,
        address: markAddress(m.target, d?.scenario, m.place.run ?? r?.id, {
          seq: m.place.seq,
          inspected: m.place.primary,
          level: m.place.level.kind === 'state' ? m.place.level.id : null,
          scenario: d ? { id: d.scenario.id, live: versions.live, drafts: versions.pending } : undefined,
          stop: r?.status === 'stopped' ? r.reason : null,
        }),
      })),
    }
    const dr = review.draft
    if (review.active && review.number !== null && dr) {
      const c = review.at >= 0 ? review.changes[review.at] : undefined
      ctx.review = {
        draft: review.number,
        at: review.at + 1,
        total: review.changes.length,
        seen: review.seen.size,
        title: dr.title,
        why: dr.why,
        verify: dr.verify ? { checked: dr.verify.checked, identified: dr.verify.identified, changed: dr.verify.changed } : null,
        change: c ? changeLine(c) : null,
        live: dr.against.version,
        liveNote: versions.history.find((v) => v.n === dr.against.version)?.reason || null,
        path: c?.path || null,
        raw: c ? c.raw.lines.map(([k, l]) => [k, l] as [string, string]) : [],
        all: c ? [] : review.changes.map(changeLine),
      }
    }
    if (incident.value) ctx.incident = incident.value
    return ctx
  })
  /** when 預覽's text was built: a send sends that same text, its time included */
  let builtAt = new Date()
  const preview = computed(() => {
    builtAt = new Date()
    return buildHandoff(context.value, undefined, builtAt).prompt
  })

  /** the grey "where you are" line above the text: step, state, selection, level, review, incident */
  const where = computed(() => {
    const s = step.value
    if (!s) return t('ag.noRun')
    const bits = [`#${s.seq}`, s.state ?? t('ho.unknown')]
    const p = sel.primary
    if (p) bits.push(t('ag.sel', { x: nameOf(p) }))
    if (canvas.level.kind === 'state') bits.push(t('ag.level', { s: canvas.level.id }))
    if (review.active && review.number !== null)
      bits.push(
        review.at >= 0
          ? t('ag.reviewAt', { d: review.number, i: review.at + 1, n: review.changes.length })
          : t('ag.review', { d: review.number }),
      )
    if (incident.value) bits.push(t('ag.incident', { i: incident.value }))
    if (!run.past) bits.push(t('ag.live'))
    return bits.join(' · ')
  })

  const hasSomething = computed(() => !!text.value.trim() || judgements.value.length > 0 || marks.marks.length > 0)
  const canSend = computed(() => hasSomething.value && !conn.offline && !sending.value && !!run.doc)

  watch(
    [text, kept, incident, () => marks.kept],
    () => {
      const empty = !text.value && !Object.keys(kept.value).length && !incident.value && !marks.kept.length
      saveSession('compose', empty ? null : { text: text.value, kept: kept.value, incident: incident.value, marks: marks.kept })
    },
    { deep: true, flush: 'sync' },
  )

  /** the last handoff sent, and what to put back if it is taken back */
  let last: { id: number; text: string; kept: Record<string, Kept>; incident: string | null; marks: ReturnType<typeof marks.clear> } | null = null

  async function send(): Promise<void> {
    if (!canSend.value) return
    // exactly the text 預覽 shows (built now if it was not)
    void preview.value
    const h = buildHandoff(context.value, undefined, builtAt)
    const was = { text: text.value, kept: { ...kept.value }, incident: incident.value }
    const sentKeys = judgements.value.map((j) => keyOf(runId.value ?? '', j.seq))
    sending.value = true
    let id: number
    // each mark's own picture goes with it (no picture of the whole panel); one the daemon would
    // refuse (over 8 MB) stays behind, and the toast says so
    let picNote: string | null = null
    try {
      // a mark still without a picture gets one now, where it is on screen
      if (marks.kept.some((m) => !m.thumb)) await marks.cutMissing()
      const pictures: { n: number; png: string }[] = []
      for (const m of marks.kept) {
        const png = pngOf(m.thumb)
        if (!png) continue
        if (png.bytes > PIC_MAX) picNote = t('mk.picTooBig', { tok: `@${t('mk.word')}${m.n}` })
        else pictures.push({ n: m.n, png: png.b64 })
      }
      id = (
        await api.handoff({
          note: h.note,
          prompt: h.prompt,
          context: h.context,
          scenario: h.scenario,
          ...(h.incident ? { incident: h.incident } : {}),
          ...(pictures.length ? { pictures } : {}),
        })
      ).id
    } catch (e) {
      // lost to a drop, it may have reached the daemon: said so, so it is not sent twice blindly
      toasts.show(conn.offline ? t('ag.sendUnknown') : t('ag.sendFailed', { e: e instanceof Error ? e.message : String(e) }))
      return
    } finally {
      sending.value = false
    }
    last = { id, ...was, marks: marks.clear() }
    text.value = ''
    incident.value = null
    const rest = { ...kept.value }
    for (const k of sentKeys) delete rest[k]
    kept.value = rest
    open.value = false
    beside.value = null
    toasts.show(picNote ?? t('ag.sent'), { label: t('ag.undo'), undo: () => undo(), busy: t('ag.withdrawing') })
  }

  /** 復原: the daemon withdraws the handoff (and its note on the incident), and the composer opens
   * again with it; words typed since stay, after it */
  async function undo(): Promise<void> {
    const l = last
    if (!l) return
    try {
      await api.withdrawHandoff(l.id)
    } catch (e) {
      toasts.show(t('ag.undoFailed', { e: e instanceof Error ? e.message : String(e) }))
      return
    }
    last = null
    // the marks first: their tokens come back with the words; marks made since keep their numbers
    // and the ones brought back count on after them
    const since = marks.kept.length
    const back = l.marks.map((m) => ({ ...m, n: m.n + since }))
    const oldText = since ? l.text.replace(/@(圖片|图片|画像|image)(\d+)(?!\d)/g, (_a, w: string, d: string) => `@${w}${Number(d) + since}`) : l.text
    marks.put([...marks.kept, ...back])
    const now = text.value.trim()
    text.value = now && now !== l.text.trim() ? `${oldText}\n${text.value}` : oldText
    incident.value = l.incident ?? incident.value
    kept.value = { ...l.kept, ...kept.value }
    open.value = true
    toasts.show(t('ag.withdrawn'))
  }

  /** Debug with agent, from an incident: the composer opens with it attached and a first sentence */
  /** Debug with agent: the incident (or, for a step paused with none, nothing) attached, the reason
   * in a first sentence the author still sends */
  function debug(id: string | null, reason: string): void {
    incident.value = id
    if (!text.value.trim()) text.value = t('ag.debugAsk', { r: reason })
    open.value = true
  }

  return {
    open, text, incident, beside, caret, caretTo, runStatus, judgements, here, judge, drop, context, preview, where, canSend, hasSomething, sending, send, undo, debug,
  }
})
