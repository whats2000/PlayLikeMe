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

/** the handoff's sections, as XML tags (Anthropic's prompt format): the context first, the author's
 * request after it, the rules last */
export const TAGS = ['handoff', 'context', 'where', 'review', 'step', 'images', 'verify', 'author_request', 'judgements', 'rules'] as const
const OPEN_TAG = new RegExp(`<(/?)(${TAGS.join('|')})\\b`, 'gi')
/** words that are not ours (the author's, a judgement) cannot open or close a section */
export const escapeTags = (text: string) => text.replace(OPEN_TAG, '&lt;$1$2')
/** an attribute value, kept inside its quotes */
const attr = (v: string) => v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
const open = (name: string, attrs: [string, string][] = []) => `<${name}${attrs.map(([k, v]) => ` ${k}="${attr(v)}"`).join('')}>`
/** a section: its tag, its lines, its end; none when it has no lines and `always` is off */
const section = (name: string, lines: string[], attrs: [string, string][] = []) => [open(name, attrs), ...lines, `</${name}>`]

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

/** The handoff the composer sends for `c`: the prompt the agent reads (XML sections, as the demo
 * writes them), the note the queue lists, and the context as data. `now`: its time. */
export function buildHandoff(c: HandoffContext, tr: Tr = globalT as Tr, now: Date = new Date()): Handoff {
  const said = c.said.trim()
  // each @圖片N said in place as what it points at
  const byN = new Map(c.marks.map((m) => [m.n, m]))
  const spoken = expandTokens(said, (n) => {
    const m = byN.get(n)
    return m ? tr('ho.markIn', { tok: `@${tr('mk.word')}${n}`, x: markWhat(m.target, tr) }) : null
  })
  const labelled = (k: string, v: string) => tr('ho.line', { k: tr(`ho.${k}`), v })

  // <where>: the place, the run's status and which run, its incident, the scenario and its version
  const where: string[] = []
  const lv = c.place.level === null ? tr('ho.level1') : tr('ho.level2', { s: c.place.level })
  const names = c.place.named ?? c.place.selection
  where.push(labelled('place', `${lv} · ${names.length ? tr('ho.sel', { x: names.join(', ') }) : tr('ho.noSel')}`))
  const run = c.run
  if (run) {
    const st = [run.statusText ?? run.status ?? tr('ho.unknownStatus')]
    if (run.reason) st.push(run.reason)
    where.push(labelled('run', st.join(' · ')))
    const name = run.label ?? run.id
    const mode = run.modeText ?? run.mode
    let which = !mode ? tr('ho.runLineBare', { r: name }) : run.target ? tr('ho.runLineTab', { r: name, m: mode, t: run.target }) : tr('ho.runLine', { r: name, m: mode })
    if (run.past) which += tr('ho.past')
    where.push(which)
  } else where.push(labelled('run', tr('ho.noRun')))
  if (c.incident) where.push(tr('ho.incident', { i: c.incident }))
  const sc = [c.scenario.id]
  if (c.scenario.version !== null) sc.push(tr('ho.live', { v: c.scenario.version }))
  if (c.scenario.drafts) sc.push(tr('ho.drafts', { n: c.scenario.drafts }))
  where.push(labelled('scenario', sc.join(' · ')))

  // <review>: the draft being reviewed, when reviewing
  const review: string[] = []
  const r = c.review
  if (r) {
    review.push(tr('ho.review', { d: r.draft, i: r.at, n: r.total, s: r.seen }))
    if (r.live != null) review.push(r.liveNote ? tr('ho.rvAgainstNote', { v: r.live, x: r.liveNote }) : tr('ho.rvAgainst', { v: r.live }))
    if (r.title) review.push(tr('ho.rvTitle', { x: r.title }))
    if (r.why) review.push(tr('ho.rvWhy', { x: r.why }))
    if (r.verify) review.push(tr('ho.rvVerify', { c: r.verify.checked, i: r.verify.identified, n: r.verify.changed }))
    if (r.change) review.push(tr('ho.rvChange', { x: r.change }))
    if (r.change && r.path) review.push(tr('ho.rvPath', { x: r.path }))
    if (r.change) for (const [k, l] of r.raw ?? []) review.push(`  ${k} ${l.trim()}`)
    if (!r.change && r.all?.length) {
      review.push(tr('ho.rvAll'))
      r.all.forEach((x, i) => review.push(`  ${i + 1}. ${x}`))
    }
  }

  // <step>: when, which state, and what decided it against its bar
  const s = c.step
  let step: string[]
  if (s) {
    const bits = [`#${s.seq}`]
    if (s.at) bits.push(tr('ho.at', { t: s.at }))
    bits.push(s.state ?? tr('ho.unknown'))
    if (s.decision) bits.push(decided(s.decision, tr))
    else if (s.fired.length) bits.push(tr('ho.fired', { e: s.fired.join(', ') }))
    step = section('step', [bits.join(' · ')], [['seq', String(s.seq)]])
  } else step = section('step', [tr('ho.noStep')])

  // <images>: this step's frame, then each judged step's, each mark and the screenshot
  const images: string[] = []
  images.push(s ? frameLine(s.seq, s.frameRef, s.frameState, tr) : tr('ho.none'))
  for (const j of c.judgements) if (!s || j.seq !== s.seq) images.push(frameLine(j.seq, j.frameRef, j.frameState, tr))
  for (const m of c.marks) images.push(tr('ho.mark', { i: m.n, x: markWhat(m.target, tr) }))
  if (c.marks.length) images.push(tr('ho.shot'))

  // <verify>: the calls that check it - the step's frame identified, each box on a frame read
  const verify: string[] = []
  if (s && s.frameState === 'kept' && s.frameRef) verify.push(`identify_frame("${c.scenario.id}", "${s.frameRef}")`)
  for (const m of c.marks) if (m.target.kind === 'frame' && !m.target.at) verify.push(`get_frame("${m.target.frame}", box=${px(m.target.box)})`)

  const out = [
    open('handoff', [
      ['scenario', c.scenario.id],
      ['at', now.toISOString().slice(0, 19)],
    ]),
    '<context>',
    ...section('where', where),
    ...(review.length ? section('review', review) : []),
    ...step,
    ...section('images', images, [['note', tr('ho.imagesNote')]]),
    ...(verify.length ? section('verify', verify) : []),
    '</context>',
    '',
    ...section('author_request', [escapeTags(spoken || tr('ho.blank'))]),
    ...(c.judgements.length ? section('judgements', c.judgements.map((j) => escapeTags(judged(j, tr)))) : []),
    '',
    ...section('rules', [tr('ho.rule1'), tr('ho.rule2'), tr('ho.rule3')]),
    '</handoff>',
  ]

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

/** a run of the preview's text: a tag's name and brackets, an attribute's name or value, or text */
export interface XmlRun {
  kind: 'tag' | 'attr' | 'val' | 'text'
  text: string
}
const TAG_LINE = new RegExp(`^(</?(?:${TAGS.join('|')}))((?: [a-z_]+="[^"]*")*)(>)$`)
/** The prompt cut into runs so the preview can colour its tags: only a whole line that is one of the
 * handoff's own tags is cut (the author's words are escaped, so none of theirs is one). The runs join
 * back to `prompt`. */
export function xmlRuns(prompt: string): XmlRun[] {
  const out: XmlRun[] = []
  const lines = prompt.split('\n')
  lines.forEach((line, i) => {
    const nl = i < lines.length - 1 ? '\n' : ''
    const m = TAG_LINE.exec(line)
    if (!m) {
      out.push({ kind: 'text', text: line + nl })
      return
    }
    out.push({ kind: 'tag', text: m[1] })
    for (const a of m[2].matchAll(/ ([a-z_]+)=("[^"]*")/g)) {
      out.push({ kind: 'text', text: ' ' }, { kind: 'attr', text: a[1] }, { kind: 'text', text: '=' }, { kind: 'val', text: a[2] })
    }
    out.push({ kind: 'tag', text: m[3] })
    if (nl) out.push({ kind: 'text', text: nl })
  })
  // neighbouring text runs as one
  return out.reduce<XmlRun[]>((acc, r) => {
    const last = acc[acc.length - 1]
    if (last && last.kind === 'text' && r.kind === 'text') last.text += r.text
    else acc.push({ ...r })
    return acc
  }, [])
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
