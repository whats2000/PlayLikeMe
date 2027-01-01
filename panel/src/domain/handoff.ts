// What the agent receives when the author hands something over: the header line's context (where
// they are), the author's words with each @圖片N said in place, and the rules, in fixed XML
// sections. The composer's 預覽 shows this exact text. Nothing is added that the composer does not
// show: no step, decision or review section of its own. The panel only records the handoff with
// its own daemon; nothing here talks to anything else.
import { t as globalT } from '../i18n'
import type { IncidentStep } from '../api/contract'
import type { Ref } from '../stores/selection'
import { codeLines } from './codeRef'
import { anyTimeStates } from './edges'
import { expandTokens } from './markText'
import { spanOf, type MarkTarget } from './markTarget'
import { RUN_SETTINGS } from './runSettings'

/** a feedback mark as the agent gets it: its number, what it points at, the author's note on it;
 * `address`: where the agent's tools find it (markAddress), null when it has none */
export interface MarkItem {
  n: number
  target: MarkTarget
  text: string
  address?: string | null
  /** a mark on a scenario whose packages would not install: what the installer printed */
  install?: string[]
}

/** what of the scenario an address needs: its states and their events, the any-time lanes, the
 * edges (a state with none is one of the states that may appear any time) */
export interface ScenarioShape {
  states: { id: string; events: { id: string }[] }[]
  global_events: { id: string }[]
  on_unknown: { id: string }[]
  edges: { from: string; to: string }[]
}

/** the draft being reviewed, as the header line says it: its number and the change shown, counted
 * from 1 (0 before the first), of `total` */
export interface ReviewContext {
  draft: number
  at: number
  total: number
}

/** what the author set in the start box on this computer, and the size the run shown was launched at:
 * each only where it is not the scenario's own (`own`), which it ranks above and never changes */
const RT_LABEL = { pause: 'rtPause', stall: 'rtStall', grace: 'rtGrace' } as const

export interface RuntimeContext {
  window?: { now: [number, number]; own: [number, number] }
  page?: { now: string; own: string | null }
  frames?: { now: [number, number]; own: [number, number] }
  /** the run settings (domain/runSettings.ts), in ms; a pause of 0: never */
  pause?: { now: number; own: number }
  stall?: { now: number; own: number }
  grace?: { now: number; own: number }
}

export interface HandoffContext {
  said: string
  scenario: { id: string; version: number | null }
  runtime?: RuntimeContext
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
  /** it came from somewhere else and waits to be trusted: it cannot run */
  untrusted?: boolean
  /** `level`: the state whose wiring is open (level 2), null on the state graph; `named`: the
   * selection in words, by kind */
  place: { level: string | null; selection: string[]; named?: string[] }
  /** the step shown (null: the scenario has no run yet) */
  step: { seq: number; state: string | null } | null
  marks: MarkItem[]
  review?: ReviewContext
  /** the draft this sends back to the agent */
  returns?: { draft: number }
  incident?: string
  /** the incident's story, when a mark stands for its span: one line per step in <incident> */
  story?: { id: string; steps: IncidentStep[] }
}

export interface Handoff {
  note: string
  prompt: string
  context: Record<string, unknown>
  scenario: string
  incident?: string
}

type Tr = (key: string, args?: Record<string, unknown>) => string

/** where a handoff's own id goes in its text: it has none until the daemon records it, and the
 * daemon writes it in when the agent reads the handoff */
export const HANDOFF_ID = '<id>'

/** the handoff's sections, as XML tags (Anthropic's prompt format): the context first, the author's
 * request after it, the rules last */
export const TAGS = ['handoff', 'context', 'where', 'runtime', 'incident', 'install', 'images', 'verify', 'author_request', 'rules'] as const
const OPEN_TAG = new RegExp(`<(/?)(${TAGS.join('|')})\\b`, 'gi')
/** words that are not ours (the author's) cannot open or close a section */
export const escapeTags = (text: string) => text.replace(OPEN_TAG, '&lt;$1$2')
/** an attribute value, kept inside its quotes */
const attr = (v: string) => v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
const open = (name: string, attrs: [string, string][] = []) => `<${name}${attrs.map(([k, v]) => ` ${k}="${attr(v)}"`).join('')}>`
/** a section: its tag, its lines, its end; none when it has no lines and `always` is off */
const section = (name: string, lines: string[], attrs: [string, string][] = []) => [open(name, attrs), ...lines, `</${name}>`]

