// What the health dot and the health row say. Both read the connection store; one tick a second
// keeps every "N s" current while the component that asked is mounted.
//
// The row (yellow) grows only when the author has something to do, and it says what:
//   - the daemon's program is older than the disk: 重新啟動
//   - the viewed run is hosted by another daemon and still on an older scenario version: stop it
//     there, then ▶ starts on the live one
//   - the recorded frames fill the disk (under 10 % free) or near the storage limit (90 % of it): 整理
//     opens Settings > Advanced
//   - the connection is lost
// A run that ended on an older version, or one this daemon still runs and swaps at its next safe
// point, needs nothing from the author: no row, and the dot stays calm (the dot's tip, and the
// version chip's, say it). The yellow rows can be folded into the dot (`fold`); the dot stays
// yellow and opens the row again (`unfold`). A lost connection cannot be folded.
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { formatDuration } from '../domain/timelineBands'
import { NOT_HERE } from '../domain/statusWords'
import { useConnection } from '../stores/connection'
import { gb, useFrameKeep } from '../stores/frameKeep'
import { HOSTED, useRun } from '../stores/run'
import { useVersions } from '../stores/versions'

/** what the row is about: a lost connection, an older program than the disk, another daemon's older
 * run, the frames filling the disk or near the storage limit */
export type HealthKind = 'off' | 'prog' | 'oth' | 'disk'

