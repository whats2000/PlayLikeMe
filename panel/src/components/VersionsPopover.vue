<script setup lang="ts">
// What the version chip opens: first the drafts waiting for the author, then the versions. A draft
// shows its title, where it changes things, and how its check went (yellow when decisions change);
// its keys are 審閱 (a text button: reviewing is optional), 上線 (the accent: it goes live at once,
// the toast withdraws it) and 退回草稿 (the trash: a line opens under the keys for why, which may stay
// empty; Enter sends it back, Esc closes the line and the keyboard goes back to the trash). A draft
// sent back, or replaced by a newer one, goes to 封存, folded under the drafts to one line: each
// card can be taken back, or deleted for good (the toast undoes that until it goes). Every version but the
// live one has 退回, which makes it live again. Offline nothing can go live or be sent back.
// A draft that conflicts with the live version says so in its card and cannot go live. A draft never verified has 驗證. The button pressed shows its spinner and
// "…中" until the list shows the result; the others wait. A draft going live at a safe point stays
// listed with a tag.
import Button from 'primevue/button'
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { DraftSummary } from '../api/contract'
import { vTooltip } from '../directives/tooltip'
import { useConnection } from '../stores/connection'
import { useReview } from '../stores/review'
import { useVersions, type PendAct } from '../stores/versions'

const emit = defineEmits<{ done: [] }>()
const { t, locale } = useI18n()
const versions = useVersions()
const review = useReview()
const conn = useConnection()
const offline = computed(() => conn.offline)