const px = (b: readonly number[]) => `[${b.map((v) => Math.round(v)).join(', ')}]`

/** what a mark points at, in words: the thing by kind, a box on a frame in frame pixels */
export function markWhat(tg: MarkTarget, tr: Tr = globalT as Tr): string {
  switch (tg.kind) {
    case 'node': {
      const kind = tg.ref.kind === 'event' && !tg.ref.state ? 'anyEvent' : tg.ref.kind
      return tr(`ho.kind.${kind}`, { x: tg.name })
    }
    case 'frame':
      if (tg.span) return tr('ho.mSpan', { a: tg.span.from, b: tg.span.to })
      if (tg.whole) return tr('ho.mWhole', { n: tg.step ?? '?' })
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
    case 'wire':
      return tr('ho.kind.wire', { x: tg.name })
  }
}

// ---- addresses: where get_scenario / get_step / get_frame find what a mark points at. They are
// the scenario's own paths (as the engine loads it), never translated.

/** event `id`'s path: a state's own event there first (it is that state's), then the any-time
 * lanes (global events are checked in every state; unknown-screen ones where none is known), then
 * the first state that has it */
function eventAt(sc: ScenarioShape | null | undefined, id: string, state: string): string {
  const has = (s: { events: { id: string }[] }) => s.events.some((e) => e.id === id)
  const own = sc?.states.find((s) => s.id === state)
  if (state && (!sc || (own && has(own)))) return `states.${state}.events.${id}`
  if (sc?.global_events.some((e) => e.id === id)) return `global_events.${id}`
  if (sc?.on_unknown.some((e) => e.id === id)) return `on_unknown.${id}`
  const st = sc?.states.find(has)
  return st ? `states.${st.id}.events.${id}` : state ? `states.${state}.events.${id}` : id
}

/** a canvas thing's address */
function refAddress(r: Ref, sc: ScenarioShape | null | undefined): string | null {
  switch (r.kind) {
    case 'state':
      return `states.${r.id}`
    case 'event':
      return eventAt(sc, r.id, r.state)
    case 'node': {
      // the values a state reads every step: its perceive list (the Frame is the list's input)
      if (r.list === 'perceive') return `states.${r.state}.perceive[${r.index}]`
      if (!r.event) return `states.${r.state}.perceive`
      const ev = eventAt(sc, r.event, r.state)
      if (r.list === 'conditions' || r.list === 'actions') return `${ev}.${r.list}[${r.index}]`
      if (r.list === 'expect') return `${ev}.expect`
      // the event's Frame and its decision are the event's own
      return ev
    }
    case 'group':
      // level 1's Any time lane holds both lists; level 2's section only the global events (the
      // unknown-screen events act where no state is recognised, so a state does not draw them)
      if (r.id === '@any') return r.state ? 'global_events' : 'global_events, on_unknown'
      if (r.id === '@perceive') return `states.${r.state}.perceive`
      return sc ? anyTimeStates(sc).map((s) => `states.${s}`).join(', ') || null : null
    case 'change':
      return null
  }
}

/** What the panel knew when a mark was made, for the marks whose address depends on it: the step
 * shown, the thing the inspector showed, the canvas level, the scenario's versions, why the run
 * stopped. Every field may be missing; an address that needs one it lacks is null. */
export interface AddressCtx {
  /** the step shown when the mark was made */
  seq?: number | null
  /** what the inspector showed then (null: nothing selected, so the step) */
  inspected?: Ref | null
  /** the canvas level then: a state's id (level 2), or null for the state graph */
  level?: string | null
  scenario?: { id: string; live: number | null; drafts: number }
  /** the run's stop reason, when it has stopped */
  stop?: string | null
}

/** the inspector's parts: their header, a section, a fact row, an alert are about what it shows */
const INSPECTOR_PART = /^(?:inspector-header|(?:section|kv|alert):.*)$/

/** a panel part's address, when its ref carries one: an inspector rule or condition row its path,
 * a log line its step; a part of the inspector the thing it shows; the status, the versions and
 * the breadcrumb what they are about */
