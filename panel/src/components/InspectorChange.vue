<script setup lang="ts">
// The inspector while a draft is reviewed (it shows the review, not the step): before the first
// change the draft's title and reason; on a change, where it is, what it does in words, before →
// after, the script's lines as a diff (− red, + green), and the steps of this run that would
// decide differently (each jumps the timeline there; hits in other runs or incidents are counted).
// A change never verified has 驗證 (the draft is replayed on the kept frames). Below, every change:
// a click goes to it; then how the check went, and decisions no change explains.
import Button from 'primevue/button'
import { computed, watchEffect } from 'vue'
import { useI18n } from 'vue-i18n'
import type { ChangeHit, DraftChange } from '../api/contract'
import { keyHtml, vTooltip } from '../directives/tooltip'
import { useCode } from '../stores/code'
import { useInspector } from '../stores/inspector'
import { useReview } from '../stores/review'
import { useRun } from '../stores/run'
import { useVersions } from '../stores/versions'
import InspectorScroll from './InspectorScroll.vue'
import LoadingSpin from './LoadingSpin.vue'

const { t } = useI18n()
const review = useReview()
const run = useRun()
const ins = useInspector()
const versions = useVersions()
const code = useCode()

const d = computed(() => review.draft)
const c = computed<DraftChange | null>(() => review.changes[review.at] ?? null)
const total = computed(() => review.changes.length)

watchEffect(() => {
  if (!d.value) return
  ins.head = {
    icon: 'review',
    title: t('rv.title', { n: review.number }),
    sub: c.value ? t('rv.sub', { i: review.at + 1, n: total.value, p: c.value.place }) : t('rv.sub0', { n: total.value }, total.value),
  }
})

const show = (v: unknown): string => (v === null || v === undefined ? t('rv.none') : typeof v === 'string' ? v : JSON.stringify(v))
/** what the change is about: its fields' labels, else its sentence */
const label = (x: DraftChange) => (x.fields.length ? x.fields.map((f) => f.label).join(', ') : x.summary.text)
/** before → after, one pair per changed field */
const pairs = (x: DraftChange): [string, string][] => x.fields.map((f) => [show(f.before), show(f.after)])
/** where it is: a scenario setting has no node, and the canvas' corner mark points to it */
const where = (x: DraftChange) => (x.scope === 'scenario' ? t('rv.scnWhere') : x.place)
/** the template files it reads (a node) or is (a template change) */
const files = (x: DraftChange) => (x.scope === 'code' ? [] : (x.files ?? []).map((f) => f.path))
/** a line of its diff; code keeps its indentation, which is part of it */
const line = (x: DraftChange, [sign, text]: DraftChange['raw']['lines'][number]) =>
  x.scope === 'code' ? `${sign} ${text.trimEnd()}` : sign === ' ' ? text.trim() : `${sign} ${text.trim()}`
/** a change that cannot have touched a recorded frame: a new event, a scenario setting */
const later = (x: DraftChange) => (x.kind === 'new' && x.scope === 'event') || x.scope === 'scenario'

/** this run's steps the change decides differently (a hit of another run or an incident is not here) */
function steps(x: DraftChange): number[] {
  const id = run.doc?.run?.id
  const out: number[] = []
  for (const h of x.hits ?? []) {
    if (!('run' in h) || (h as Extract<ChangeHit, { run: string }>).run !== id) continue
    // (a long run has steps that are not held: those are gone to as well)
    if (!out.includes(h.seq) && (run.full || run.steps.some((s) => s.seq === h.seq))) out.push(h.seq)
  }
  return out
}
const hits = computed(() => (c.value ? steps(c.value) : []))
/** frames that decide differently and cannot be jumped to: another run's, or an incident's */
const elsewhere = computed(() => (c.value?.hits?.length ?? 0) - hits.value.length)
const verify = computed(() => d.value?.verify ?? null)
const verifying = computed(() => review.number !== null && versions.verifying.has(review.number))
function verifyNow(): void {
  if (review.number !== null) void versions.verify(review.number)
}
</script>

