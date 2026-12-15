// What the health dot and the health row say. Both read the connection store; one tick a second
// keeps every "N s" current while the component that asked is mounted.
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useConnection } from '../stores/connection'

export function useHealth() {
  const { t, locale } = useI18n()
  const conn = useConnection()

  const now = ref(Date.now())
  let timer: ReturnType<typeof setInterval> | undefined
  onMounted(() => { timer = setInterval(() => { now.value = Date.now() }, 1000) })
  onBeforeUnmount(() => clearInterval(timer))

  const secondsSince = (at: number) => Math.max(0, Math.floor((now.value - at) / 1000))
  const offline = computed(() => conn.state === 'offline')
  /** the bottom row shows: a version mismatch or a lost connection */
  const full = computed(() => offline.value || conn.mismatch)
  const age = computed(() => (conn.lastStepAt == null ? null : secondsSince(conn.lastStepAt)))
  const lastTime = computed(() =>
    conn.lastUpdateAt == null ? t('health.never') : new Date(conn.lastUpdateAt).toLocaleTimeString(locale.value, { hour12: false }))

  // While the row shrinks back into the dot it keeps the last words it said: what is true now
  // (all well) has no sentence, and a mismatch of equal versions is never said.
  let lastBanner = ''
  const banner = computed(() => {
    if (offline.value) lastBanner = t('health.bannerOffline', { time: lastTime.value, n: (conn.lastUpdateAt == null ? 0 : secondsSince(conn.lastUpdateAt)) })
    else if (conn.mismatch) lastBanner = t('health.bannerMismatch', { daemon: conn.versions.daemon, disk: conn.versions.disk })
    return lastBanner
  })

  const tip = computed(() => {
    const v = conn.versions
    const lines = [
      offline.value ? t('health.offlineTip') : conn.state === 'online' ? t('health.ok') : t('health.connecting'),
      t('health.versions', { daemon: v.daemon ?? '-', disk: v.disk ?? '-', scenario: v.scenario ?? '-' }),
      t('health.last', { time: lastTime.value }),
    ]
    return lines.join('\n')
  })
  // One stable announcement per state change; the ticking text is never in a live region.
  const announce = computed(() =>
    offline.value ? t('health.announceOffline') : conn.mismatch ? t('health.bannerMismatch', { daemon: conn.versions.daemon, disk: conn.versions.disk }) : '')
  const tone = computed(() => (offline.value ? 'off' : conn.mismatch ? 'warn' : conn.state === 'connecting' ? 'wait' : 'ok'))

  return { offline, full, age, banner, tip, announce, tone }
}