function domAddress(ref: string, sc: ScenarioShape | null | undefined, run: string | null | undefined, cx: AddressCtx): string | null {
  const ruled = /^(?:rule|cond):(.+)@\d+$/.exec(ref)
  if (ruled) return ruled[1]
  // the scenario's own code, in the version it was read in
  const code = codeLines(ref)
  if (code) return cx.scenario ? `scenarios/${cx.scenario.id}/${code.file}:${code.from === code.to ? code.from : `${code.from}-${code.to}`} (${code.ref})` : null
  const install = /^install:(.+)$/.exec(ref)
  if (install) return `scenarios/${install[1]}/nodes/requirements.txt`
  const line = /^log:(\d+):/.exec(ref)
  if (line) return run ? `get_step("${run}", ${line[1]})` : null
  if (INSPECTOR_PART.test(ref)) {
    if (cx.inspected) return refAddress(cx.inspected, sc)
    // nothing selected: the inspector shows the run at its step
    return cx.inspected === null && run && cx.seq != null ? `get_step("${run}", ${cx.seq})` : null
  }
  if (ref === 'status') return 'get_status()' + (cx.stop ? `; stopped: ${cx.stop}` : '')
  const v = cx.scenario
  if (ref === 'versions') return v && v.live !== null ? `scenario ${v.id} live v${v.live}${v.drafts ? `, ${v.drafts} pending draft(s)` : ''}` : null
  if (ref === 'breadcrumb') return cx.level ? `states.${cx.level}` : v ? `scenario ${v.id}` : null
  return null
}

/** a frame mark's step and what the author saw that get_frame does not show by default: the step
 * its frame is of, the step shown when that was another, another run's frame, the zoom */
function frameSays(tg: Extract<MarkTarget, { kind: 'frame' }>, run: string | null | undefined, cx: AddressCtx): string {
  // what the author saw, in the panel's language (the calls stay as they are)
  const tr = globalT as Tr
  const out: string[] = []
  if (tg.step === null) out.push(tr('ho.otherRun'))
  else if (tg.step !== undefined) {
    if (run) out.push(`get_step("${run}", ${tg.step})`)
    if (cx.seq != null && cx.seq !== tg.step) out.push(tr('ho.shownAt', { a: cx.seq, b: tg.step }))
  }
  if (tg.view) out.push(tr('ho.zoomedTo', { v: px(tg.view) }))
  return out.map((x) => ` · ${x}`).join('')
}

/** Where the agent's tools find what `tg` points at, in run `run` of scenario `sc`: a scenario path
 * (get_scenario), get_step("run", seq), get_frame("ref", box=[…]) or a frame and a point, a frame
 * mark with its step; `cx`: what the panel knew when it was made. Null for a part of the panel that
 * has none. */
export function markAddress(tg: MarkTarget, sc: ScenarioShape | null | undefined, run: string | null | undefined, cx: AddressCtx = {}): string | null {
  switch (tg.kind) {
    case 'node':
      return refAddress(tg.ref, sc)
    case 'frame': {
      // an incident's span: the agent reads it from the incident (its picture is the handoff's)
      if (tg.span) return `get_incident("${tg.span.incident}")`
      const base = tg.whole ? `get_frame("${tg.frame}")` : tg.at ? `${tg.frame} at ${px(tg.at)}` : `get_frame("${tg.frame}", box=${px(tg.box)})`
      return base + frameSays(tg, run, cx)
    }
    case 'step':
      return run ? `get_step("${run}", ${tg.seq})` : null
    case 'dom':
    case 'around':
      return domAddress(tg.ref, sc, run, cx)
    case 'area':
      return (tg.around ?? []).map((r) => refAddress(r, sc)).filter((x): x is string => !!x).join(', ') || null
    case 'box':
      return null
    case 'wire':
      return tg.about.map((r) => refAddress(r, sc)).filter((x): x is string => !!x).join(', ') || null
  }
}

