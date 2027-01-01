// The panel's calls to the daemon's JSON API (src/playlikeme/daemon/api.py). The session cookie
// set by `/?token=` rides on every call (`credentials: 'same-origin'`).
import type {
  ChangeLang, ChromePort, ChromePortFound, DraftChanges, DraftSummary, FrameSettings, FrameSettingsSaved, FrameUsage, GoLiveBody, HandoffAnswer, HandoffBody, Health, InboxItem, InboxList, Incident, Launched, LaunchChoice, LaunchPlan, RunSettings, RunSettingsPlan,
  LiveState, OddAnswer, Overview, RestartAnswer, ReturnBody, ScenarioCode, ScenarioStatus, StartRunBody, StateFrames, StepsAnswer, Target, TemplateMark, UiRule, UiRun, VersionEntry,
} from './contract'
import { currentLocale } from '../i18n'
import { parseOdd, parseOverview, parseSteps, parseUiRun } from './parse'

export class ApiError extends Error {
  readonly status: number
  /** what the daemon says went wrong, for the few errors a panel words itself; null for the rest */
  readonly code: string | null
  /** the scenario in the way, where one is */
  readonly scenario: string | null
  /** the whole answer, for what else it says (why the packages of a scenario did not install) */
  readonly data: Record<string, unknown>
  constructor(status: number, message: string, code: string | null = null, scenario: string | null = null, data: Record<string, unknown> = {}) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.scenario = scenario
    this.data = data
  }
}

export const frameUrl = (ref: string, max?: number): string =>
  '/frames/' + ref + (max ? `?max=${max}` : '')

/** What run `run` sees now, from the engine's memory. Null: none this time (not yet, or no answer).
 * 'gone': the engine has none of this run (it ended, or the engine is an older one). */
/** an answer that does not come is given up, so the next step's picture is asked */
const LIVE_MS = 5000
export async function liveFrame(run: string, max?: number): Promise<Blob | 'gone' | null> {
  try {
    const r = await fetch(frameUrl(`live/${run}`, max), { credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(LIVE_MS) })
    if (r.status === 400 || r.status === 404) return 'gone'
    return r.status === 200 ? await r.blob() : null
  } catch {
    return null
  }
}

async function call<T>(method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown): Promise<T> {
  const init: RequestInit = { method, credentials: 'same-origin' }
  if (body !== undefined) {
    init.headers = { 'Content-Type': 'application/json' }
    init.body = JSON.stringify(body)
  }
  const res = await fetch(url, init)
  const text = await res.text()
  let data: unknown
  try { data = text ? JSON.parse(text) : null } catch { data = undefined }
  if (!res.ok) {
    const said = (data !== null && typeof data === 'object' ? data : {}) as Record<string, unknown>
    const { error: message, code, scenario } = said
    const text = (x: unknown) => (typeof x === 'string' ? x : null)
    throw new ApiError(res.status, text(message) ?? `${res.status} ${res.statusText}`.trim(), text(code), text(scenario), said)
  }
  return data as T
}

const get = <T>(url: string) => call<T>('GET', url)
const put = <T>(url: string, body: unknown) => call<T>('PUT', url, body)
const post = <T>(url: string, body: unknown = {}) => call<T>('POST', url, body)
const enc = encodeURIComponent
const scn = (id: string) => `/api/scenarios/${enc(id)}`

