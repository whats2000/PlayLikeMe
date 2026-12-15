// The agent composer: what the author is writing, the judgements ("step #N is really …") that go
// with it, and where they are, gathered live from the panel's stores. 預覽 is exactly what is sent.
// A handoff is only recorded by the panel's own daemon (POST /api/handoffs), never sent anywhere
// else; its toast's 復原 takes it back (withdraw) and puts the words and judgements back in the
// composer. Nothing is sent offline, and nothing is sent twice.
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { api } from '../api/client'
import { frameRefFor, frameStateAt } from '../domain/frameRanges'
import { buildHandoff, type HandoffContext, type Judgement } from '../domain/handoff'
import { t } from '../i18n'
import { useCanvas } from './canvas'
import { useConnection } from './connection'
import { useReview } from './review'
import { useRun } from './run'
import { refKey, useSelection, type Ref } from './selection'
import { useToasts } from './toasts'
import { useVersions } from './versions'

/** a judgement as kept: the run it is about, so another run's step is never mistaken for it */
interface Kept {
  run: string
  seq: number
  as: string
}
const keyOf = (run: string, seq: number) => `${run}#${seq}`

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
  }
}

export const useAgent = defineStore('agent', () => {
  const run = useRun()
  const sel = useSelection()
  const canvas = useCanvas()
  const review = useReview()
  const versions = useVersions()
  const conn = useConnection()
  const toasts = useToasts()

  const open = ref(false)
  const text = ref('')
  /** the incident a Debug with agent attached; null for a free message */
  const incident = ref<string | null>(null)
  const kept = ref<Record<string, Kept>>({})
  const sending = ref(false)

  const runId = computed(() => run.doc?.run?.id ?? null)
  const step = computed(() => (run.doc?.run ? (run.steps[run.index] ?? null) : null))

  /** the viewed run's judgements, in step order, each with what the panel recognised */
  const judgements = computed<Judgement[]>(() => {
    const id = runId.value
    if (!id) return []
    const seen = new Map(run.steps.map((s) => [s.seq, s.state]))
    return Object.values(kept.value)
      .filter((k) => k.run === id)
      .sort((a, b) => a.seq - b.seq)
      .map((k) => ({ seq: k.seq, as: k.as, was: seen.get(k.seq) ?? null }))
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
    const ctx: HandoffContext = {
      said: text.value,
      scenario: { id: d?.scenario.id ?? '', version: versions.live, drafts: versions.pending },
      run: r ? { id: r.id, mode: r.mode, status: r.status, reason: r.reason } : null,
      place: { level: canvas.level.kind === 'state' ? canvas.level.id : null, selection: sel.items.map(refKey) },
      step: s
        ? {
            seq: s.seq,
            state: s.state,
            fired: s.fired,
            frameRef: frameRefFor(run.steps, ranges, run.index),
            frameState: frameStateAt(ranges, run.index),
          }
        : null,
      judgements: judgements.value,
      marks: [],
    }
    if (review.active && review.number !== null)
      ctx.review = { draft: review.number, at: review.at + 1, total: review.changes.length, seen: review.seen.size }
    if (incident.value) ctx.incident = incident.value
    return ctx
  })
  const preview = computed(() => buildHandoff(context.value).prompt)

  /** the grey "where you are" line above the text: step, state, selection, level, review */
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
    if (!run.past) bits.push(t('ag.live'))
    return bits.join(' · ')
  })

  const hasSomething = computed(() => !!text.value.trim() || judgements.value.length > 0)
  const canSend = computed(() => hasSomething.value && !conn.offline && !sending.value && !!run.doc)

  /** the last handoff sent, and what to put back if it is taken back */
  let last: { id: number; text: string; kept: Record<string, Kept>; incident: string | null } | null = null

  async function send(): Promise<void> {
    if (!canSend.value) return
    const h = buildHandoff(context.value)
    const was = { text: text.value, kept: { ...kept.value }, incident: incident.value }
    const sentKeys = judgements.value.map((j) => keyOf(runId.value ?? '', j.seq))
    sending.value = true
    let id: number
    try {
      id = (
        await api.handoff({
          note: h.note,
          prompt: h.prompt,
          context: h.context,
          scenario: h.scenario,
          ...(h.incident ? { incident: h.incident } : {}),
        })
      ).id
    } catch (e) {
      toasts.show(t('ag.sendFailed', { e: e instanceof Error ? e.message : String(e) }))
      return
    } finally {
      sending.value = false
    }
    last = { id, ...was }
    text.value = ''
    incident.value = null
    const rest = { ...kept.value }
    for (const k of sentKeys) delete rest[k]
    kept.value = rest
    open.value = false
    toasts.show(t('ag.sent'), { label: t('ag.undo'), undo: () => void undo() })
  }

  /** 復原: the daemon withdraws the handoff, and the composer opens again with it */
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
    text.value = l.text
    incident.value = l.incident
    kept.value = { ...l.kept, ...kept.value }
    open.value = true
  }

  /** Debug with agent: the stuck run's newest step, its incident attached, a first sentence */
  function debug(reason: string): void {
    const incs = run.doc?.run?.incidents ?? []
    const stuck = [...incs].reverse().find((x) => !x.recovered) ?? null
    incident.value = stuck?.id ?? null
    run.end()
    if (!text.value.trim()) text.value = t('ag.debugAsk', { r: reason || stuck?.reason || '' })
    open.value = true
  }

  return { open, text, incident, judgements, here, judge, drop, context, preview, where, canSend, hasSomething, sending, send, undo, debug }
})
