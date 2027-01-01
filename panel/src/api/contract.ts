// The UI data contract (docs/ui-data-contract.md) as types: one field per row of its table.
// A `null` that the contract calls a gap is typed `null`, not `T | null`.

export type MemoryName = {
  key: string
  name: string
  kind: 'counter' | 'flag' | 'collection'
  default: number
  display: null
}

export interface UiNode {
  node: string
  params: Record<string, unknown>
  template: string | null
  as: string | null
  irreversible: boolean
}

export interface UiExpect {
  state: string
  timeout_ms: number
  on_timeout: 'pause' | 'continue'
}

export interface UiEvent {
  id: string
  title: null
  type: 'screen' | 'trigger'
  operator: 'and' | 'or'
  enabled: boolean
  cooldown_ms: number
  conditions: UiNode[]
  actions: UiNode[]
  expect: UiExpect | null
}

export interface UiState {
  id: string
  title: null
  sketch: null
  identify: UiNode[]
  perceive: UiNode[]
  events: UiEvent[]
}

export interface UiScenario {
  id: string
  name: string
  ref: string
  version: number | null
  viewport: [number, number]
  states: UiState[]
  global_events: UiEvent[]
  on_unknown: UiEvent[]
  edges: { from: string; event: string; to: string }[]
  counters: { name: string; default: number }[]
  flags: { name: string; default: boolean }[]
  collections: { name: string }[]
}

export type StepStatus = 'running' | 'expecting' | 'paused' | 'yielded' | 'held' | 'stopped'
export type RunStatus = 'running' | 'held' | 'yielded' | 'paused' | 'stopped' | 'error'
export type Check = 'true' | 'false' | 'unknown' | 'not_reached'
export type Outcome = 'fired' | 'blocked' | 'not_reached' | 'cooling' | 'disabled' | 'error'

export interface UiCondition {
  index: number
  node: string
  as: string | null
  check: Check
  value: string | null
  score: number | null
  bar: number | null
  region: [number, number, number, number] | null
}

export interface UiRule {
  event_id: string
  kind: 'screen' | 'trigger'
  outcome: Outcome
  blocker: number | null
  conditions: UiCondition[]
}

/** One input a step sent, in frame pixels: `to` is a drag's end, `notches` a wheel's (positive
 * scrolls down), `key` a key press's. `index`: the action's place in its event. */
export interface UiAct {
  event: string
  index: number
  kind: 'click' | 'drag' | 'wheel' | 'key'
  at?: [number, number]
  to?: [number, number]
  notches?: number
  key?: string
}

export interface UiStep {
  seq: number
  t_ms: number
  /** its wall-clock time, ms since 1970 */
  at: number
  state: string | null
  fired: string[]
  refused: [string, string][]
  status: StepStatus
  /** `reason` is English; `reasons` is it in every panel language (left out by a daemon that logged
   * the step before it kept the sentence's key) */
  pause: { kind: string; reason: string; reasons?: Record<string, string> | null } | null
  frame: string | null
  /** the run was held or stopped here: what it saw last. No step's own frame, so only the run's own
   * view shows it (left out by an older daemon) */
  held?: string | null
  /** every input it sent, in order; null (or left out): a run from before they were recorded */
  acts?: UiAct[] | null
  /** Observe: every input it would have sent; null (or left out): a run that acts, or an older one */
  would?: UiAct[] | null
  /** Observe: the events that would have fired; left out by an older daemon */
  matched?: string[]
  swapped: boolean
  version: number | null
  /** null on uneventful steps: `api.step(run, seq)` serves the record on demand. */
  rules: UiRule[] | null
  memory: Record<string, number>
  reads: null
  identify: null
  lookalikes: null
}

/** `[first step, last step, state]` over positions in `run.steps`, inclusive. `true`: the frame is
 * kept; `false`: it was cleared; `null`: the step never had a frame. */
export type FrameRange = [number, number, boolean | null]

export interface UiIncident {
  id: string
  seq: number
  kind: string
  reason: string
  mode: string | null
  recovered: boolean
  at: number | null
  /** the last state recognised before it */
  near: string | null
  /** the step the run went on with, or null while it has not */
  back: number | null
}

