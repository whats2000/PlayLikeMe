<script setup lang="ts">
// The review bar: 36 px under the title bar while a draft is reviewed (it slides down out of the
// title bar). Left, the draft; then ▴ n/N ▾ (F7 / Shift+F7 from anywhere; ← → stay the timeline's),
// a cell per change that lights once seen, 上線 (a text button until every change was seen, then the
// accent: always clickable, reviewing never holds going live back), 退回草稿 and ×. Offline the
// review still reads, but going live and sending back wait for the reconnect; while an action is in
// flight they wait for its answer.
import Button from 'primevue/button'
import { computed, nextTick, onBeforeUnmount, onMounted, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { vTooltip } from '../directives/tooltip'
import { useConnection } from '../stores/connection'
import { useReview } from '../stores/review'
import { useVersions } from '../stores/versions'

const { t } = useI18n()
const review = useReview()
const versions = useVersions()
const conn = useConnection()

const total = computed(() => review.changes.length)
const offline = computed(() => conn.offline)
const pos = computed(() => (review.at < 0 ? t('rv.count', { n: total.value }, total.value) : `${review.at + 1}/${total.value}`))
const posTip = computed(() => (review.at < 0 ? t('rv.startTip', { n: total.value }, total.value) : t('rv.posTip', { i: review.at + 1, n: total.value })))
const seenTip = computed(() => (review.allSeen ? t('rv.allSeenTip') : t('rv.seenTip', { s: review.seen.size, n: total.value })))
const liveTip = computed(() =>
  t('rv.goLiveTip', {
    v: versions.nextVersion,
    left: review.allSeen ? t('rv.allSeen') : t('rv.left', { n: total.value - review.seen.size }, total.value - review.seen.size),
  }),
)
/** going live and sending back wait: offline, or another action is in flight (the reason is the tip) */
const held = computed(() => (offline.value ? 'offline' : versions.busy ? 'busy' : null))
const by = computed(() => (review.draft?.author.kind === 'author' ? t('ver.byAuthor') : t('ver.byAgent')))

function chipFocus(): void {
  document.querySelector<HTMLElement>('[data-version-chip]')?.focus({ preventScroll: true })
}
// however the review ends (Esc, ×, going live, sending back) the keyboard goes back to the chip
watch(
  () => review.active,
  (on, was) => {
    if (was && !on) void nextTick(chipFocus)
  },
)
/** going live or sending back ends the review first (back where the author was) */
async function goLive(): Promise<void> {
  const n = review.number
  if (n === null || held.value) return
  review.leave()
  await versions.goLive(n)
}
async function reject(): Promise<void> {
  const n = review.number
  if (n === null || held.value) return
  review.leave()
  await versions.reject(n)
}

function textField(): boolean {
  const el = document.activeElement
  return el instanceof HTMLElement && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)
}
function onKey(e: KeyboardEvent): void {
  if (e.key !== 'F7' || !review.active || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || textField()) return
  e.preventDefault()
  if (e.shiftKey) review.prev()
  else review.next()
}
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))

// entering puts the keyboard on ▾, so Enter (or F7) starts with the first change
const nextBtn = () => document.querySelector<HTMLElement>('.rvb [data-a="next"]')
watch(
  () => review.number,
  async (n, was) => {
    if (n === null || n === was) return
    await nextTick()
    nextBtn()?.focus({ preventScroll: true })
  },
)
</script>

<template>
  <div class="rvb-w" :class="{ on: review.active }" :inert="!review.active || undefined">
    <div v-if="review.draft" class="rvb" role="region" :aria-label="t('rv.region')">
      <span class="rvb-l">
        <svg class="rvb-eye" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
          <circle cx="12" cy="12" r="3" />
        </svg>
        <b class="rvb-t" :title="review.draft.title">{{ t('rv.title', { n: review.number }) }}</b>
        <span class="rvb-by">· {{ by }}</span>
      </span>
      <span class="rvb-gap" />
      <span class="rvb-nav">
        <Button v-tooltip.bottom="t('rv.prev')" class="rvb-ib" variant="text" severity="secondary" size="small" data-a="prev" :aria-label="t('rv.prev')" @click="review.prev()">
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 10l4-4 4 4" /></svg>
        </Button>
        <span v-tooltip.bottom="posTip" class="rvb-pos" role="status" data-a="pos" tabindex="-1">{{ pos }}</span>
        <Button v-tooltip.bottom="t('rv.next')" class="rvb-ib" variant="text" severity="secondary" size="small" data-a="next" :aria-label="t('rv.next')" @click="review.next()">
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6l4 4 4-4" /></svg>
        </Button>
      </span>
      <span v-tooltip.bottom="seenTip" class="rvb-prog" role="img" :aria-label="t('rv.seen', { s: review.seen.size, n: total })">
        <i v-for="(_c, i) in review.changes" :key="i" class="rvb-cell" :class="{ on: review.seen.has(i), cur: i === review.at }" />
        <span class="rvb-seen">{{ t('rv.seen', { s: review.seen.size, n: total }) }}</span>
      </span>
      <span v-tooltip.bottom="held ? t(held === 'offline' ? 'ver.offlineLive' : 'ver.busy') : undefined" :tabindex="held ? 0 : undefined" class="rvb-ibw">
        <Button
          v-tooltip.bottom="held ? undefined : liveTip"
          class="rvb-live"
          :class="review.allSeen ? 'rvb-accent' : 'rvb-text'"
          size="small"
          data-a="go-live"
          :disabled="!!held"
          @click="goLive"
        >
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 13V3M4 7l4-4 4 4" /></svg>
          <span>{{ t('ver.goLive') }}</span>
        </Button>
      </span>
      <span v-tooltip.bottom="held ? t(held === 'offline' ? 'ver.offlineReject' : 'ver.busy') : undefined" :tabindex="held ? 0 : undefined" class="rvb-ibw">
        <Button
          v-tooltip.bottom="held ? undefined : t('ver.rejectTip')"
          class="rvb-ib"
          variant="text"
          severity="secondary"
          size="small"
          data-a="reject"
          :aria-label="t('ver.reject')"
          :disabled="!!held"
          @click="reject"
        >
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5" /></svg>
        </Button>
      </span>
      <Button v-tooltip.bottom="t('rv.close')" class="rvb-ib" variant="text" severity="secondary" size="small" data-a="close" :aria-label="t('rv.close')" @click="review.leave()">
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
      </Button>
    </div>
  </div>