// what each waiting draft changes, read when the list opens (in the panel's language; the store
// forgets them when the language changes, and reads them again when a draft changes on the daemon)
const detail = versions.detail
watch(
  () => [versions.drafts.map((d) => d.n).join(','), versions.drafts.filter((d) => !detail[d.n]).length],
  () => {
    for (const d of versions.drafts) void versions.loadDetail(d.n)
  },
  { immediate: true },
)
/** the action in flight is this one, on this draft or version */
const doing = (a: PendAct, n: number) => versions.pend?.a === a && versions.pend.n === n
/** why the keys of a draft or a version wait now, or null */
const held = computed(() => (offline.value ? 'offline' : versions.busy ? 'busy' : null))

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
  const proof = (v.proven ? t('ver.proven') : t('ver.unproven')) + (v.why_not ? ` · ${v.why_not}` : '')
  return {
    text: t('ver.verify', { a: v.identified, b: v.checked, n: v.changed }, v.changed),
    tip: (v.changed > 0 ? t('ver.verifyTip', { b: v.checked, n: v.changed }, v.changed) : t('ver.verifySameTip', { b: v.checked })) +
      '\n' + t('ver.proofTip', { x: proof }),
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
/** a draft under review stays reviewed until it is done (then the review ends) */
function goLive(n: number): void {
  if (review.number === n) void review.decide('live', n)
  else void versions.goLive(n)
}
// the reason line of one draft at a time: the trash opens it, a second press closes it
const asking = ref<number | null>(null)
const why = ref('')
const card = (n: number) => document.querySelector<HTMLElement>(`.vp-draft[data-n="${n}"]`)
function ask(n: number): void {
  if (asking.value === n) return unask()
  asking.value = n
  why.value = ''
  void nextTick(() => card(n)?.querySelector<HTMLInputElement>('.vp-why')?.focus({ preventScroll: true }))
}
function unask(): void {
  const n = asking.value
  asking.value = null
  if (n !== null) void nextTick(() => card(n)?.querySelector<HTMLElement>('[data-a="reject"]')?.focus({ preventScroll: true }))
}
function reject(n: number): void {
  if (held.value) return
  const note = why.value
  asking.value = null
  // the card leaves: the keyboard waits on the archive, where the draft went
  void nextTick(() => document.querySelector<HTMLElement>('.vp [data-a="archive"]')?.focus({ preventScroll: true }))
  if (review.number === n) void review.decide('drop', n, note)
  else void versions.reject(n, note)
}
// the archive: folded to one line until opened (it stays as left while the list is open)
const archOpen = ref(false)
const archWhy = (d: DraftSummary) => (d.replaced_by != null ? t('ver.replacedBy', { n: d.replaced_by }) : t('ver.sentBack'))
const noteOf = (d: DraftSummary) => String(d.reject?.note ?? '').trim()
/** a version's note: the first one, made from the file, in words */
const note = (reason: string) => (reason === 'imported' || reason === 'created' ? t(`ver.${reason}`) : reason)
</script>

<template>
  <div class="vp" role="dialog" :aria-label="t('ver.list')">
    <div v-if="offline" class="vp-off" role="status">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m21.7 18-8-14a2 2 0 0 0-3.4 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3" /><path d="M12 9v4M12 17h.01" /></svg>
      <span>{{ t('ver.offline') }}</span>
    </div>
    <div v-if="versions.drafts.length" class="vp-sec">{{ t('ver.drafts') }} <span>{{ versions.drafts.length }}</span></div>
    <!-- always mounted, so the last draft sent back leaves with the same motion as the others -->
    <TransitionGroup tag="div" name="vpl" class="vp-list">
      <div v-for="d in versions.drafts" :key="d.n" class="vp-draft" :data-n="d.n">
        <div class="vp-dt">
          <i class="vp-dot" aria-hidden="true" />
          <b class="vp-dn">{{ t('ver.draft', { n: d.n }) }}</b>
          <span class="vp-mu">· {{ by(d.author.kind) }}</span>
          <span v-if="review.number === d.n" class="vp-tag">{{ t('ver.reviewing') }}</span>
          <span v-if="d.state === 'going_live'" class="vp-tag" data-a="going">{{ t('ver.goingDraft', { v: versions.goingLive ?? '?' }) }}</span>
        </div>
        <div v-if="detail[d.n]?.conflict" class="vp-conflict" role="note">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m21.7 18-8-14a2 2 0 0 0-3.4 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3" /><path d="M12 9v4M12 17h.01" /></svg>
          <span>{{ t('ver.conflict') }}</span>
        </div>
        <div class="vp-title">{{ titleOf(d) }}</div>
        <div v-if="whyOf(d)" class="vp-mu">{{ t('ver.why', { w: whyOf(d) }) }}</div>
        <div v-if="placesOf(d)" class="vp-mu vp-places">{{ placesOf(d) }}</div>
        <div v-if="versions.verifying.has(d.n)" class="vp-check" data-a="verifying" role="status">
          <i class="vp-spin" aria-hidden="true" /><span>{{ t('ver.verifying') }}</span>
        </div>
        <div v-else-if="checkOf(d)" v-tooltip.bottom="checkOf(d)!.tip" class="vp-check" :class="{ chg: checkOf(d)!.changed }" tabindex="0">
          <svg v-if="checkOf(d)!.changed" viewBox="0 0 24 24" aria-hidden="true"><path d="m21.7 18-8-14a2 2 0 0 0-3.4 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3" /><path d="M12 9v4M12 17h.01" /></svg>
          <svg v-else viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12l5 5 9-10" /></svg>
          <span>{{ checkOf(d)!.text }}</span>
        </div>
        <div v-else-if="detail[d.n]" class="vp-check">
          <span class="vp-mu">{{ t('ver.unverified') }}</span>
          <span v-tooltip.bottom="offline ? t('ver.offline') : undefined" :tabindex="offline ? 0 : undefined" class="vp-w">
            <Button
              v-tooltip.bottom="offline ? undefined : t('ver.verifyBtnTip')"
              class="vp-text vp-small"
              size="small"
              data-a="verify"
              :disabled="offline"
              @click="versions.verify(d.n)"
            >{{ t('ver.verifyBtn') }}</Button>
          </span>
        </div>
        <div class="vp-keys">
          <Button v-tooltip.bottom="t('ver.reviewTip')" class="vp-text" size="small" data-a="review" @click="startReview(d.n)">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></svg>
            <span>{{ t('ver.review') }}</span>
          </Button>
          <span v-tooltip.bottom="held ? t(held === 'offline' ? 'ver.offlineLive' : 'ver.busy') : undefined" :tabindex="held && !doing('golive', d.n) ? 0 : undefined" class="vp-w">
            <Button
              v-tooltip.bottom="held ? undefined : t('ver.goLiveTip', { v: versions.nextVersion })"
              class="vp-accent"
              size="small"
              data-a="go-live"
              :disabled="!!held || d.state === 'going_live' || !!detail[d.n]?.conflict"
              :aria-busy="doing('golive', d.n) || undefined"
              @click="goLive(d.n)"
            >
              <i v-if="doing('golive', d.n)" class="vp-spin" aria-hidden="true" />
              <svg v-else viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6" /></svg>
              <span>{{ doing('golive', d.n) ? t('ver.liveIng') : t('ver.goLive') }}</span>
            </Button>
          </span>
          <span class="vp-gap" />
          <span v-tooltip.bottom="held && !doing('drop', d.n) ? t(held === 'offline' ? 'ver.offlineReject' : 'ver.busy') : undefined" :tabindex="held && !doing('drop', d.n) ? 0 : undefined" class="vp-w">
            <Button v-if="doing('drop', d.n)" class="vp-text" size="small" data-a="reject" disabled aria-busy="true">
              <i class="vp-spin" aria-hidden="true" /><span>{{ t('ver.rejectIng') }}</span>
            </Button>
            <Button
              v-else
              v-tooltip.bottom="held ? undefined : t('ver.rejectAskTip')"
              class="vp-ib"
              variant="text"
              severity="secondary"
              size="small"
              data-a="reject"
              :aria-label="t('ver.reject')"
              :aria-expanded="asking === d.n"
              :disabled="!!held || d.state === 'going_live'"
              @click="ask(d.n)"
            >
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5" /></svg>
            </Button>
          </span>
        </div>
        <!-- why it goes back, optional: the agent reads it (and asks when there is none) -->
        <div class="vp-fold vp-ask" :data-on="asking === d.n || undefined" :inert="asking !== d.n || undefined">
          <div class="vp-foldi">
            <div class="vp-askc">
              <input
                v-model="why"
                class="vp-why"
                type="text"
                :placeholder="t('ver.whyPh')"
                :aria-label="t('ver.whyPh')"
                @keydown.enter.prevent="reject(d.n)"
                @keydown.esc.prevent.stop="unask"
              />
              <Button v-tooltip.bottom="t('ver.sendBackTip')" class="vp-text" size="small" data-a="reject-yes" :disabled="!!held" @click="reject(d.n)">
                <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5" /></svg>
                <span>{{ t('ver.sendBack') }}</span>
              </Button>
            </div>
          </div>
        </div>
      </div>
    </TransitionGroup>
    <div v-if="!versions.drafts.length" class="vp-empty vp-mu">{{ t('ver.none') }}</div>
    <!-- the archive: drafts sent back or replaced, folded under the waiting ones -->
    <template v-if="versions.archived.length || archOpen">
      <button type="button" class="vp-sec vp-arch" data-a="archive" :aria-expanded="archOpen" @click="archOpen = !archOpen">
        <svg class="vp-chev" :class="{ on: archOpen }" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 4l4 4-4 4" /></svg>
        {{ t('ver.archive') }} <span>{{ versions.archived.length }}</span>
      </button>
      <div class="vp-fold vp-archw" :data-on="archOpen || undefined" :inert="!archOpen || undefined">
        <div class="vp-foldi">
          <TransitionGroup tag="div" name="vpl" class="vp-list">
            <div v-for="d in versions.archived" :key="d.n" class="vp-old" :data-n="d.n">
              <div class="vp-dt">
                <b class="vp-dn">{{ t('ver.draft', { n: d.n }) }}</b>
                <span class="vp-mu">· {{ by(d.author.kind) }} · {{ archWhy(d) }}<template v-if="when(d.archived_at ?? null)"> · {{ when(d.archived_at ?? null) }}</template></span>
              </div>
              <div class="vp-title">{{ titleOf(d) }}</div>
              <div v-if="noteOf(d)" class="vp-mu vp-note">“{{ noteOf(d) }}”</div>
              <div class="vp-keys">
                <span v-tooltip.bottom="held && !doing('undo', d.n) ? t(held === 'offline' ? 'ver.offlineLive' : 'ver.busy') : undefined" :tabindex="held && !doing('undo', d.n) ? 0 : undefined" class="vp-w">
                  <Button
                    v-tooltip.bottom="held ? undefined : t('ver.unarchiveTip')"
                    class="vp-text"
                    size="small"
                    data-a="unarchive"
                    :disabled="!!held"
                    :aria-busy="doing('undo', d.n) || undefined"
                    @click="versions.unarchive(d.n)"
                  >
                    <i v-if="doing('undo', d.n)" class="vp-spin" aria-hidden="true" />
                    <svg v-else viewBox="0 0 24 24" aria-hidden="true"><path d="M9 14 4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" /></svg>
                    <span>{{ doing('undo', d.n) ? t('ver.restoring') : t('ver.unarchive') }}</span>
                  </Button>
                </span>
                <span class="vp-gap" />
                <Button
                  v-tooltip.bottom="t('ver.deleteDraftTip')"
                  class="vp-ib"
                  variant="text"
                  severity="secondary"
                  size="small"
                  data-a="delete-draft"
                  :aria-label="t('ver.deleteDraft')"
                  :disabled="!!held"
                  @click="versions.remove(d.n)"
                >
                  <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5M7 7v4M9 7v4" /></svg>
                </Button>
              </div>
            </div>
          </TransitionGroup>
          <div v-if="!versions.archived.length" class="vp-empty vp-mu">{{ t('ver.archiveNone') }}</div>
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
      <span class="vp-pinc"><span v-if="v.n === versions.pinned" v-tooltip.bottom="t('ver.pinnedTip')" class="vp-pin" tabindex="0">{{ t('ver.pinnedTag') }}</span></span>
      <span class="vp-slot">
      <span v-if="v.n === versions.live" class="vp-tag">{{ t('ver.liveTag') }}</span>
      <span v-else-if="v.n === versions.goingLive" class="vp-tag">{{ t('ver.goingTag') }}</span>
      <span v-else v-tooltip.bottom="held && !doing('back', v.n) ? t(held === 'offline' ? 'ver.offlineLive' : 'ver.busy') : undefined" :tabindex="held && !doing('back', v.n) ? 0 : undefined" class="vp-w">
        <Button
          v-tooltip.bottom="held ? undefined : t('ver.rollBackTip', { v: v.n })"
          class="vp-accent"
          size="small"
          data-a="roll-back"
          :disabled="!!held"
          :aria-busy="doing('back', v.n) || undefined"
          @click="versions.rollBack(v.n)"
        >
          <i v-if="doing('back', v.n)" class="vp-spin" aria-hidden="true" />
          <svg v-else viewBox="0 0 24 24" aria-hidden="true"><path d="M9 14 4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" /></svg>
          <span>{{ doing('back', v.n) ? t('ver.backIng') : t('ver.rollBack') }}</span>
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
.vp-empty {
  padding: 4px 6px 2px;
}
.vp-conflict {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  padding: 4px 6px;
  border-radius: 5px;
  background: color-mix(in srgb, var(--warn) 10%, transparent);
  color: var(--warn);
  font-size: 11.5px;
  line-height: 1.4;
}
.vp-conflict svg {
  margin-top: 1px;
}
.vp-spin {
  width: 12px;
  height: 12px;
  flex: none;
  box-sizing: border-box;
  border: 2px solid color-mix(in srgb, currentColor 25%, transparent);
  border-top-color: currentColor;
  border-radius: 50%;
  animation: vp-spin 0.8s linear infinite;
}
@keyframes vp-spin {
  to {
    transform: rotate(360deg);
  }
}
@media (prefers-reduced-motion: reduce) {
  .vp-spin {
    animation: none;
  }
}
.vp :deep(.p-button.vp-small) {
  height: 22px;
  padding: 0 8px;
  font-size: 11.5px;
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
/* the button at work keeps its full colour: it is busy, not unavailable */
.vp :deep(.p-button[aria-busy='true']:disabled) {
  opacity: 1;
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
/* a part that unfolds: its height from 0 to its content, fading in with it */
.vp-fold {
  display: grid;
  grid-template-rows: 0fr;
  opacity: 0;
  transition:
    grid-template-rows var(--motion) var(--ease),
    opacity var(--motion) var(--ease);
}
.vp-fold[data-on] {
  grid-template-rows: 1fr;
  opacity: 1;
}
.vp-foldi {
  min-height: 0;
  overflow: hidden;
}
.vp-askc {
  display: flex;
  gap: 6px;
  padding-top: 4px;
}
.vp-why {
  flex: 1;
  min-width: 0;
  height: 26px;
  box-sizing: border-box;
  padding: 0 8px;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  background: var(--bg);
  color: var(--fg);
  font: inherit;
}
.vp-why:focus {
  outline: 2px solid var(--accent);
  outline-offset: -1px;
  border-color: transparent;
}
.vp-arch {
  width: 100%;
  border: 0;
  padding: 2px 0;
  background: none;
  cursor: pointer;
  border-radius: 4px;
  font-family: inherit;
  text-align: left;
}
.vp-arch:hover {
  color: var(--fg);
}
.vp-arch:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
.vp-chev {
  transition: transform var(--motion) var(--ease);
}
.vp-chev.on {
  transform: rotate(90deg);
}
.vp-old {
  border: 1px dashed var(--border);
  border-radius: 6px;
  padding: 6px 8px;
  margin: 4px 0 8px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.vp-old .vp-title {
  color: var(--muted);
}
.vp-note {
  font-style: italic;
  overflow-wrap: anywhere;
}
/* a card that leaves fades and folds, the ones below close up */
.vpl-enter-active,
.vpl-leave-active {
  transition:
    opacity var(--motion) var(--ease),
    transform var(--motion) var(--ease),
    max-height var(--motion) var(--ease),
    margin var(--motion) var(--ease),
    padding var(--motion) var(--ease),
    border-width var(--motion) var(--ease);
  overflow: hidden;
  max-height: 260px;
}
/* folded to nothing: its padding and border go too, so nothing is left to snap away */
.vpl-enter-from,
.vpl-leave-to {
  opacity: 0;
  transform: translateY(-4px);
  max-height: 0;
  margin-top: 0;
  margin-bottom: 0;
  padding-top: 0;
  padding-bottom: 0;
  border-top-width: 0;
  border-bottom-width: 0;
}
.vpl-move {
  transition: transform var(--motion) var(--ease);
}
@media (prefers-reduced-motion: reduce) {
  .vp-fold,
  .vp-chev,
  .vpl-enter-active,
  .vpl-leave-active,
  .vpl-move {
    transition: none;
  }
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