/** The part of the run `steps` holds, by wall-clock time. */
export interface Stretch {
  from: number | null
  to: number | null
  whole: boolean
}

/** What the run had done when the first of `steps` began. */
export interface Before {
  dwell_ms: Record<string, number>
  unknown_ms: number
  waiting_ms: number
  /** a state, an event, the times it fired there */
  fired: Record<string, Record<string, number>>
}

/** `GET /api/ui/steps`: another stretch of the run. `stretch` null: it took no step since. */
export interface StepsAnswer {
  stretch: Stretch | null
  before: Before | null
  steps: UiStep[]
  frame_ranges: FrameRange[]
  /** asked for what came after a step: that was too far back, and this is the newest stretch */
  more: boolean
  steps_total: number
  wall_end: number
  /** the storage limit deleted some of the run's frames (an older daemon leaves it out) */
  limit_cut?: boolean
}

/** `GET /api/ui/notable?odd=1`: steps with a warning or an error, without rules. `next`: ask with it
 * for the page before; null at the run's first. */
export interface OddAnswer {
  steps: UiStep[]
  next: number | null
}

export interface OverviewBucket {
  t: number
  steps: number
  acts: number
  refused: number
  warns: number
  errors: number
  shed: number
}

/** `GET /api/ui/overview`: the whole run at a glance. */
export interface Overview {
  buckets: OverviewBucket[]
  events: { seq: number; at: number; level: 'warn' | 'error'; kind: string; back: number | null }[]
}

export interface UiRunInfo {
  id: string
  scenario: string
  kind: 'replay' | 'live' | null
  mode: 'observe' | 'safe' | 'live' | null
  /** the size of the run's frames (an older daemon leaves it out: the scenario's) */
  viewport?: [number, number]
  clock: 'synthetic' | 'engine' | null
  /** wall-clock times, ms since 1970, of the first and the last step (`estimated`: worked out for a
   * run from a version that recorded none) */
  wall_start: number | null
  wall_end: number | null
  wall_estimated: boolean
  /** steps the run has taken, also those only counted */
  steps_total: number
  stretch: Stretch
  before: Before
  /** over the whole run: a state, the next state recognised, how often */
  moves: Record<string, Record<string, number>>
  /** over the whole run: an event, the other states the run was next recognised in after it fired */
  landed: Record<string, string[]>
  start_ms: number | null
  end_ms: number | null
  duration_ms: number
  status: RunStatus | null
  reason: string | null
  /** `reason` in every panel language while a hosted run waits (yielded, paused) or, in Observe,
   * cannot see the game; null otherwise.
   * An older daemon leaves it out. */
  reasons?: Record<string, string> | null
  frame_ranges: FrameRange[]
  /** the storage limit deleted some of the run's frames: its cleared ranges say so (an older
   * daemon leaves it out) */
  limit_cut?: boolean
  steps: UiStep[]
  dwell_ms: Record<string, number>
  unknown_ms: number
  waiting_ms: number
  incidents: UiIncident[]
}

export interface VersionEntry {
  n: number
  author: { kind: 'author' | 'agent'; name: string }
  reason: string
  draft: number | null
  at: string | null
  /** a rollback: the version it repeats (shown live in its place, never listed); an older daemon
   * leaves it out */
  same_as?: number | null
}

export interface Versions {
  live: number
  going_live: number | null
  pinned: number | null
  pending: number
  /** the live version has not run (there are runs, none of them of it); an older engine leaves it out */
  unrun?: boolean
  history: VersionEntry[]
}

export interface UiRun {
  scenario: UiScenario
  run: UiRunInfo | null
  runs: string[]
  /** run id to the version it ran last; an older engine leaves it out */
  run_versions?: Record<string, number | null>
  versions: Versions
  memory_names: MemoryName[]
}

// -- other routes -------------------------------------------------------------

/** `GET /api/scenarios/{id}/state-frames`: state id to its latest kept frame. */
export type StateFrames = Record<string, { frame: string; run: string; seq: number }>

export interface LiveState {
  live: number
  going_live: number | null
  pinned: number | null
}