export function useHealth() {
  const { t, locale } = useI18n()
  const conn = useConnection()
  const run = useRun()
  const versions = useVersions()
  const keep = useFrameKeep()

  const now = ref(Date.now())
  let timer: ReturnType<typeof setInterval> | undefined
  onMounted(() => { timer = setInterval(() => { now.value = Date.now() }, 1000) })
  onBeforeUnmount(() => clearInterval(timer))

  const secondsSince = (at: number) => Math.max(0, Math.floor((now.value - at) / 1000))
  const offline = computed(() => conn.state === 'offline')
  // How long since the last frame: only while the viewed run is hosted and running (a stopped or
  // held run is not expected to send any); past 10 s of silence the dot turns amber.
  const going = computed(() => { const r = run.doc?.run; return !!r?.kind && r.status === 'running' })
  const ageMs = computed(() => (going.value && conn.lastStepAt != null ? Math.max(0, now.value - conn.lastStepAt) : null))
  const age = computed(() => (ageMs.value == null ? null : formatDuration(ageMs.value)))
  const silent = computed(() => ageMs.value != null && ageMs.value > 10_000)
  // The viewed run on an older version than the live one (it started before a go-live). A rollback
  // shows as the version it repeats, so a run on that version is not on an old one.
  const shown = (n: number) => versions.history.find((x) => x.n === n)?.same_as ?? n
  const old = computed(() => {
    const ran = run.doc?.run?.steps.at(-1)?.version ?? null
    const live = versions.live ?? run.doc?.versions.live ?? null
    if (ran == null || live == null) return null
    const a = shown(ran)
    return a === live ? null : { a, b: live }
  })
  /** which daemon has the viewed run: this one (it swaps at its next safe point), another one (it
   * stays on its version until it is started again), or none (a finished run, history) */
  const host = computed<'here' | 'other' | 'none'>(() => {
    const r = run.doc?.run
    if (!r) return 'none'
    if (r.status != null && HOSTED.includes(r.status)) return 'here'
    return r.status == null && r.reason === NOT_HERE ? 'other' : 'none'
  })

  /** the case the author could act on, whether or not its row is folded away */
  const caseNow = computed<'prog' | 'oth' | 'disk' | ''>(() =>
    conn.mismatch ? 'prog' : old.value && host.value === 'other' ? 'oth' : keep.warn ? 'disk' : '')
  const runId = computed(() => run.doc?.run?.id ?? '')
  const folded = computed(() =>
    caseNow.value === 'prog' ? conn.foldedProg === conn.disk
      : caseNow.value === 'oth' ? conn.foldedOth.includes(runId.value)
        : caseNow.value === 'disk' ? keep.folded : false)
  function fold(): void {
    if (caseNow.value === 'prog') conn.foldedProg = conn.disk
    else if (caseNow.value === 'disk') keep.folded = true
    else if (caseNow.value === 'oth' && !conn.foldedOth.includes(runId.value)) conn.foldedOth = [...conn.foldedOth, runId.value]
  }
  function unfold(): void {
    if (caseNow.value === 'prog') conn.foldedProg = null
    else if (caseNow.value === 'disk') keep.folded = false
    else if (caseNow.value === 'oth') conn.foldedOth = conn.foldedOth.filter((x) => x !== runId.value)
  }

  /** the bottom row shows: a lost connection, or a case the author has not folded away */
  const showing = computed<HealthKind | ''>(() => (offline.value ? 'off' : caseNow.value && !folded.value ? caseNow.value : ''))
  const full = computed(() => showing.value !== '')
  // While the row shrinks back into the dot it keeps its last kind and words: what is true now
  // (all well, or folded) has no sentence of its own.
  let lastKind: HealthKind = 'off'
  const kind = computed(() => (showing.value ? (lastKind = showing.value) : lastKind))
  const lastTime = computed(() =>
    conn.lastUpdateAt == null ? t('health.never') : new Date(conn.lastUpdateAt).toLocaleTimeString(locale.value, { hour12: false }))

  /** what a case says, in full and in the short form a narrow panel shows (the full one is its tip) */
  function words(k: HealthKind): { full: string; short: string } {
    if (k === 'off') return { full: t('health.bannerOffline', { time: lastTime.value, n: (conn.lastUpdateAt == null ? 0 : secondsSince(conn.lastUpdateAt)) }), short: '' }
    if (k === 'prog') {
      const v = { daemon: conn.versions.daemon, disk: conn.versions.disk }
      return { full: t('health.bannerProg', v), short: t('health.bannerProgShort', v) }
    }
    if (k === 'disk') {
      const v = { g: gb(keep.usage?.used ?? 0), p: keep.freePct }
      return { full: t(keep.diskLow ? 'health.bannerDisk' : 'health.bannerLimit', v), short: t('health.bannerDiskShort', v) }
    }
    return { full: t('health.bannerOther', old.value ?? {}), short: t('health.bannerOtherShort', old.value ?? {}) }
  }
  let lastWords = { full: '', short: '' }
  const banner = computed(() => {
    if (showing.value) lastWords = words(showing.value)
    return lastWords
  })

  const tip = computed(() => {
    const v = conn.versions
    const lines = [
      (offline.value ? t('health.offlineTip') : conn.state === 'online' ? t('health.ok') : t('health.connecting')) + (age.value != null && !offline.value ? ` · ${t('health.age', { a: age.value })}` : ''),
      t('health.versions', { daemon: v.daemon ?? '-', disk: v.disk ?? '-', scenario: v.scenario ?? '-' }),
      t('health.last', { time: lastTime.value }) + (age.value == null && !offline.value ? ` · ${t('health.noLive')}` : ''),
    ]
    // a run that is over: nothing to do about it, but ▶ will not use its version
    if (old.value && host.value === 'none') lines.push(t('health.oldRun', old.value))
    // the row is folded: its sentence is here, and the way to open it again
    if (folded.value && caseNow.value) lines.push(words(caseNow.value).full,
      t(caseNow.value === 'prog' ? 'health.reopenRestart' : caseNow.value === 'disk' ? 'health.reopenDisk' : 'health.reopen'))
    return lines.join('\n')
  })
  // One stable announcement per state change; the ticking text is never in a live region.
  const announce = computed(() => (offline.value ? t('health.announceOffline') : showing.value ? words(showing.value).full : ''))
  const tone = computed(() => (offline.value ? 'off' : caseNow.value || silent.value ? 'warn' : conn.state === 'connecting' ? 'wait' : 'ok'))

  return { offline, full, kind, folded, fold, unfold, age, banner, tip, announce, tone }
}
