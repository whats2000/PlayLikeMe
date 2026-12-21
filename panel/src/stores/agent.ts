// The agent composer: what the author is writing (their words and marks), and where they are,
// gathered live from the panel's stores. 預覽 is exactly what is sent. What a button adds for the
// agent (Debug with agent, 「這張其實是…」) is exactly what the author could have typed: a normal
// mark and words in the composer, never a section of its own.
// A handoff is only recorded by the panel's own daemon (POST /api/handoffs), never sent anywhere
// else; its toast's 復原 takes it back (withdraw) and puts the words and marks back in the
// composer. Nothing is sent offline, and nothing is sent twice.
import { defineStore } from 'pinia'
import { computed, ref, shallowRef, watch } from 'vue'
import { api } from '../api/client'
import type { IncidentStep } from '../api/contract'
import { PIC_MAX, pngOf } from '../composables/markShot'
import { frameRefFor } from '../domain/frameRanges'
import { buildHandoff, markAddress, type HandoffContext } from '../domain/handoff'
import { keyFrames } from '../domain/keyFrames'
import { spanOf, type MarkTarget } from '../domain/markTarget'
import { runLabel } from '../domain/runStart'
import type { Status } from '../domain/status'
import { NOT_HERE, statusWords } from '../domain/statusWords'
import { loadSession, saveSession } from '../domain/session'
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
  incident?: string | null
  marks?: unknown[]
}
const tr = t as unknown as (k: string, a?: Record<string, unknown>) => string