export interface ScenarioStatus {
  id: string
  live: LiveState
  run: string | null
  run_status: string | null
  state: string | null
  last_decisions: Record<string, unknown>[]
  summary: Record<string, unknown> | null
  reason: string | null
  /** `reason` in every panel language, as `UiRunInfo.reasons` */
  reasons?: Record<string, string> | null
  /** The attached tab's title for a live run, else null. */
  title: string | null
  /** The hosted run's mode, else null (an older daemon sends none). */
  mode?: RunMode | null
  /** the address an installed scenario came from; null: made here (an older daemon sends none) */
  source?: string | null
  /** false: it came from somewhere else and the person has not trusted it: it does not run at all */
  trusted?: boolean
  /** the live version has files of its own in `nodes/` (an older daemon leaves it out: read as none) */
  code?: boolean
  /** false: the disk its folder is on has no recycle bin, so deleting it cannot be undone (an older
   * daemon leaves it out: read as true) */
  bin?: boolean
}

/** A file of the scenario's own (`GET /api/scenarios/{id}/code`); `text` null: not text, or too big. */
export interface CodeFile {
  path: string
  text: string | null
}
/** where a node of the scenario's own is written: lines count from 1, both ends included */
export interface CodeNode {
  node: string
  file: string
  from: number
  to: number
}
export interface ScenarioCode {
  files: CodeFile[]
  nodes: CodeNode[]
}

/** why the packages of a scenario did not install (`502 packages`, its `why`) */
export interface PackagesWhy {
  kind: 'not_found' | 'offline' | 'other'
  package: string | null
}

export interface Mark {
  frame: string
  box: [number, number, number, number]
  label: string
  template: string
}

/** One mark of a template (docs/ui-data-contract.md, A template's marks): a box the author marked
 * "should match" or "a look-alike" on a frame, kept on this computer only. Every draft is checked
 * against the ones not archived. */
export interface TemplateMark {
  id: string
  label: 'should_match' | 'look_alike'
  /** the mark's own kept frame (`mark/<scenario>/<template>/<frame id>`) and the frame it was marked on */
  frame: string
  origin: string
  box: [number, number, number, number]
  source: string
  /** how it came: a handoff (its id), a draft sent back (its number), or, for an older mark, its source */
  from: { kind: 'handoff' | 'sent_back' | 'author' | 'agent' | 'auto'; handoff: number | null; draft: number | null }
  /** when it was marked (local ISO time) */
  at: string
  /** the live version's score on the box, and the bar of the first match node on the template */
  score: number | null
  bar: number | null
  archived: boolean
  archived_at: string | null
  relabelled_at: string | null
}

export interface DraftSummary {
  n: number
  ref: string
  author: { kind: 'author' | 'agent'; name: string }
  reason: string
  incident: string | null
  base_version: number
  state: 'pending' | 'going_live' | 'live' | 'superseded' | 'rejected'
  verify: Record<string, unknown> | null
  /** once sent back: the author's reason (may be empty) and when (`at` is missing on older drafts) */
  reject: { note?: string; at?: string } | null
  /** in the archive: sent back, or replaced by a newer draft while it waited (an older engine sends none) */
  archived?: boolean
  /** when it went to the archive; null on drafts sent back before the archive existed */
  archived_at?: string | null
  /** the newer draft that replaced it */
  replaced_by?: number | null
}

export type ChangeLang = 'en' | 'zh-TW' | 'zh-CN' | 'ja' | 'ko'

export type ChangeHit =
  | { frame: string; run: string; seq: number }
  | { frame: string; incident: string; seq: number }

/** a node that reads a changed template file */
export interface ChangeUse {
  path: string
  lane: 'state' | 'global' | 'unknown'
  state: string | null
  event: string | null
  node: { list: string; index: number; type: string; as: string | null } | null
}