/** what a mark's own picture shows (the panel cuts it; the agent reads it by its number) */
function picWhat(tg: MarkTarget, tr: Tr): string {
  const sp = spanOf(tg)
  if (sp) return tr('ho.picSpan', { a: sp.from, b: sp.to })
  if (tg.kind === 'frame') return tr(tg.whole ? 'ho.picWhole' : 'ho.picFrame', { f: tg.frame })
  return tr('ho.picPanel')
}

const range = (a: number, b: number) => (a === b ? `#${a}` : `#${a}–#${b}`)

/** The incident's story as lines: the range, then each step from the last recognised one to the
 * incident, steps in a row that read the same merged (`×n`): what it was recognised as or came
 * closest to with its score and bar, the action and where it clicked, whether its frame changed
 * from the step before. What the run did not record (an older run) is left out, never guessed. */
export function storyLines(steps: readonly IncidentStep[], tr: Tr = globalT as Tr): string[] {
  if (!steps.length) return []
  const first = steps[0]
  const last = steps[steps.length - 1]
  const mid = steps.slice(1, -1)
  const v2 = (v: number) => v.toFixed(2)
  const what = (x: IncidentStep) => {
    const c = x.closest
    if (x.state) return c && c.state === x.state ? tr('ho.stRecog', { s: x.state, v: v2(c.score), b: v2(c.bar) }) : tr('ho.stRecogBare', { s: x.state })
    return c ? tr('ho.stLost', { s: c.state, v: v2(c.score), b: v2(c.bar) }) : tr('ho.stLostBare')
  }
  const act = (x: IncidentStep) => (!x.action ? tr('ho.stNone') : x.click ? tr('ho.stAct', { a: x.action, p: px(x.click) }) : x.action)
  const change = (x: IncidentStep) => (x.changed === null || x.changed === undefined ? null : tr(x.changed ? 'ho.stChanged' : 'ho.stSame'))
  const key = (x: IncidentStep) => [what(x), act(x), String(x.changed)].join('|')
  const s = first.state ?? '?'
  const lines = [
    mid.length
      ? tr('ho.range', { a: first.seq, s, m: range(mid[0].seq, mid[mid.length - 1].seq), z: last.seq })
      : tr('ho.rangeShort', { a: first.seq, s, z: last.seq }),
  ]
  for (let i = 0; i < steps.length; ) {
    let j = i
    while (j + 1 < steps.length && key(steps[j + 1]) === key(steps[i])) j++
    const x = steps[i]
    const n = j - i + 1
    const parts = [what(x), act(x) + (n > 1 ? ` ×${n}` : ''), change(x)].filter((p): p is string => !!p)
    // a full-width bracket already ends its part with room: the dot follows it closely
    lines.push(`${range(x.seq, steps[j].seq)} ${parts.reduce((acc, p) => `${acc}${acc.endsWith('）') ? '· ' : ' · '}${p}`)}`)
    i = j + 1
  }
  return lines
}

/** The handoff the composer sends for `c`: the prompt the agent reads (XML sections, as the demo
 * writes them), the note the queue lists, and the context as data. `now`: its time. */
