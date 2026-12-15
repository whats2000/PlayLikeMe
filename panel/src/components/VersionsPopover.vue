<script setup lang="ts">
// What the version chip opens: first the drafts waiting for the author, then the versions. A draft
// shows its title, where it changes things, and how its check went (yellow when decisions change);
// its keys are 審閱 (a text button: reviewing is optional), 上線 (the accent: it goes live at once,
// the toast withdraws it) and 退回草稿 (the trash: the toast restores it). Every version but the
// live one has 退回, which makes it live again. Offline nothing can go live or be sent back.
import Button from 'primevue/button'
import { computed, reactive, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { api } from '../api/client'
import type { DraftChanges, DraftSummary } from '../api/contract'
import { vTooltip } from '../directives/tooltip'
import { useConnection } from '../stores/connection'
import { useReview } from '../stores/review'
import { useVersions } from '../stores/versions'

const emit = defineEmits<{ done: [] }>()
const { t, locale } = useI18n()
const versions = useVersions()
const review = useReview()
const conn = useConnection()
const offline = computed(() => conn.offline)

// what each waiting draft changes, read when the list opens (in the panel's language)
const detail = reactive<Record<number, DraftChanges | undefined>>({})
watch(
  [() => versions.drafts.map((d) => d.n).join(','), locale],
  () => {
    const id = versions.scenario
    if (!id) return
    for (const d of versions.drafts)
      void api.draftChanges(id, d.n).then(
        (c) => (detail[d.n] = c),
        () => {},
      )
  },
  { immediate: true },
)

const by = (kind: 'author' | 'agent') => (kind === 'author' ? t('ver.byAuthor') : t('ver.byAgent'))
const titleOf = (d: DraftSummary) => detail[d.n]?.title ?? d.reason.split('\n')[0]
const whyOf = (d: DraftSummary) => detail[d.n]?.why ?? null
function placesOf(d: DraftSummary): string | null {
  const c = detail[d.n]
  if (!c) return null
  const word = (p: string) => (p === 'global' || p === 'unknown' || p === 'scenario' ? t(`ver.place.${p}`) : p)
  return t('ver.changes', { n: c.places.length, p: c.places.map(word).join(t('ver.placeSep')) }, c.places.length)
}
function checkOf(d: DraftSummary): { text: string; tip: string; changed: boolean } | null {
  const v = detail[d.n]?.verify
  if (!v) return null
  return {
    text: t('ver.verify', { a: v.identified, b: v.checked, n: v.changed }, v.changed),
    tip: v.changed > 0 ? t('ver.verifyTip', { b: v.checked, n: v.changed }, v.changed) : t('ver.verifySameTip', { b: v.checked }),
    changed: v.changed > 0,
  }
}
const when = (at: string | null) => {
  if (!at) return ''
  const d = new Date(at)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(locale.value, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

async function startReview(n: number): Promise<void> {
  emit('done')
  await review.enter(n)
}
/** a draft that is being reviewed ends its review first */
function goLive(n: number): void {
  if (review.number === n) review.leave()
  void versions.goLive(n)
}
function reject(n: number): void {
  if (review.number === n) review.leave()
  void versions.reject(n)
}
/** a version's note: the first one, made from the file, in words */
const note = (reason: string) => (reason === 'imported' ? t('ver.imported') : reason)
</script>

<template>
  <div class="vp" role="dialog" :aria-label="t('ver.list')">
    <div v-if="offline" class="vp-off" role="status">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m21.7 18-8-14a2 2 0 0 0-3.4 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3" /><path d="M12 9v4M12 17h.01" /></svg>
      <span>{{ t('ver.offline') }}</span>
    </div>
    <template v-if="versions.drafts.length">
      <div class="vp-sec">{{ t('ver.drafts') }} <span>{{ versions.drafts.length }}</span></div>
      <div v-for="d in versions.drafts" :key="d.n" class="vp-draft">
        <div class="vp-dt">
          <i class="vp-dot" aria-hidden="true" />
          <b class="vp-dn">{{ t('ver.draft', { n: d.n }) }}</b>
          <span class="vp-mu">· {{ by(d.author.kind) }}</span>
          <span v-if="review.number === d.n" class="vp-tag">{{ t('ver.reviewing') }}</span>
        </div>
        <div class="vp-title">{{ titleOf(d) }}</div>
        <div v-if="whyOf(d)" class="vp-mu">{{ t('ver.why', { w: whyOf(d) }) }}</div>
        <div v-if="placesOf(d)" class="vp-mu vp-places">{{ placesOf(d) }}</div>
        <div v-if="checkOf(d)" v-tooltip.bottom="checkOf(d)!.tip" class="vp-check" :class="{ chg: checkOf(d)!.changed }" tabindex="0">
          <svg v-if="checkOf(d)!.changed" viewBox="0 0 24 24" aria-hidden="true"><path d="m21.7 18-8-14a2 2 0 0 0-3.4 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3" /><path d="M12 9v4M12 17h.01" /></svg>
          <svg v-else viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12l5 5 9-10" /></svg>
          <span>{{ checkOf(d)!.text }}</span>
        </div>
        <div v-else-if="detail[d.n]" class="vp-mu vp-check">{{ t('ver.unverified') }}</div>
        <div class="vp-keys">
          <Button v-tooltip.bottom="t('ver.reviewTip')" class="vp-text" size="small" data-a="review" @click="startReview(d.n)">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></svg>
            <span>{{ t('ver.review') }}</span>
          </Button>
          <span v-tooltip.bottom="offline ? t('ver.offlineLive') : undefined" :tabindex="offline ? 0 : undefined" class="vp-w">
            <Button
              v-tooltip.bottom="offline ? undefined : t('ver.goLiveTip', { v: versions.nextVersion })"
              class="vp-accent"
              size="small"
              data-a="go-live"
              :disabled="offline || versions.busy"
              @click="goLive(d.n)"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6" /></svg>
              <span>{{ t('ver.goLive') }}</span>
            </Button>
          </span>
          <span class="vp-gap" />
          <span v-tooltip.bottom="offline ? t('ver.offlineReject') : undefined" :tabindex="offline ? 0 : undefined" class="vp-w">
            <Button
              v-tooltip.bottom="offline ? undefined : t('ver.rejectTip')"
              class="vp-ib"
              variant="text"
              severity="secondary"
              size="small"
              data-a="reject"
              :aria-label="t('ver.reject')"
              :disabled="offline || versions.busy"
              @click="reject(d.n)"
            >
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5" /></svg>
            </Button>
          </span>
        </div>
      </div>
    </template>
    <div class="vp-sec">{{ t('ver.versions') }} <span>{{ versions.listed.length }}</span></div>
    <!-- one grid: the number, the who-and-when and the action slot line up row to row -->
    <div class="vp-vers">
    <div v-for="v in versions.listed" :key="v.n" class="vp-ver" :class="{ live: v.n === versions.live }">
      <i class="vp-dot" :class="v.n === versions.live ? 'ok' : 'off'" aria-hidden="true" />
      <b>v{{ v.n }}</b>
      <!-- cut short with …: the whole note in the tip, on hover and on keyboard focus -->
      <span v-tooltip.bottom="note(v.reason)" class="vp-vn" tabindex="0">· {{ note(v.reason) }}</span>
      <span class="vp-mu vp-vw">{{ by(v.author.kind) }}<template v-if="when(v.at)"> · {{ when(v.at) }}</template></span>
      <span class="vp-pinc"><span v-if="v.n === versions.pinned" class="vp-pin">{{ t('ver.pinnedTag') }}</span></span>
      <span class="vp-slot">
      <span v-if="v.n === versions.live" class="vp-tag">{{ t('ver.liveTag') }}</span>
      <span v-else-if="v.n === versions.goingLive" class="vp-tag">{{ t('ver.goingTag') }}</span>
      <span v-else v-tooltip.bottom="offline ? t('ver.offlineLive') : undefined" :tabindex="offline ? 0 : undefined" class="vp-w">
        <Button
          v-tooltip.bottom="offline ? undefined : t('ver.rollBackTip', { v: v.n })"
          class="vp-accent"
          size="small"
          data-a="roll-back"
          :disabled="offline || versions.busy"
          @click="versions.rollBack(v.n)"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 14 4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" /></svg>
          <span>{{ t('ver.rollBack') }}</span>
        </Button>
      </span>
      </span>
    </div>
    </div>
  </div>
</template>

<style scoped>
.vp {
  width: min(360px, calc(100vw - 16px));
  max-height: min(70vh, 560px);
  overflow: auto;
  box-sizing: border-box;
  padding: 8px;
  font-size: 12px;
}
.vp-off {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 6px 6px;
  color: var(--danger);
}
.vp svg {
  width: 14px;
  height: 14px;
  flex: none;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.vp-sec {
  margin: 10px 0 4px;
  font-size: 11px;
  font-weight: 600;
  color: var(--muted);
  display: flex;
  align-items: center;
  gap: 6px;
}
.vp-sec:first-child {
  margin-top: 2px;
}
.vp-sec span {
  font-weight: 400;
}
.vp-draft {
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 6px 8px;
  margin: 4px 0 8px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.vp-dt {
  display: flex;
  align-items: center;
  gap: 6px;
}
.vp-dt b {
  font-weight: 600;
}
.vp-dot {
  width: 8px;
  height: 8px;
  flex: none;
  border-radius: 50%;
  background: var(--warn);
}
.vp-dot.ok {
  background: var(--ok);
}
.vp-dot.off {
  background: var(--border-strong);
}
.vp-title {
  font-size: 12.5px;
}
.vp-mu {
  color: var(--muted);
}
.vp-check {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 11.5px;
  color: var(--muted);
  outline: none;
}
.vp-check svg {
  width: 13px;
  height: 13px;
  color: var(--ok);
}
.vp-check.chg,
.vp-check.chg svg {
  color: var(--warn);
}
.vp-keys {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-top: 2px;
}
.vp-gap {
  flex: 1;
}
.vp-w {
  display: inline-flex;
}
.vp-tag {
  font-size: 11px;
  color: var(--ok);
  font-weight: 600;
  flex: none;
  padding: 0 4px;
}
.vp-pin {
  font-size: 11px;
  color: var(--muted);
  flex: none;
}
/* columns line up row to row: the number, the who-and-when (right-aligned) and one action slot
   at least as wide as 退回, holding 退回 or 上線中 */
.vp-vers {
  display: grid;
  grid-template-columns: auto minmax(24px, auto) minmax(0, 1fr) minmax(128px, auto) auto minmax(68px, auto);
  column-gap: 6px;
}
.vp-ver {
  grid-column: 1 / -1;
  display: grid;
  grid-template-columns: subgrid;
  align-items: center;
  min-height: 30px;
  padding: 0 6px;
  border-radius: 5px;
}
.vp-ver > b,
.vp-vw {
  font-variant-numeric: tabular-nums;
}
.vp-vw {
  text-align: right;
}
.vp-vn:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
.vp-slot {
  display: flex;
  justify-content: center;
}
.vp-slot > .vp-w,
.vp-slot :deep(.p-button.vp-accent) {
  width: 100%;
  justify-content: center;
}
.vp-ver:hover {
  background: color-mix(in srgb, var(--fg) 5%, transparent);
}
.vp-ver b {
  font-weight: 600;
  flex: none;
}
.vp-vn {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.vp-vw {
  font-size: 11px;
  flex: none;
  white-space: nowrap;
}
.vp :deep(.p-button.vp-text),
.vp :deep(.p-button.vp-accent) {
  height: 26px;
  gap: 6px;
  padding: 0 10px;
  border-radius: 6px;
  font-size: 12px;
  flex: none;
  white-space: nowrap;
}
.vp :deep(.p-button.vp-text) {
  border: 1px solid var(--border-strong);
  background: var(--card);
  color: var(--fg);
  font-weight: 400;
}
.vp :deep(.p-button.vp-text:not(:disabled):hover) {
  border-color: var(--border-strong);
  background: color-mix(in srgb, var(--fg) 7%, var(--card));
  color: var(--fg);
}
.vp :deep(.p-button.vp-accent) {
  border: 1px solid var(--accent);
  background: var(--accent);
  color: var(--bg);
  font-weight: 600;
}
.vp :deep(.p-button.vp-accent:not(:disabled):hover) {
  border-color: var(--accent);
  background: var(--accent);
  color: var(--bg);
  filter: brightness(1.1);
}
.vp :deep(.p-button:disabled) {
  opacity: 0.4;
}
.vp-ib {
  width: 28px;
  height: 28px;
  padding: 0;
  color: var(--fg);
}
.vp-ib svg {
  width: 16px;
  height: 16px;
  stroke-width: 1.6;
}
@media (max-width: 480px) {
  .vp-vw {
    display: none;
  }
  .vp-vers {
    grid-template-columns: auto minmax(24px, auto) minmax(0, 1fr) auto minmax(68px, auto);
  }
}
</style>