<template>
  <div v-if="d" class="iv ic">
    <InspectorScroll>
      <template v-if="!c">
        <p class="ic-note">{{ d.title }}</p>
        <p v-if="d.why" class="ic-note">{{ t('ver.why', { w: d.why }) }}</p>
        <p class="ic-note key-text" v-html="keyHtml(t('rv.start'))" />
        <LoadingSpin v-if="verifying" class="ic-vf" data-a="verifying" :delay="0" :size="11" :word="t('rv.verifying')" />
      </template>
      <div v-else class="ic-card" :data-n="c.n" :data-i="review.at + 1" :data-of="review.changes.length">
        <div class="ic-k">
          <span class="ic-kind" :class="c.kind">{{ t(`rv.kind.${c.kind}`) }}</span>
          <b>{{ label(c) }}</b>
        </div>
        <div class="ic-where">
          <span class="ic-mu">{{ t('rv.where') }}</span> {{ where(c) }} <span v-if="c.path" class="ic-mu ic-path">{{ c.path }}</span>
        </div>
        <p class="ic-say">{{ c.summary.text }}</p>
        <div v-for="(p, k) in pairs(c)" :key="k" class="ic-ba">
          <span v-if="c.fields.length > 1" class="ic-mu ic-fl">{{ c.fields[k].label }}</span>
          <del>{{ p[0] }}</del>
          <ins>{{ p[1] }}</ins>
        </div>
        <div v-if="files(c).length" class="ic-mu ic-files">{{ t('rv.tplFiles', { f: files(c).join(t('ver.placeSep')) }) }}</div>
        <div v-if="c.raw.lines.length" class="ic-raw" :aria-label="t('rv.raw')" role="group">
          <div class="ctx">{{ c.raw.path }}</div>
          <div v-for="(l, k) in c.raw.lines" :key="k" :class="l[0] === '+' ? 'pl' : l[0] === '-' ? 'mi' : 'ctx'" v-text="line(c, l)" />
        </div>
        <!-- the whole file, as it is in the draft (a removed one is not in it) -->
        <div v-if="c.scope === 'code' && c.kind !== 'removed'">
          <Button variant="link" size="small" class="own-code" data-a="code" :label="t('trust.see')" @click="void code.openFile(`draft/${review.number}`, c.path)" />
        </div>
        <LoadingSpin v-if="verifying" class="ic-vf" data-a="verifying" :delay="0" :size="11" :word="t('rv.verifying')" />
        <div v-else-if="c.hits === null" class="ic-vf">
          <span>{{ t('rv.unverifiedHits') }}</span>
          <button
            v-tooltip.top="t(versions.untrusted ? 'trust.first' : 'ver.verifyBtnTip')"
            type="button"
            class="ic-step"
            data-a="verify"
            :aria-disabled="versions.untrusted || undefined"
            @click="verifyNow"
          >
            {{ t('ver.verifyBtn') }}
          </button>
        </div>
        <div v-else-if="c.hits.length" class="ic-vf chg">
          <span>{{ t('rv.hits', { n: c.hits.length }, c.hits.length) }}</span>
          <button
            v-for="h in hits.slice(0, 4)"
            :key="h"
            v-tooltip.top="t('rv.hitTip')"
            type="button"
            class="ic-step"
            :data-seq="h"
            @click="run.goSeq(h)"
          >
            #{{ h }}
          </button>
          <span v-if="elsewhere > 0" class="ic-mu">{{ t('rv.hitsMore', { n: elsewhere }, elsewhere) }}</span>
        </div>
        <div v-else class="ic-vf same">{{ later(c) ? t('rv.hitsLater') : t('rv.noHits') }}</div>
      </div>
      <div class="sec">{{ t('rv.all') }} <span class="n">{{ total }}</span></div>
      <button
        v-for="(x, j) in review.changes"
        :key="j"
        v-tooltip.top="{ value: t('rv.jumpTip', { p: x.place }), showDelay: 300 }"
        type="button"
        class="ic-row"
        :class="{ on: j === review.at }"
        :aria-current="j === review.at || undefined"
        @click="review.go(j)"
      >
        <i class="ic-dot" :class="{ seen: review.seen.has(j) }" aria-hidden="true" />
        <span class="ic-no">{{ j + 1 }}</span>
        <span class="ic-rs">{{ x.place }} · {{ label(x) }}</span>
        <span v-if="pairs(x).length" class="ic-rv"><del>{{ pairs(x)[0][0] }}</del><ins>{{ pairs(x)[0][1] }}</ins></span>
      </button>
      <template v-if="verify">
        <div class="ic-vf" :class="verify.changed ? 'chg' : 'same'" data-a="foot">
          {{ t('rv.verifyFoot', { b: verify.checked, n: verify.changed }, verify.changed) }}
        </div>
        <p v-if="d.unattributed.length" class="ic-note" data-a="unattributed">{{ t('rv.footUn', { n: d.unattributed.length }, d.unattributed.length) }}</p>
      </template>
      <div v-else-if="!verifying" class="ic-vf" data-a="foot">{{ t('ver.unverified') }}</div>
    </InspectorScroll>
  </div>