function nameOf(r: Ref): string {
  switch (r.kind) {
    case 'state':
      return r.id
    case 'event':
      return r.id
    case 'node':
      return `${r.event} · ${r.list} ${r.index + 1}`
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

export const useAgent = defineStore('agent', () => {
  const run = useRun()
  const sel = useSelection()
  const canvas = useCanvas()
  const review = useReview()
  const versions = useVersions()
  const conn = useConnection()
  const toasts = useToasts()
  const marks = useMarks()

  // what this tab had not sent yet comes back after a reload: words, incident, marks
  const saved = loadSession('compose', (x): x is Saved => typeof x === 'object' && x !== null && typeof (x as Saved).text === 'string')
  const open = ref(false)
  const text = ref(saved?.text ?? '')
  /** the incident a Debug with agent attached; null for a free message */
  const incident = ref<string | null>(typeof saved?.incident === 'string' ? saved.incident : null)
  const sending = ref(false)
  /** the mark the composer is open beside (a badge's goTo), null in its usual place */
  const beside = ref<number | null>(null)
  /** where the caret goes next: the end of mark n's line, or of the text when `n` is null; `k` tells
   * repeats apart */
  const caret = shallowRef<{ n: number | null; k: number } | null>(null)
  function caretTo(n: number | null): void {
    caret.value = { n, k: (caret.value?.k ?? 0) + 1 }
  }
  /** the attached incident's story (its steps, for the handoff's <incident> lines and the span's
   * head picture), asked for when an incident is attached */
  const story = shallowRef<{ id: string; steps: IncidentStep[] } | null>(null)
  let storyAsk: Promise<void> = Promise.resolve()
  let storyOf: string | null = null
  function loadStory(id: string | null): void {
    if (!id || story.value?.id === id || storyOf === id) return
    storyOf = id
    storyAsk = api
      .incident(id)
      .then((x) => {
        if (incident.value === id) story.value = { id, steps: x.story ?? [] }
      })
      .catch(() => {})
      .finally(() => {
        if (storyOf === id) storyOf = null
      })
  }
  watch(incident, loadStory, { immediate: true })
  /** the title bar's status (its composable runs where a component can host its clock) */
  const runStatus = shallowRef<Status | null>(null)

  const step = computed(() => (run.doc?.run ? (run.steps[run.index] ?? null) : null))

  const context = computed<HandoffContext>(() => {
    const d = run.doc
    const r = d?.run ?? null
    const s = step.value
    const st = runStatus.value
    const words = st ? statusWords(st, tr) : null
    const entry = d ? conn.status.find((e) => e.id === d.scenario.id) : undefined
    const ctx: HandoffContext = {
      said: text.value,
      scenario: { id: d?.scenario.id ?? '', version: versions.live },
      run: r
        ? {
            id: r.id,
            mode: r.mode,
            status: r.status,
            // a run the daemon does not host has only stopped, as far as the agent can use it
            reason: st?.reason === NOT_HERE || r.reason === NOT_HERE ? null : words ? words.raw || words.why : r.reason,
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
      step: s ? { seq: s.seq, state: s.state } : null,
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
    if (review.active && review.number !== null) ctx.review = { draft: review.number, at: review.at + 1, total: review.changes.length }
    if (incident.value) ctx.incident = incident.value
    // the story goes with a mark that stands for the incident's span (deleting it drops <incident>)
    const sp = story.value
    if (sp && sp.id === incident.value && marks.marks.some((m) => spanOf(m.target)?.incident === sp.id)) ctx.story = sp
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

  const hasSomething = computed(() => !!text.value.trim() || marks.marks.length > 0)
  const canSend = computed(() => hasSomething.value && !conn.offline && !sending.value && !!run.doc)

  watch(
    [text, incident, () => marks.kept],
    () => {
      const empty = !text.value && !incident.value && !marks.kept.length
      saveSession('compose', empty ? null : { text: text.value, incident: incident.value, marks: marks.kept })
    },
    { deep: true, flush: 'sync' },
  )

  /** the last handoff sent, and what to put back if it is taken back */
  let last: {
    id: number
    text: string
    incident: string | null
    marks: ReturnType<typeof marks.clear>
  } | null = null

  async function send(): Promise<void> {
    if (!canSend.value) return
    // on its way from here, so a second press while the incident's story arrives sends nothing
    // (storyAsk never rejects)
    sending.value = true
    if (incident.value) await storyAsk
    // exactly the text 預覽 shows (built now if it was not)
    void preview.value
    const h = buildHandoff(context.value, undefined, builtAt)
    const was = { text: text.value, incident: incident.value }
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
    open.value = true
    toasts.show(t('ag.withdrawn'))
  }

  /** the sentence as the composer says it: no full stop of its own, the template adds one */
  const bare = (x: string) => x.trim().replace(/[.。]+$/, '')

  /** The whole frame of the step at `at` as a mark target, as an Alt+click on the frame viewer
   * would make it; null for a step with no kept frame. */
  function wholeFrame(at: number): MarkTarget | null {
    const r = run.doc?.run
    const s = r ? run.steps[at] : undefined
    const frame = s ? frameRefFor(run.steps, r?.frame_ranges ?? [], at) : null
    if (!s || !frame) return null
    const [w, h] = run.doc?.scenario.viewport ?? [0, 0]
    // the frame's step as the viewer says it: this step when the frame is its own, else the
    // nearest earlier one that has it
    let owner = at
    while (owner > 0 && run.steps[owner].frame !== frame) owner--
    return { kind: 'frame', frame, box: [0, 0, w, h], whole: true, step: run.steps[owner].seq }
  }
  /** The incident `id` at step `at` as one mark: the whole frame of its step, standing for the span
   * from the last recognised step to it. Null when the run recognised nothing before it (or the
   * step has no kept frame): the caller then marks the step's frame alone. */
  function spanFrame(at: number, id: string): MarkTarget | null {
    const r = run.doc?.run
    const end = wholeFrame(at)
    if (end?.kind !== 'frame') return null
    // the daemon's story tells it whole, whatever part of the run is held
    const told = story.value?.id === id ? story.value.steps : []
    if (told.length >= 2 && told[told.length - 1].seq === run.steps[at].seq) {
      const [b] = told
      return { ...end, span: { incident: id, from: b.seq, to: run.steps[at].seq, state: b.state, head: b.frame, gap: told.length - 2 } }
    }
    const k = keyFrames(run.steps, at)
    if (!k?.before) return null
    const b = k.before.idx
    const head = frameRefFor(run.steps, r?.frame_ranges ?? [], b)
    // the steps between, as the story counts them: a poll that saw no new frame is not one
    const gap = new Set(run.steps.slice(b + 1, at).map((x) => x.seq)).size
    return { ...end, span: { incident: id, from: k.before.seq, to: k.incident.seq, state: k.before.state, head, gap } }
  }
  /** a token and its words as one line: no token (no frame to mark) leaves the words alone */
  const lineOf = (tok: string, words: string) => (tok ? `${tok} ${words}` : words)

  /** 「這張其實是…」: the step shown is really state `as` (null: 過場（正常）). The composer gets
   * what the author would have typed: the step's whole frame as a mark (none added when the
   * composer holds it already) and one line after it, the caret at the end. */
  function judge(as: string | null): void {
    const s = step.value
    if (!s) return
    const words = as === null ? t('ag.judgeTransition', { n: s.seq }) : t('ag.judgeState', { n: s.seq, s: as })
    const target = wholeFrame(run.index)
    if (target) marks.say(target, (tok) => lineOf(tok, words))
    else {
      text.value = text.value && !text.value.endsWith('\n') ? `${text.value}\n${words}` : `${text.value}${words}`
      caretTo(null)
    }
    open.value = true
  }

  /** Debug with agent: the composer opens as the author would have made it by hand - the stopped
   * step's whole frame marked (the same mark as an Alt+click on the frame viewer) and one
   * sentence after it. `id`: the incident, if there is one (its step is the stopped one, else the
   * one shown); `reason`: the daemon's English sentence; `words`: the same in the panel's
   * language, which is what the composer says (the agent reads the reason itself, through the step
   * the mark points at). The words are written only into an empty composer; the mark is added
   * unless the composer already holds it. A step with no kept frame has no mark. */
  function debug(id: string | null, reason: string, words: string = reason): void {
    const r = run.doc?.run
    const inc = id && r ? r.incidents.find((x) => x.id === id) : undefined
    const at = inc ? run.steps.findIndex((x) => x.seq === inc.seq) : run.index
    const s = r ? run.steps[at] : undefined
    incident.value = id
    loadStory(id)
    open.value = true
    // an incident's mark stands for its whole span; any other step is its own frame
    const target = s ? ((inc && id ? spanFrame(at, id) : null) ?? wholeFrame(at)) : null
    // the span is told by the incident's story: until it comes, by the part of the run held
    if (target && inc && id && story.value?.id !== id)
      void storyAsk.then(() => {
        const i = run.steps.findIndex((x) => x.seq === inc.seq)
        const told = incident.value === id && i >= 0 ? spanFrame(i, id) : null
        if (told) marks.retarget(target, told)
      })
    // the mark says it was made at the stopped step, on the step itself (not on a selection)
    const place = { seq: s?.seq ?? null, items: [], primary: null, showStep: false }
    if (text.value.trim()) {
      if (target && !marks.holds(target)) marks.pick(target, place)
      else caretTo(null)
      return
    }
    const why = bare(words)
    const said = s ? t('ag.debugStep', { n: s.seq, r: why }) : t('ag.debugRun', { r: why })
    if (target) marks.pickIn(target, (tok) => lineOf(tok, said), place)
    else text.value = said
    // the author goes on from the end of what was written
    caretTo(null)
  }

  return {
    open, text, incident, story, beside, caret, caretTo, runStatus, judge, context, preview, where, canSend, hasSomething, sending, send, undo, debug,
  }
})
