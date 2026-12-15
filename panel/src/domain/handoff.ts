// What the agent receives when the author hands something over: the author's words, then where
// they are, in fixed sections (作者說 / 腳本與版本 / 執行狀態 / 位置 / 這一步 / 可讀的圖片). The
// composer's 預覽 shows this exact text. A step whose frame was cleared or never taken says so
// instead of giving a reference that cannot be opened. The panel only records the handoff with its
// own daemon; nothing here talks to anything else.
import { t as globalT } from '../i18n'
import type { FrameState } from './frameRanges'
import { expandTokens } from './markText'
import type { MarkTarget } from './markTarget'

/** the judgement "this frame is no state: a transition between two (normal)" */
export const TRANSITION = 'transition'

/** "step #seq is really state `as`" (or TRANSITION); `was` is what the panel recognised; the
 * step's frame goes with it so the agent can look at the frame being disputed */
export interface Judgement {
  seq: number
  as: string
  was?: string | null
  frameRef?: string | null
  frameState?: FrameState
}

/** a feedback mark as the agent gets it: its number, what it points at, the author's note on it;
 * `screen_box`: where it was in the attached screenshot (CSS px), when it was on screen */
export interface MarkItem {
  n: number
  target: MarkTarget
  text: string
  screen_box?: [number, number, number, number]
}

export interface ReviewContext {
  draft: number
  /** the change shown, counted from 1; 0 before the first */
  at: number
  total: number
  seen: number
  title?: string
  why?: string | null
  verify?: { checked: number; identified: number; changed: number } | null
  /** the change shown, in words: where · what · before → after */
  change?: string | null
  /** the live version the draft is weighed against, and its note */
  live?: number | null
  liveNote?: string | null
  /** the change shown: its path in the script and its raw diff lines */
  path?: string | null
  raw?: [string, string][]
  /** no change shown yet: every change, in words */
  all?: string[]
}

/** what decided the step: the rule that fired (and where it leads), or with none the candidate
 * that came closest */
export interface Decision {
  kind: 'fired' | 'best'
  event: string
  score: number | null
  bar: number | null
  to: string | null
}