export const api = {
  /** One run of a scenario in the contract's shape; `run` is an id or `latest`. Of a run much longer
   * than `rangeMs`, only the newest `rangeMs`. */
  async uiRun(scenario: string, run: string | undefined, rangeMs: number): Promise<UiRun> {
    const q = new URLSearchParams({ scenario })
    if (run) q.set('run', run)
    q.set('range_ms', String(rangeMs))
    return parseUiRun(await get(`/api/ui/run?${q}`))
  },
  /** A stretch of a run: between two wall-clock times, or `range_ms` round a step. */
  async uiSteps(scenario: string, run: string, of: { from: number; to: number } | { seq: number; range_ms: number }): Promise<StepsAnswer> {
    const q = new URLSearchParams({ scenario, run })
    for (const [k, v] of Object.entries(of)) q.set(k, String(Math.round(v)))
    return parseSteps(await get(`/api/ui/steps?${q}`))
  },
  /** The whole run at a glance, one count per `bucketMs`; one begins at `midnight`. */
  async uiOverview(scenario: string, run: string, bucketMs: number, midnight: number): Promise<Overview> {
    return parseOverview(await get(`/api/ui/overview?${new URLSearchParams({ scenario, run, bucket_ms: String(bucketMs), midnight: String(midnight) })}`))
  },
  /** The newest `limit` steps with a warning or an error, before number `before` (the answer's `next`). */
  async uiOdd(scenario: string, run: string, limit: number, before: number | null): Promise<OddAnswer> {
    const q = new URLSearchParams({ scenario, run, odd: '1', limit: String(limit) })
    if (before !== null) q.set('before', String(before))
    return parseOdd(await get(`/api/ui/notable?${q}`))
  },
  status: () => get<ScenarioStatus[]>('/api/status'),
  /** a new scenario with nothing in it yet */
  createScenario: (name: string) => post<{ id: string }>('/api/scenarios', { name }),
  /** clone the scenario at a git address: answers once it is whole */
  installScenario: (address: string) => post<{ id: string }>('/api/scenarios/install', { address }),
  /** end the install of `address`; the install's own answer then says `cancelled` */
  cancelInstall: (address: string) => post<{ ok: true }>('/api/scenarios/install/cancel', { address }),
  /** show the scenarios folder in this computer's file manager */
  openScenarios: () => post<{ ok: true }>('/api/scenarios/open'),
  /** read the folder again: the list comes over the socket */
  rereadScenarios: () => post<{ ok: true }>('/api/scenarios/reread'),
  /** `bin` false: it was deleted for good, its disk has no recycle bin (an older daemon leaves it out) */
  /** `forGood`: the author was asked, so on a disk with no recycle bin it may go for good */
  deleteScenario: (id: string, forGood = false) =>
    post<{ ok: true; bin?: boolean }>(`${scn(id)}/delete`, forGood ? { forGood: true } : {}),
  /** bring a deleted one back, before it goes to the recycle bin */
  undeleteScenario: (id: string) => post<{ ok: true }>(`${scn(id)}/undelete`),
  /** Trust a scenario from somewhere else: answers once the packages its own nodes need are in, and
   * joins an install already going. 409 `cancelled`; 502 `packages`, with why and the output. */
  trust: (id: string) => put<{ ok: true }>(`${scn(id)}/trust`, { trusted: true }),
  /** end the install of `id`'s packages; the trust call's own answer then says `cancelled` */
  cancelTrust: (id: string) => post<{ ok: true }>(`${scn(id)}/trust/cancel`),
  /** the scenario's own files and where each of its nodes is in them; `ref`: `live`, `v3` or `draft/2` */
  scenarioCode: (id: string, ref: string) => get<ScenarioCode>(`${scn(id)}/code?${new URLSearchParams({ ref })}`),
  /** The engine's decision record of one step, for steps whose `rules` the document left null. */
  async step(run: string, seq: number): Promise<UiRule[]> {
    return (await get<{ rules: UiRule[] }>(`/api/runs/${enc(run)}/steps/${seq}`)).rules
  },
  stateFrames: (id: string) => get<StateFrames>(`${scn(id)}/state-frames`),
  incident: (id: string) => get<Incident>(`/api/incidents/${enc(id)}`),
  /** every version of the scenario, oldest first (the run document's `versions.history`) */
  versions: (id: string) => get<VersionEntry[]>(`${scn(id)}/versions`),
  drafts: (id: string) => get<DraftSummary[]>(`${scn(id)}/drafts`),
  /** what draft `n` changes, worded in the panel's current language unless `lang` is given */
  draftChanges: (id: string, n: number, lang: ChangeLang = currentLocale()) =>
    get<DraftChanges>(`${scn(id)}/drafts/${n}/changes?lang=${lang}`),
  goLive: (id: string, body: GoLiveBody) => post<LiveState>(`${scn(id)}/go-live`, body),
  /** `note` is required by the daemon. */
  reject: (id: string, n: number, note: string, sent: ReturnBody = {}) =>
    post<{ ok: true }>(`${scn(id)}/drafts/${n}/reject`, { note, ...sent }),
  /** replay the kept frames against draft `n` (only recorded frames: the game is never touched) */
  verify: (id: string, n: number) => post<unknown>(`${scn(id)}/drafts/${n}/verify`),
  restore: (id: string, n: number) => post<{ ok: true }>(`${scn(id)}/drafts/${n}/restore`),
  /** delete an archived draft for good: its branch and trial results */
  deleteDraft: (id: string, n: number) => post<{ ok: true }>(`${scn(id)}/drafts/${n}/delete`),
  pin: (id: string, version: number) => post<LiveState>(`${scn(id)}/pin`, { version }),
  unpin: (id: string) => post<LiveState>(`${scn(id)}/unpin`),
  targets: () => get<Target[]>('/api/targets'),
  /** the port the tab list and new runs use (the debug Chrome is always on this machine) */
  chromePort: () => get<ChromePort>('/api/chrome-port'),
  /** use this port if a debug Chrome answers there, and remember it; 503 when none does */
  setChromePort: (port: number) => put<ChromePortFound>('/api/chrome-port', { port }),
  /** what a launch would open for this scenario (its page, or a blank tab; the page area) */
  launchPlan: (id: string) => get<LaunchPlan>(`${scn(id)}/launch`),
  /** open another page or size on this computer (kept in the workspace, never in the scenario) */
  setLaunchPlan: (id: string, body: LaunchChoice) => put<LaunchPlan>(`${scn(id)}/launch`, body),
  /** how long the next run waits, and the scenario's own values */
  runSettings: (id: string) => get<RunSettingsPlan>(`${scn(id)}/run-settings`),
  /** set any of them on this computer (kept in the workspace, never in the scenario) */
  setRunSettings: (id: string, body: { [K in keyof RunSettings]?: number | null }) => put<RunSettingsPlan>(`${scn(id)}/run-settings`, body),
  /** open the scenario's page in the debug Chrome on `port`, starting Chrome when none is there: the
   * port it ended on is now in use and remembered. Starts no run. */
  launch: (scenario: string, port: number) => post<Launched>('/api/launch', { scenario, port }),
  startRun: (body: StartRunBody) => post<{ run: string }>('/api/runs', body),
  stop: (run: string) => post<{ ok: true }>(`/api/runs/${enc(run)}/stop`),
  hold: (run: string) => post<{ ok: true }>(`/api/runs/${enc(run)}/hold`),
  resume: (run: string) => post<{ ok: true }>(`/api/runs/${enc(run)}/resume`),
  handoff: (body: HandoffBody) => post<HandoffAnswer>('/api/handoffs', body),
  withdrawHandoff: (id: number) => post<{ ok: true }>(`/api/handoffs/${id}/withdraw`),
  /** the agent's inbox: waiting items first, then newest first; reading it marks nothing read */
  inbox: () => get<InboxList>('/api/inbox'),
  inboxItem: (id: number) => get<InboxItem>(`/api/inbox/${id}`),
  /** mark `n`'s own picture in item `id` */
  inboxPic: (id: number, n: number) => `/api/inbox/${id}/pics/${n}`,
  /** the same picture as a data URL (a rewrite sends it again), or null when it cannot be read */
  inboxPicData: async (id: number, n: number): Promise<string | null> => {
    try {
      const res = await fetch(`/api/inbox/${id}/pics/${n}`, { credentials: 'same-origin' })
      if (!res.ok) return null
      const blob = await res.blob()
      return await new Promise<string | null>((done) => {
        const r = new FileReader()
        r.onload = () => done(typeof r.result === 'string' ? r.result : null)
        r.onerror = () => done(null)
        r.readAsDataURL(blob)
      })
    } catch {
      return null
    }
  },
  /** 撤回: a waiting item withdrawn (a replacing one gives its original back); 409 `not_waiting` */
  withdrawItem: (id: number) => post<{ ok: true }>(`/api/inbox/${id}/withdraw`),
  /** 復原: a withdrawn item back as it was */
  unwithdrawItem: (id: number) => post<{ ok: true }>(`/api/inbox/${id}/unwithdraw`),
  /** the send toast's 復原: the new item withdrawn, a replaced original back */
  undoSend: (id: number) => post<{ ok: true }>(`/api/inbox/${id}/undo`),
  /** run frames an unsent draft references: the daemon keeps them as long as their run */
  keepFrames: (refs: string[]) => post<{ kept: number }>('/api/frames/keep', { refs }),
  /** what is kept of the recorded frames (Settings > Advanced) */
  frameSettings: () => get<FrameSettings>('/api/settings/frames'),
  /** change any of them; the whole settings back, and how many inbox items that cleared. Out of range: 400, code `range` */
  setFrameSettings: (changes: Partial<FrameSettings>) => put<FrameSettingsSaved>('/api/settings/frames', changes),
  frameUsage: () => get<FrameUsage>('/api/frames/usage'),
  /** delete every ordinary frame of every run now: the bytes freed */
  clearFrames: () => post<{ freed: number }>('/api/frames/clear'),
  /** a template's marks, archived ones too */
  marks: (id: string, template: string) => get<TemplateMark[]>(`${scn(id)}/marks/${template.split('/').map(enc).join('/')}`),
  /** relabel a mark, or archive it / take it back */
  changeMark: (id: string, template: string, mark: string, change: { label?: TemplateMark['label']; archived?: boolean }) =>
    put<{ ok: true }>(`${scn(id)}/marks`, { template, mark, ...change }),
  /** delete an archived mark for good, with its frame */
  deleteMark: (id: string, template: string, mark: string) => post<{ ok: true }>(`${scn(id)}/marks/delete`, { template, mark }),
  health: () => get<Health>('/api/health'),
  /** restart the daemon on the version on disk; it answers at once and the socket then drops and returns */
  restart: () => post<RestartAnswer>('/api/restart'),
}