export interface DraftChange {
  n: number
  kind: 'changed' | 'new' | 'removed'
  /** `code`: a file of the scenario's own under `nodes/`, its text in `raw` */
  scope: 'scenario' | 'state' | 'event' | 'node' | 'template' | 'code'
  lane: 'state' | 'global' | 'unknown' | null
  state: string | null
  event: string | null
  node: { list: string; index: number; type: string; as: string | null } | null
  path: string
  place: string
  fields: { name: string; label: string; before: unknown; after: unknown }[]
  before?: unknown
  after?: unknown
  summary: { key: string; args: Record<string, unknown>; text: string; consequence: string | null }
  raw: { path: string; lines: [' ' | '-' | '+', string][]; truncated: boolean }
  /** the template files a node reads that also changed */
  files: { path: string; kind: 'changed' | 'new' | 'removed' }[]
  /** a template change: the nodes that read the file; a code change: the nodes it makes */
  uses: ChangeUse[]
  glyph: string
  /** null: never verified; []: none differ. */
  hits: ChangeHit[] | null
}

export interface DraftChanges {
  draft: number
  ref: string
  author: { kind: 'author' | 'agent'; name: string }
  state: string
  title: string
  why: string | null
  /** what it is compared with: the live version, or for a conflict the version it was made from */
  against: { ref: string; version: number }
  base_version: number
  /** made from an older version than live: it is shown on top of the live one, as it goes live */
  stale: boolean
  /** it changes what a newer version changed too, so it cannot go live; null: it can */
  conflict: { files: string[]; text: string } | null
  places: string[]
  verify: { checked: number; identified: number; changed: number; proven: boolean; why_not: string | null } | null
  unattributed: ChangeHit[]
  changes: DraftChange[]
}

/** one step of an incident's story, as the run recorded it: from the last recognised step to the
 * incident's. A run logged before these were recorded has null for each it lacks. */
export interface IncidentStep {
  seq: number
  /** what the run recognised the screen as; null: nothing */
  state: string | null
  /** the state the screen came closest to, its score and the bar it had to pass */
  closest: { state: string; score: number; bar: number } | null
  /** the first event fired there; null: none */
  action: string | null
  /** where it clicked, frame pixels */
  click: [number, number] | null
  /** the frame is not the previous step's; null: not recorded */
  changed: boolean | null
  /** the step's kept frame (a frame ref); null: none */
  frame: string | null
  /** the start kept no frame of its own: the earlier step (same state) whose frame stands in */
  frame_from?: number | null
}

export interface Incident {
  id: string
  kind: string
  reason: string
  state: string | null
  expected: string | null
  frames: string[]
  frames_after: string[]
  evidence: Record<string, unknown>[]
  trace: Record<string, unknown>[]
  scenario_version: string
  version: number | null
  nodes: Record<string, string>
  feedback: Record<string, unknown>[]
  mode: string | null
  /** the steps from the last recognised screen to the incident (left out by an older daemon) */
  story?: IncidentStep[]
}

export interface Target {
  id: string
  title: string
  url: string
}

/** the debug Chrome's port in use (always on this machine), and whether the workspace remembers it */
export interface ChromePort {
  port: number
  remembered: boolean
}
/** a port that has a debug Chrome: it is now in use and remembered, and these are its tabs */
export interface ChromePortFound extends ChromePort {
  targets: Target[]
}

/** `GET /api/scenarios/{id}/launch`: what a launch opens, from the version a run would use, defaults
 * filled in. `url` is null for a blank tab; `window` is the PAGE area in CSS px. */
export interface LaunchPlan {
  kind: 'chrome'
  url: string | null
  window: [number, number]
  /** what the scenario declares; `url` and `window` above differ where this computer opens another */
  default: { url: string | null; window: [number, number] }
}
/** `PUT /api/scenarios/{id}/launch`: what this computer opens instead; a part left out stays, null goes
 * back to the default */
export interface LaunchChoice {
  url?: string | null
  window?: [number, number] | null
}
/** the run settings this computer may set above the scenario's, in ms; `resume_after_idle_ms` 0: the run
 * never gives way to the person at the computer */
export interface RunSettings {
  resume_after_idle_ms: number
  frame_stall_ms: number
  unknown_grace_ms: number
}
/** `GET /api/scenarios/{id}/run-settings`: what the next run uses; `default` is the scenario's own (the
 * live version's). `PUT` takes any of them, null for the scenario's own again. */
export interface RunSettingsPlan extends RunSettings {
  default: RunSettings
}
/** `POST /api/launch`: the debug Chrome is open on `port` (the one asked for, or the one the profile
 * was already open on), and `tab` is the tab it opened */