export interface HandoffContext {
  said: string
  scenario: { id: string; version: number | null; drafts?: number }
  /** `statusText`/`reason`: the title bar's status sentence (a stuck run says so), not the raw
   * run status; `label`, `modeText`, `target` and `past` name the run as the panel shows it */
  run: {
    id: string
    mode: string | null
    status: string | null
    reason?: string | null
    statusText?: string
    label?: string
    modeText?: string
    target?: string | null
    past?: boolean
  } | null
  /** `level`: the state whose wiring is open (level 2), null on the state graph; `named`: the
   * selection in words, by kind */
  place: { level: string | null; selection: string[]; named?: string[] }
  /** null: the scenario has no run yet; `at`: the time since the run started */
  step: {
    seq: number
    state: string | null
    fired: string[]
    frameRef: string | null
    frameState: FrameState
    at?: string
    decision?: Decision | null
  } | null
  judgements: Judgement[]
  marks: MarkItem[]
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

/** one frame line: its reference, or why there is none (never a link that cannot open) */
function frameLine(seq: number, ref: string | null | undefined, state: FrameState | undefined, tr: Tr): string {
  if (state === 'kept' && ref) return tr('ho.frame', { n: seq, f: ref })
  return `#${seq} ${tr(state === 'cleared' ? 'ho.cleared' : 'ho.none')}`
}

const px = (b: readonly number[]) => `[${b.map((v) => Math.round(v)).join(', ')}]`

/** what a mark points at, in words: the thing by kind, a box on a frame in frame pixels */
export function markWhat(tg: MarkTarget, tr: Tr = globalT as Tr): string {
  switch (tg.kind) {
    case 'node': {
      const kind = tg.ref.kind === 'event' && !tg.ref.state ? 'anyEvent' : tg.ref.kind
      return tr(`ho.kind.${kind}`, { x: tg.name })
    }
    case 'frame':
      if (tg.at) return tr('ho.mPoint', { f: tg.frame, p: px(tg.at) })
      if (tg.label) return tr('ho.mFrameLabel', { l: tg.label, f: tg.frame, b: px(tg.box) })
      return tr('ho.mFrame', { f: tg.frame, b: px(tg.box) })
    case 'dom':
      return tr('ho.mDom', { x: tg.name, r: tg.ref })
    case 'box':
      return tr('ho.mBox', { b: px([tg.rect.x, tg.rect.y, tg.rect.width, tg.rect.height]) })
    case 'area':
      return tr('ho.mArea', { l: tg.level, b: px(tg.box) })
    case 'around':
      return tr(tg.fit === 'edges' ? 'ho.mAround' : 'ho.mIn', { x: tg.name, r: tg.ref })
    case 'step':
      return tr('ho.mStep', { n: tg.seq })
  }
}

function decided(d: Decision, tr: Tr): string {
  const args = { e: d.event, s: d.score === null ? '—' : d.score.toFixed(2), b: d.bar === null ? '—' : String(d.bar) }
  if (d.kind === 'best') return tr('ho.best', args)
  return tr('ho.decided', args) + (d.to ? ` → ${d.to}` : '')
}

/** The handoff the composer sends for `c`: the prompt the agent reads, the note the queue lists,
 * and the context as data. */
export function buildHandoff(c: HandoffContext, tr: Tr = globalT as Tr): Handoff {
  const said = c.said.trim()
  // each @圖片N said in place as what it points at
  const byN = new Map(c.marks.map((m) => [m.n, m]))
  const spoken = expandTokens(said, (n) => {
    const m = byN.get(n)
    return m ? tr('ho.markIn', { tok: `@${tr('mk.word')}${n}`, x: markWhat(m.target, tr) }) : null
  })
  const line = (k: (typeof SECTIONS)[number], v: string) => tr('ho.line', { k: tr(`ho.${k}`), v })
  const sub = (v: string) => `  ${v}`
  const out: string[] = ['[PlayLikeMe → Agent]']

  // 作者說: the words, then the judgements (also the author's)
  out.push(line('said', spoken || tr('ho.blank')))
  for (const j of c.judgements) out.push(sub(judged(j, tr)))

  // 腳本與版本: the scenario, the live version, the drafts; the review, when reviewing
  const sc = [c.scenario.id]
  if (c.scenario.version !== null) sc.push(tr('ho.live', { v: c.scenario.version }))
  if (c.scenario.drafts) sc.push(tr('ho.drafts', { n: c.scenario.drafts }))
  out.push(line('scenario', sc.join(' · ')))
  const r = c.review
  if (r) {
    out.push(sub(tr('ho.review', { d: r.draft, i: r.at, n: r.total, s: r.seen })))
    if (r.live != null) out.push(sub(r.liveNote ? tr('ho.rvAgainstNote', { v: r.live, x: r.liveNote }) : tr('ho.rvAgainst', { v: r.live })))
    if (r.title) out.push(sub(tr('ho.rvTitle', { x: r.title })))
    if (r.why) out.push(sub(tr('ho.rvWhy', { x: r.why })))
    if (r.verify) out.push(sub(tr('ho.rvVerify', { c: r.verify.checked, i: r.verify.identified, n: r.verify.changed })))
    if (r.change) out.push(sub(tr('ho.rvChange', { x: r.change })))
    if (r.change && r.path) out.push(sub(tr('ho.rvPath', { x: r.path })))
    if (r.change) for (const [k, l] of r.raw ?? []) out.push(sub(`  ${k} ${l.trim()}`))
    if (!r.change && r.all?.length) {
      out.push(sub(tr('ho.rvAll')))
      r.all.forEach((x, i) => out.push(sub(`  ${i + 1}. ${x}`)))
    }
  }

  // 執行狀態: the status sentence; then which run (mode, tab, past) and its incident
  const run = c.run
  if (run) {
    const st = [run.statusText ?? run.status ?? tr('ho.unknownStatus')]
    if (run.reason) st.push(run.reason)
    out.push(line('run', st.join(' · ')))
    const name = run.label ?? run.id
    const mode = run.modeText ?? run.mode
    let which = !mode ? tr('ho.runLineBare', { r: name }) : run.target ? tr('ho.runLineTab', { r: name, m: mode, t: run.target }) : tr('ho.runLine', { r: name, m: mode })
    if (run.past) which += tr('ho.past')
    out.push(sub(which))
  } else out.push(line('run', tr('ho.noRun')))
  if (c.incident) out.push(sub(tr('ho.incident', { i: c.incident })))

  // 位置: the level and the selection
  const lv = c.place.level === null ? tr('ho.level1') : tr('ho.level2', { s: c.place.level })
  const names = c.place.named ?? c.place.selection
  const sel = names.length ? tr('ho.sel', { x: names.join(', ') }) : tr('ho.noSel')
  out.push(line('place', `${lv} · ${sel}`))

  // 這一步: when, which state, and what decided it against its bar
  const s = c.step
  if (s) {
    const bits = [`#${s.seq}`]
    if (s.at) bits.push(tr('ho.at', { t: s.at }))
    bits.push(s.state ?? tr('ho.unknown'))
    if (s.decision) bits.push(decided(s.decision, tr))
    else if (s.fired.length) bits.push(tr('ho.fired', { e: s.fired.join(', ') }))
    out.push(line('step', bits.join(' · ')))
  } else out.push(line('step', tr('ho.noStep')))

  // 可讀的圖片: this step's frame, then each judged step's
  out.push(line('images', ''))
  if (s) out.push(sub(frameLine(s.seq, s.frameRef, s.frameState, tr)))
  else out.push(sub(tr('ho.none')))
  for (const j of c.judgements) if (!s || j.seq !== s.seq) out.push(sub(frameLine(j.seq, j.frameRef, j.frameState, tr)))
  for (const m of c.marks) out.push(sub(tr('ho.mark', { i: m.n, x: markWhat(m.target, tr) })))
  if (c.marks.length) out.push(sub(tr('ho.shot')))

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