</template>

<style scoped>
/* slides down out of the title bar: the wrapper grows to 36 px while the bar rides in from above */
.rvb-w {
  flex: none;
  height: 0;
  overflow: hidden;
  container-type: inline-size;
  transition: height var(--motion) var(--ease);
}
.rvb-w.on {
  height: 36px;
}
.rvb {
  height: 36px;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 6px 0 10px;
  min-width: 0;
  white-space: nowrap;
  font-size: 12.5px;
  border-bottom: 1px solid var(--border);
  background: color-mix(in srgb, var(--review) 9%, var(--side));
  transform: translateY(-100%);
  transition: transform var(--motion) var(--ease);
}
.rvb-w.on .rvb {
  transform: none;
}
.rvb-l {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  overflow: hidden;
}
.rvb-eye {
  width: 16px;
  height: 16px;
  flex: none;
  fill: none;
  stroke: var(--review);
  stroke-width: 2;
}
.rvb-t {
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
}
.rvb-by {
  color: var(--muted);
}
.rvb-gap {
  flex: 1 1 0;
  min-width: 0;
}
.rvb-nav {
  display: flex;
  align-items: center;
  flex: none;
}
.rvb-pos {
  min-width: 34px;
  text-align: center;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  outline: none;
}
.rvb-prog {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: none;
  font-size: 11.5px;
  color: var(--muted);
}
.rvb-cell {
  width: 14px;
  height: 6px;
  border-radius: 3px;
  background: var(--border-strong);
}
.rvb-cell.on {
  background: var(--ok);
}
.rvb-cell.cur {
  outline: 2px solid var(--review);
  outline-offset: 1px;
}
.rvb-seen {
  margin-left: 4px;
}
.rvb-ibw {
  display: inline-flex;
}
.rvb-ib {
  width: 28px;
  height: 28px;
  padding: 0;
  flex: none;
  color: var(--fg);
}
.rvb-ib:disabled {
  opacity: 0.4;
}
.rvb svg {
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.rvb-ib svg {
  width: 16px;
  height: 16px;
}
/* 上線: a text button (the outlined one) until every change was seen, then the accent */
.rvb :deep(.p-button.rvb-live) {
  flex: none;
  height: 26px;
  gap: 6px;
  padding: 0 10px;
  border-radius: 6px;
  font-size: 12px;
}
.rvb :deep(.p-button.rvb-text) {
  border: 1px solid var(--border-strong);
  background: var(--card);
  color: var(--fg);
  font-weight: 400;
}
.rvb :deep(.p-button.rvb-text:not(:disabled):hover) {
  background: color-mix(in srgb, var(--fg) 7%, var(--card));
  border-color: var(--border-strong);
  color: var(--fg);
}
.rvb :deep(.p-button.rvb-accent) {
  border: 1px solid var(--accent);
  background: var(--accent);
  color: var(--bg);
  font-weight: 600;
}
.rvb :deep(.p-button.rvb-accent:not(:disabled):hover) {
  border-color: var(--accent);
  background: var(--accent);
  color: var(--bg);
  filter: brightness(1.1);
}
.rvb :deep(.p-button.rvb-live:disabled) {
  opacity: 0.4;
}
/* narrow: ▴ n/N ▾, the cells, 上線, 退回 and × stay; the author and the seen count go to the tips */
@container (max-width: 560px) {
  .rvb-by,
  .rvb-seen {
    display: none;
  }
}
@media (prefers-reduced-motion: reduce) {
  .rvb-w,
  .rvb {
    transition: none;
  }
}
</style>