export interface Launched extends ChromePortFound {
  tab: string
}
/** why a launch failed, which the panel words in its own language (`ApiError.code`); anything else
 * is shown as the daemon's sentence */
export type LaunchCode = 'bad_port' | 'no_chrome' | 'port_busy' | 'profile_open' | 'timeout' | 'launching'

export type RunMode = 'observe' | 'safe' | 'live'

export interface StartRunBody {
  scenario: string
  target: string
  mode: RunMode
}

export interface HandoffBody {
  note: string
  incident?: string
  scenario?: string
  marks?: Mark[]
  context?: Record<string, unknown>
  prompt?: string
  /** each mark's own picture: its number and the base64 of a PNG (8 MB at most each) */
  pictures?: { n: number; png: string }[]
  /** sent from 重新編寫: the inbox item rewritten (a waiting one is replaced, any other followed) */
  rewrites?: number
}

/** what goes with a draft sent back, as with a handoff: the composer's text, context and pictures */
export type ReturnBody = Pick<HandoffBody, 'marks' | 'context' | 'prompt' | 'pictures'>

/** `POST /api/handoffs`: the new item, and the waiting item it replaced, if any */
export interface HandoffAnswer {
  id: number
  replaces?: number
}

/** where an inbox item is: `new` and `read` still wait for the agent */
export type InboxState = 'new' | 'read' | 'drafted' | 'ended' | 'withdrawn'
export type InboxKind = 'handoff' | 'returned'

/** one item of the agent's inbox (docs/ui-data-contract.md, The agent's inbox) */
export interface InboxItem {
  id: number
  kind: InboxKind
  state: InboxState
  /** when it was handed over (local time, seconds) */
  added: string
  scenario: string | null
  incident: string | null
  /** a returned item's draft number */
  returned: number | null
  /** a handoff's words, or a returned draft's reason ('' when none) */
  note: string
  marks: Mark[]
  /** what the composer sent with it: its `marks` carry each mark's target */
  context: Record<string, unknown> | null
  /** the mark numbers whose own picture came with it */
  pics: number[]
  /** a drafted item's draft (`draft/<n>`), its scenario, and whether that draft is still kept */
  made: string | null
  made_in: string | null
  made_kept: boolean
  replaces: number | null
  follows: number | null
  replaced_by: number | null
}

/** `GET /api/inbox` */
export interface InboxList {
  items: InboxItem[]
  waiting: number
  unread: number
  /** a mailbox (`/plm-inbox watch`) is listening */
  listening: boolean
}

/** the `inbox` socket item, and the snapshot's `inbox` */
export interface InboxEvent {
  waiting: number
  unread: number
  new?: number | null
  listening: boolean
}

export interface GoLiveBody {
  ref: string
}

/** `GET /api/health`: `disk_version` is null when the source cannot be read. */
export interface Health {
  version: string
  disk_version: string | null
}

/** `POST /api/restart` (202): the daemon is restarting on the version now on disk. */
export interface RestartAnswer {
  restarting: true
  version: string | null
}

/** `GET /api/settings/frames`: what is kept of the recorded frames, for the whole workspace */
export interface FrameSettings {
  keep_by: 'time' | 'count'
  /** 1-120 */
  keep_minutes: number
  /** 50-5000 */
  keep_count: number
  /** 1-500 GB; null: no limit */
  limit_gb: number | null
  /** 5-100 */
  per_screen: number
  /** 1-20 */
  runs_keep: number
  /** 1-90 days: the agent's inbox keeps an item this long after it was dealt with (waiting ones always stay) */
  inbox_keep_days: number
}
/** what `PUT /api/settings/frames` answers: the settings, and how many inbox items the change
 * cleared (an older engine leaves it out) */
export interface FrameSettingsSaved extends FrameSettings {
  inbox_cleared?: number
}

/** `GET /api/frames/usage` and the `frames.usage` socket item: bytes, and frames saved a second */
export interface FrameUsage {
  used: number
  /** of `used`, pinned or held: never cleared */
  protected: number
  free: number
  total: number
  rate: number
}
