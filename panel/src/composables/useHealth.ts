// What the health dot and the health row say. Both read the connection store; one tick a second
// keeps every "N s" current while the component that asked is mounted.
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { formatDuration } from '../domain/timelineBands'
import { useConnection } from '../stores/connection'
import { useRun } from '../stores/run'
import { useVersions } from '../stores/versions'

export function useHealth() {
  const { t, locale } = useI18n()
  const conn = useConnection()
  const run = useRun()
  const versions = useVersions()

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
  // The run on an older version than the live one (it started before a go-live). A rollback shows
  // as the version it repeats, so a run on that version is not on an old one.
  const shown = (n: number) => versions.history.find((x) => x.n === n)?.same_as ?? n
  const old = computed(() => {
    const ran = run.doc?.run?.steps.at(-1)?.version ?? null
    const live = versions.live ?? run.doc?.versions.live ?? null
    if (ran == null || live == null) return null
    const a = shown(ran)
    return a === live ? null : { a, b: live }
  })
  /** the bottom row shows: a version mismatch, a run on an old version, or a lost connection */
  const full = computed(() => offline.value || conn.mismatch || !!old.value)
  const lastTime = computed(() =>
    conn.lastUpdateAt == null ? t('health.never') : new Date(conn.lastUpdateAt).toLocaleTimeString(locale.value, { hour12: false }))

  // While the row shrinks back into the dot it keeps the last words it said: what is true now
  // (all well) has no sentence, and a mismatch of equal versions is never said.
  let lastBanner = ''
  const banner = computed(() => {
    if (offline.value) lastBanner = t('health.bannerOffline', { time: lastTime.value, n: (conn.lastUpdateAt == null ? 0 : secondsSince(conn.lastUpdateAt)) })
    else if (old.value) lastBanner = t('health.bannerOld', old.value)
    else if (conn.mismatch) lastBanner = t('health.bannerMismatch', { daemon: conn.versions.daemon, disk: conn.versions.disk })
    return lastBanner
  })

  const tip = computed(() => {
    const v = conn.versions
    const lines = [
      (offline.value ? t('health.offlineTip') : conn.state === 'online' ? t('health.ok') : t('health.connecting')) + (age.value != null && !offline.value ? ` · ${t('health.age', { a: age.value })}` : ''),
      t('health.versions', { daemon: v.daemon ?? '-', disk: v.disk ?? '-', scenario: v.scenario ?? '-' }) + (old.value ? ` · ${t('health.old', old.value)}` : ''),
      t('health.last', { time: lastTime.value }) + (age.value == null && !offline.value ? ` · ${t('health.noLive')}` : ''),
    ]
    return lines.join('\n')
  })
  // One stable announcement per state change; the ticking text is never in a live region.
  const announce = computed(() =>
    offline.value ? t('health.announceOffline') : old.value ? t('health.bannerOld', old.value) : conn.mismatch ? t('health.bannerMismatch', { daemon: conn.versions.daemon, disk: conn.versions.disk }) : '')
  const tone = computed(() => (offline.value ? 'off' : conn.mismatch || old.value || silent.value ? 'warn' : conn.state === 'connecting' ? 'wait' : 'ok'))

  return { offline, full, age, banner, tip, announce, tone }
}