export function buildHandoff(c: HandoffContext, tr: Tr = globalT as Tr, now: Date = new Date()): Handoff {
  const said = c.said.trim()
  // each @圖片N said in place as what it points at, as the panel names it, then where the agent's
  // tools find it
  const byN = new Map(c.marks.map((m) => [m.n, m]))
  const tok = (n: number) => `@${tr('mk.word')}${n}`
  const pic = (n: number) => `get_handoff_image(${HANDOFF_ID}, "mark ${n}")`
  const named = new Set<number>()
  const spoken = expandTokens(said, (n) => {
    const m = byN.get(n)
    if (!m) return null
    named.add(n)
    // its picture first, read from the handoff's own copy; a frame mark's get_frame (the address's
    // first part) is left out: it reads the run's frame, which goes when the run is deleted
    const rest = m.address ? (m.target.kind === 'frame' && !spanOf(m.target) ? m.address.split(' · ').slice(1) : [m.address]) : []
    return tr('ho.markIn', { tok: tok(n), x: [markWhat(m.target, tr), pic(n), ...rest].join(' · ') })
  })
  const labelled = (k: string, v: string) => tr('ho.line', { k: tr(`ho.${k}`), v })

  // <where>: what the header line shows - the place, the step and its state, the run's status and
  // which run, its incident, the draft being reviewed - and the scenario with its version
  const where: string[] = []
  const lv = c.place.level === null ? tr('ho.level1') : tr('ho.level2', { s: c.place.level })
  const names = c.place.named ?? c.place.selection
  where.push(labelled('place', `${lv} · ${names.length ? tr('ho.sel', { x: names.join(', ') }) : tr('ho.noSel')}`))
  if (c.step) where.push(labelled('step', `#${c.step.seq} · ${c.step.state ?? tr('ho.unknown')}`))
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
  } else where.push(labelled('run', tr(c.untrusted ? 'ho.untrusted' : 'ho.noRun')))
  if (c.incident) where.push(tr('ho.incident', { i: c.incident }))
  const r = c.review
  if (r) where.push(r.at > 0 ? tr('ho.draftAt', { d: r.draft, i: r.at, n: r.total }) : tr('ho.draft', { d: r.draft }))
  if (c.returns) where.push(tr('ho.returns', { d: c.returns.draft }))
  const sc = [c.scenario.id]
  if (c.scenario.version !== null) sc.push(tr('ho.live', { v: c.scenario.version }))
  where.push(labelled('scenario', sc.join(' · ')))

  // <runtime>: what is set on this computer above the scenario's own, both values side by side
  const runtime: string[] = []
  const size = (w: readonly number[]) => `${w[0]} × ${w[1]}`
  const { window: win, page, frames } = c.runtime ?? {}
  if (win) runtime.push(labelled('rtWindow', tr('ho.rtOwn', { v: size(win.now), o: size(win.own) })))
  if (page) runtime.push(labelled('rtPage', tr('ho.rtOwn', { v: escapeTags(page.now), o: page.own === null ? tr('ho.rtNone') : escapeTags(page.own) })))
  for (const { word } of RUN_SETTINGS) {
    const v = c.runtime?.[word]
    const say = (ms: number) => (word !== 'pause' ? tr('ho.rtStops', { n: ms / 1000 }) : ms ? tr('ho.rtPauseOn', { n: ms / 1000 }) : tr('ho.rtPauseOff'))
    if (v) runtime.push(labelled(RT_LABEL[word], tr('ho.rtOwn', { v: say(v.now), o: say(v.own) })))
  }
  if (frames) runtime.push(labelled('rtFrames', tr('ho.rtOwn', { v: size(frames.now), o: size(frames.own) })))

  // <install>: what the installer printed, for a mark on packages that would not install
  const install = c.marks.flatMap((m) => m.install ?? []).map(escapeTags)

  // <images>: the pictures of the marks the words do not name (a named one has its picture where it
  // is said): how the agent reads it (the daemon fills in the handoff's id) and what it shows
  const images = c.marks.filter((m) => !named.has(m.n)).map((m) => `${tok(m.n)}: ${pic(m.n)} - ${picWhat(m.target, tr)}`)

  // <verify>: the calls that check it - each box on a frame read
  const verify: string[] = []
  for (const m of c.marks) if (m.target.kind === 'frame' && !m.target.at && !m.target.whole) verify.push(`get_frame("${m.target.frame}", box=${px(m.target.box)})`)

  const out = [
    open('handoff', [
      ['scenario', c.scenario.id],
      ['at', now.toISOString().slice(0, 19)],
    ]),
    '<context>',
    ...section('where', where),
    ...(runtime.length ? section('runtime', runtime, [['note', tr('ho.rtNote')]]) : []),
    ...(c.story?.steps.length ? section('incident', storyLines(c.story.steps, tr), [['id', c.story.id]]) : []),
    ...(install.length ? section('install', install, [['note', tr('ho.installNote')]]) : []),
    ...(images.length ? section('images', images, [['note', tr('ho.imagesNote')]]) : []),
    ...(verify.length ? section('verify', verify) : []),
    '</context>',
    '',
    ...section('author_request', [escapeTags(spoken || tr('ho.blank'))]),
    '',
    ...section('rules', [tr('ho.rule1'), tr('ho.rule2'), tr('ho.rule3'), tr('ho.rule4'), tr('ho.rule5')]),
    '</handoff>',
  ]

  const { said: _said, ...rest } = c
  void _said
  const note = said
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