</template>

<style scoped>
.ic-note {
  margin: 4px 0;
  font-size: 12px;
  color: var(--muted);
}
.ic-card {
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 8px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  background: var(--bg);
}
.ic-k {
  display: flex;
  align-items: center;
  gap: 6px;
}
.ic-k b {
  font-weight: 600;
}
.ic-kind {
  font-size: 10.5px;
  line-height: 16px;
  padding: 0 6px;
  border-radius: 8px;
  background: var(--review);
  color: #fff;
  font-weight: 600;
  flex: none;
}
:root.dark .ic-kind {
  color: #10131a;
}
.ic-where {
  font-size: 12px;
}
.ic-mu {
  color: var(--muted);
}
.ic-say {
  margin: 0;
  font-size: 12.5px;
}
.ic-ba,
.ic-rv {
  display: flex;
  align-items: center;
  gap: 3px;
  flex-wrap: wrap;
}
.ic del,
.ic ins {
  border-radius: 3px;
  padding: 0 3px;
  font-size: 12px;
}
.ic del {
  background: color-mix(in srgb, var(--danger) 15%, transparent);
  color: var(--muted);
  text-decoration: line-through;
}
.ic ins {
  background: color-mix(in srgb, var(--ok) 20%, transparent);
  color: var(--fg);
  text-decoration: none;
  font-weight: 600;
}
.ic-raw {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11.5px;
  line-height: 1.5;
  border: 1px solid var(--border);
  border-radius: 6px;
  overflow: auto;
  white-space: pre;
}
.ic-raw > div {
  padding: 0 8px;
}
.ic-raw .ctx {
  color: var(--muted);
  background: color-mix(in srgb, var(--fg) 4%, transparent);
}
.ic-raw .mi {
  background: color-mix(in srgb, var(--danger) 14%, transparent);
}
.ic-raw .pl {
  background: color-mix(in srgb, var(--ok) 18%, transparent);
}
.ic-vf {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
  font-size: 11.5px;
  color: var(--muted);
}
.ic-vf.chg {
  color: var(--warn);
}
.ic-vf.same {
  color: var(--ok);
}
.ic-step {
  height: 22px;
  padding: 0 8px;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  background: var(--card);
  color: var(--fg);
  font: inherit;
  font-size: 11.5px;
  cursor: pointer;
}
.ic-step[aria-disabled='true'] {
  opacity: 0.45;
  cursor: default;
}
.ic-step:not([aria-disabled='true']):hover {
  background: color-mix(in srgb, var(--fg) 7%, var(--card));
}
.ic-path,
.ic-files {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11px;
  overflow-wrap: anywhere;
}
.ic-fl {
  font-size: 11.5px;
  margin-right: 2px;
}
.ic-row {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  min-height: 28px;
  padding: 0 6px;
  border: 0;
  border-radius: 5px;
  background: none;
  color: var(--fg);
  font: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}
.ic-row:hover {
  background: color-mix(in srgb, var(--fg) 5%, transparent);
}
.ic-row.on {
  background: color-mix(in srgb, var(--fg) 10%, transparent);
}
.ic-dot {
  width: 8px;
  height: 8px;
  flex: none;
  border-radius: 50%;
  background: var(--border-strong);
}
.ic-dot.seen {
  background: var(--ok);
}
.ic-no {
  width: 12px;
  flex: none;
  font-size: 11px;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}
.ic-rs {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ic-rv {
  flex: none;
  flex-wrap: nowrap;
  white-space: nowrap;
}
.ic-rv del,
.ic-rv ins {
  font-size: 11px;
}
</style>
