// What the agent receives when the author hands something over: the author's words, then where
// they are, in fixed sections (作者說 / 腳本與版本 / 執行狀態 / 位置 / 這一步 / 可讀的圖片). The
// composer's 預覽 shows this exact text. A step whose frame was cleared or never taken says so
// instead of giving a reference that cannot be opened. The panel only records the handoff with its
// own daemon; nothing here talks to anything else.
import type { Mark } from '../api/contract'
import { t as globalT } from '../i18n'
import type { FrameState } from './frameRanges'

/** the judgement "this frame is no state: a transition between two (normal)" */
export const TRANSITION = 'transition'

/** "step #seq is really state `as`" (or TRANSITION); `was` is what the panel recognised */
export interface Judgement {
  seq: number
  as: string
  was?: string | null
}

export interface ReviewContext {
  draft: number
  /** the change shown, counted from 1; 0 before the first */
  at: number
  total: number
  seen: number
}

export interface HandoffContext {
  said: string
  scenario: { id: string; version: number | null; drafts?: number }
  run: { id: string; mode: string | null; status: string | null; reason?: string | null } | null
  /** `level`: the state whose wiring is open (level 2), null on the state graph */
  place: { level: string | null; selection: string[] }
  /** null: the scenario has no run yet */
  step: { seq: number; state: string | null; fired: string[]; frameRef: string | null; frameState: FrameState } | null
  judgements: Judgement[]
  marks: Mark[]
  review?: ReviewContext
  incident?: string
}

export interface Handoff {
  note: string
  prompt: string
  context: Record<string, unknown>
  scenario: string
  incident?: string
}

type Tr = (key: string, args?: Record<string, unknown>) => string

export const SECTIONS = ['said', 'scenario', 'run', 'place', 'step', 'images'] as const

function judged(j: Judgement, tr: Tr): string {
  const as = j.as === TRANSITION ? tr('ho.transition') : j.as
  const line = tr('ho.judged', { n: j.seq, s: as })
  return j.was === undefined ? line : `${line}${tr('ho.judgedWas', { s: j.was ?? tr('ho.unknown') })}`
}

/** The handoff the composer sends for `c`: the prompt the agent reads, the note the queue lists,
 * and the context as data. */
export function buildHandoff(c: HandoffContext, tr: Tr = globalT as Tr): Handoff {
  const said = c.said.trim()
  const line = (k: (typeof SECTIONS)[number], v: string) => tr('ho.line', { k: tr(`ho.${k}`), v })
  const out: string[] = ['[PlayLikeMe → Agent]']

  out.push(line('said', said || tr('ho.blank')))
  for (const j of c.judgements) out.push(`  ${judged(j, tr)}`)

  const sc = [c.scenario.id]
  if (c.scenario.version !== null) sc.push(tr('ho.live', { v: c.scenario.version }))
  if (c.scenario.drafts) sc.push(tr('ho.drafts', { n: c.scenario.drafts }))
  out.push(line('scenario', sc.join(' · ')))
  const r = c.review
  if (r) out.push(`  ${tr('ho.review', { d: r.draft, i: r.at, n: r.total, s: r.seen })}`)

  if (c.run) {
    const head = c.run.mode ? tr('ho.runMode', { r: c.run.id, m: c.run.mode }) : c.run.id
    const st = [head, c.run.status ?? tr('ho.unknownStatus')]
    if (c.run.reason) st.push(c.run.reason)
    out.push(line('run', st.join(' · ')))
  } else out.push(line('run', tr('ho.noRun')))
  if (c.incident) out.push(`  ${tr('ho.incident', { i: c.incident })}`)

  const lv = c.place.level === null ? tr('ho.level1') : tr('ho.level2', { s: c.place.level })
  const sel = c.place.selection.length ? tr('ho.sel', { x: c.place.selection.join(', ') }) : tr('ho.noSel')
  out.push(line('place', `${lv} · ${sel}`))

  const s = c.step
  if (s) {
    const bits = [`#${s.seq}`, s.state ?? tr('ho.unknown')]
    if (s.fired.length) bits.push(tr('ho.fired', { e: s.fired.join(', ') }))
    out.push(line('step', bits.join(' · ')))
  } else out.push(line('step', tr('ho.noStep')))

  out.push(line('images', ''))
  if (s) {
    // a kept range with no frame file is no frame either: never a link that cannot open
    if (s.frameState === 'kept' && s.frameRef) out.push(`  ${tr('ho.frame', { n: s.seq, f: s.frameRef })}`)
    else out.push(`  #${s.seq} ${tr(s.frameState === 'cleared' ? 'ho.cleared' : 'ho.none')}`)
  } else out.push(`  ${tr('ho.none')}`)
  c.marks.forEach((m, i) => out.push(`  ${tr('ho.mark', { i: i + 1, l: m.label, f: m.frame })}`))

  const { said: _said, ...rest } = c
  void _said
  const note = said || c.judgements.map((j) => judged(j, tr)).join('\n')
  return {
    note,
    prompt: out.map((l) => l.trimEnd()).join('\n'),
    context: rest as unknown as Record<string, unknown>,
    scenario: c.scenario.id,
    ...(c.incident ? { incident: c.incident } : {}),
  }
}

/** `text` cut into runs, each number one run of its own, so a preview can keep numbers whole
 * while the rest wraps where it must. The runs join back to `text`. */
export function numberRuns(text: string): { text: string; num: boolean }[] {
  const out: { text: string; num: boolean }[] = []
  let at = 0
  for (const m of text.matchAll(/\d+(?:[.,:]\d+)*/g)) {
    if (m.index > at) out.push({ text: text.slice(at, m.index), num: false })
    out.push({ text: m[0], num: true })
    at = m.index + m[0].length
  }
  if (at < text.length) out.push({ text: text.slice(at), num: false })
  return out
}
