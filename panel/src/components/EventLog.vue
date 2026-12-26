<script setup lang="ts">
// The event log above the timeline. Every row has the same two number columns (time, step) and
// then its words; each state the run entered heads a section, and the head of the section at the
// top stays pinned over the list. Repeats are one row with a ×N. Only the rows in view exist as
// elements (@tanstack/vue-virtual). At its end the list follows the run; scrolled up it stays put
// and counts what arrives.
import Button from 'primevue/button'
import { useVirtualizer } from '@tanstack/vue-virtual'
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useFilterAnchor } from '../composables/useFilterAnchor'
import { useTailFollow } from '../composables/useTailFollow'
import { vTooltip } from '../directives/tooltip'
import { markColumns, parseFilter, type Piece } from '../domain/logFilter'
import type { LogLine, Row } from '../domain/logLines'
import { formatDuration } from '../domain/timelineBands'
import { useInspector } from '../stores/inspector'
import { useLayout } from '../stores/layout'
import { useLog } from '../stores/log'
import { useRun } from '../stores/run'
import LogFilter from './LogFilter.vue'
import { LOG_ICONS, type LogIcon } from './logIcons'

const emit = defineEmits<{ close: [] }>()

/** row heights, px: a line, and a section head (6 px of air above its 22) */
const LINE_H = 22
const HEAD_H = 28
/** air above the first row and below the last */
const EDGE = 4

const { t, locale } = useI18n()
const log = useLog()
const run = useRun()
const layout = useLayout()
const inspector = useInspector()

const scroller = ref<HTMLElement | null>(null)
const filterBar = ref<InstanceType<typeof LogFilter> | null>(null)

/** where row `p` starts: the rows above it, the heads among them a little taller */
function topOf(p: number): number {
  const heads = log.place(p).heads - (log.rows[p]?.type === 'head' ? 1 : 0)
  return EDGE + p * LINE_H + heads * (HEAD_H - LINE_H)
}

const list = useVirtualizer(
  computed(() => {
    const rows = log.rows
    return {
      count: rows.length,
      getScrollElement: () => scroller.value,
      estimateSize: (p: number) => (rows[p]?.type === 'head' ? HEAD_H : LINE_H),
      overscan: 6,
      paddingStart: EDGE,
      paddingEnd: EDGE,
      // a row brought into view at the top lands below the pinned head
      scrollPaddingStart: HEAD_H,
      onChange: changed,
    }
  }),
)

/** the scrollbar's width: the pinned head stops short of it */
const bar = ref(0)
/** which way the reader last turned the wheel */
let wheel: 1 | -1 | 0 = 0
function changed(): void {
  follow.scrolled()
  const el = scroller.value
  if (el) bar.value = el.offsetWidth - el.clientWidth
  void more()
}
function onWheel(e: WheelEvent): void {
  wheel = e.deltaY < 0 ? -1 : 1
  // at the end of the list the wheel scrolls nothing, so nothing else would say so
  void more()
}
/** Past the top the stretch before is read, past the bottom of an older one the stretch after; the
 * line that was at that end stays there. A filtered list has the whole run already. */
let reading = false
async function more(): Promise<void> {
  const el = scroller.value
  if (!el || !wheel || log.active || reading) return
  const up = wheel < 0
  if (up ? el.scrollTop > 2 : !run.back || el.scrollTop + el.clientHeight < el.scrollHeight - 2) return
  const seq = log.rows[up ? 0 : log.rows.length - 1]?.line.seq
  const read = seq !== undefined && run.shift(up ? -1 : 1)
  if (!read) return
  reading = true
  log.stick = false
  await read
  await nextTick()
  const p = log.rows.findIndex((r) => r.line.seq >= seq)
  if (p >= 0) list.value.scrollToIndex(p, { align: up ? 'start' : 'end' })
  // one stretch for one turn of the wheel: what is left of its spin does not ask for the next
  setTimeout(() => {
    reading = false
    wheel = 0
  }, 250)
}

const follow = useTailFollow(scroller, () => list.value, log, () => log.shownCount)

// -- what each row is ------------------------------------------------------------------------------

const ICON_OF: Partial<Record<string, LogIcon>> = { error: 'error', warn: 'alert', wait: 'clock', start: 'info' }
const iconOf = (l: LogLine): LogIcon => ICON_OF[l.level] ?? ICON_OF[l.kind] ?? 'bolt'

const terms = computed(() => parseFilter(log.text))
/** the three columns, cut where the filter's words light up */
function columns(l: LogLine): Piece[][] {
  const c = log.cols(l)
  return log.active ? markColumns(c, terms.value) : c.map((text) => (text ? [{ text, hit: false }] : []))
}

function sectionName(l: LogLine): string {
  return l.key === 'log.enter' ? String(l.args.s) : log.say(l)
}
function sectionNote(r: Extract<Row, { type: 'head' }>): string {
  return t('log.sectionMeta', { n: log.active ? `${r.matched} / ${r.count}` : r.count, d: formatDuration(r.dwellMs) })
}

/** the time and step drawn faint where they repeat the row above */
function repeated(p: number): { time: boolean; step: boolean } {
  const a = log.rows[p - 1]
  const b = log.rows[p]
  if (!a || !b) return { time: false, step: false }
  const ca = log.cols(a.line)
  const cb = log.cols(b.line)
  return { time: ca[0] === cb[0], step: ca[1] === cb[1] }
}

/** the row covers the step on screen */
function isNow(r: Row): boolean {
  const v = run.index
  return r.type === 'head' ? r.line.i === v : r.line.i <= v && v <= r.last.i
}
function isPicked(r: Row): boolean {
  const s = log.selected
  if (!s) return false
  return r.line === s || (r.type === 'line' && r.times > 1 && r.line.i <= s.i && s.i <= r.last.i && r.line.key === s.key)
}

// -- the one tab stop --------------------------------------------------------------------------------

/** the row the arrow keys stand on: the one moved to, else the line last opened, else the newest */
const cursor = ref<number | null>(null)
const current = computed(() => {
  const n = log.rows.length
  if (!n) return -1
  if (cursor.value != null && cursor.value < n) return cursor.value
  return log.selected ? log.rowOfLine(log.selected) : n - 1
})
watch([() => log.text, () => log.off], () => {
  cursor.value = null
  log.selected = null
})

const rendered = computed(() => {
  const out = list.value.getVirtualItems().map((v) => ({ p: v.index, y: v.start }))
  // the cursor row stays an element when scrolled away: it is the tree's active descendant
  const c = current.value
  if (c >= 0 && !out.some((x) => x.p === c)) out.push({ p: c, y: topOf(c) })
  return out
})

// -- going to a step ---------------------------------------------------------------------------------

/** set while the list itself moved the step: it is already showing it */
let fromList = false
function open(p: number): void {
  const r = log.rows[p]
  if (!r) return
  log.selected = r.line
  fromList = true
  if (r.line.i === run.last && !run.back) run.end() // this run's newest step, never another run
  else log.goLine(r.line)
  // an event's line features that event's rule, after the step change resets the inspector
  const k = r.line.kind
  const e = k === 'fire' || k === 'refuse' ? String(r.line.args.e) : null
  void nextTick(() => {
    fromList = false
    if (e !== null) inspector.pick = e
  })
  if (!layout.inspectorOpen) {
    layout.open()
    layout.flash()
  }
}
// the step on screen moved elsewhere: its row is brought to the middle when it is out of view
watch(
  () => run.index,
  (v) => {
    if (fromList || reading || run.follow) return
    void nextTick(() => {
      const p = log.rowOf(v)
      const r = list.value.range
      if (p >= 0 && (!r || p <= r.startIndex || p >= r.endIndex)) list.value.scrollToIndex(p, { align: 'center' })
    })
  },
)

const KEYS: Record<string, (p: number, last: number, page: number) => number> = {
  ArrowDown: (p) => p + 1,
  ArrowUp: (p) => p - 1,
  Home: () => 0,
  End: (_p, last) => last,
  PageDown: (p, _l, page) => p + page,
  PageUp: (p, _l, page) => p - page,
}
/** Ctrl+F anywhere in the log: the filter box */
function onLogKey(e: KeyboardEvent): void {
  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'f') {
    e.preventDefault()
    e.stopPropagation()
    filterBar.value?.focus()
  }
}
function onKey(e: KeyboardEvent): void {
  // Esc in the list closes the log (the keyboard goes back to its button)
  if (e.target === scroller.value && e.key === 'Escape' && !e.altKey && !e.ctrlKey && !e.metaKey) {
    e.preventDefault()
    e.stopPropagation()
    emit('close')
    return
  }
  if (e.target !== scroller.value || e.altKey || e.ctrlKey || e.metaKey) return
  const last = log.rows.length - 1
  if (last < 0) return
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault()
    e.stopPropagation()
    open(current.value)
    return
  }
  const move = KEYS[e.key]
  if (!move) return
  e.preventDefault()
  e.stopPropagation()
  const page = Math.max(1, Math.floor((scroller.value?.clientHeight ?? 0) / LINE_H) - 1)
  const to = Math.min(last, Math.max(0, move(current.value, last, page)))
  cursor.value = to
  list.value.scrollToIndex(to, { align: 'auto' })
}
function onRow(p: number): void {
  cursor.value = p
  scroller.value?.focus({ preventScroll: true })
  open(p)
}
/** ↓ in the filter box: into the list */
function intoList(): void {
  if (!log.rows.length) return
  scroller.value?.focus({ preventScroll: true })
  cursor.value = current.value
  list.value.scrollToIndex(current.value, { align: 'auto' })
}

// -- the pinned head ---------------------------------------------------------------------------------

/** the head of the section the top row belongs to; none while that head itself is in place */
const pinned = computed(() => {
  const v = list.value
  const r = v.range
  if (!r || !log.rows.length) return null
  const top = r.startIndex
  const isHead = log.rows[top]?.type === 'head'
  // a line's position in its section counts back to its head
  const h = isHead ? top : top - log.place(top).pos
  if (isHead && topOf(top) >= (v.scrollOffset ?? 0)) return null
  return log.rows[h]?.type === 'head' ? h : null
})
function onPinned(): void {
  const h = pinned.value
  if (h == null) return
  list.value.scrollToOffset(topOf(h))
  onRow(h)
}

// -- filtering and back ------------------------------------------------------------------------------

useFilterAnchor({
  filtering: () => log.active,
  following: () => log.stick,
  topLine: () => {
    const r = list.value.range
    return r ? (log.rows[r.startIndex]?.line ?? null) : null
  },
  restore: (to) => {
    if (to === 'end') {
      log.stick = true
      follow.toEnd()
    } else list.value.scrollToIndex(log.rowOfLine(to), { align: 'start' })
  },
})

// -- the header's count, the gutter, nothing to show -----------------------------------------------

const count = computed(() => {
  const n = log.rows.length
  const fmt = (x: number) => x.toLocaleString(locale.value)
  const r = list.value.range
  const a = n && r ? Math.min(n, r.startIndex + 1) : 0
  const b = n && r ? Math.min(n, r.endIndex + 1) : 0
  const total = log.lines.length
  const tail = log.active ? t('log.linesMatch', { m: fmt(log.shownCount), t: fmt(total) }) : t('log.linesAll', { t: fmt(total) })
  return t('log.rows', { a: fmt(a), b: fmt(b), n: fmt(n) }) + tail
})
const countTip = computed(() => t('log.countTip', { n: log.shownCount.toLocaleString(locale.value), t: log.lines.length.toLocaleString(locale.value) }, log.shownCount))

const gutter = computed(() => ({
  '--evl-bar': `${bar.value}px`,
  '--evl-time': `max(44px, calc(${log.widths.time + 1}ch + 4px))`,
  '--evl-step': `max(44px, calc(${log.widths.step + 1}ch + 4px))`,
}))

const empty = computed(() => {
  if (log.rows.length) return null
  // a scenario that cannot be read says so in one line, not as an empty run
  if (!run.doc && run.error) return { text: t('canvas.errShort'), clear: false, error: true }
  if (!log.lines.length) return { text: t('log.empty'), clear: false }
  if (log.off.length === 3) return { text: t('log.noneLevels'), clear: true }
  const q = log.text.trim()
  return { text: q ? t('log.noneQ', { q }) : t('log.none'), clear: true }
})
function clearAll(): void {
  log.clear()
  filterBar.value?.focus()
}

defineExpose({ focus: () => filterBar.value?.focus() })
void nextTick(() => filterBar.value?.focus())
</script>

<template>
  <section class="evl" :aria-label="t('log.region')" :style="gutter" @keydown="onLogKey">
    <LogFilter ref="filterBar" :count="count" :count-tip="countTip" @close="emit('close')" @down="intoList" />
    <div class="evl-frame">
      <div
        ref="scroller"
        v-tooltip.top="t('log.keys')"
        class="evl-list"
        role="tree"
        tabindex="0"
        :aria-label="t('log.tree')"
        @wheel.passive="onWheel"
        :aria-activedescendant="current >= 0 ? `log-row-${current}` : undefined"
        @keydown="onKey"
      >
        <div class="evl-sizer" :style="{ height: `${list.getTotalSize()}px` }">
          <div
            v-for="{ p, y } in rendered"
            :id="`log-row-${p}`"
            :key="p"
            role="treeitem"
            :aria-level="log.place(p).level"
            :aria-posinset="log.place(p).pos"
            :aria-setsize="log.place(p).size"
            :aria-expanded="log.rows[p].type === 'head' ? 'true' : undefined"
            :aria-selected="isPicked(log.rows[p])"
            :data-step="log.rows[p].line.i"
            :data-mark="`log:${log.rows[p].line.seq}:${log.rows[p].type}:${log.rows[p].line.key}`"
            :data-mark-name="t('mk.logRow', { n: log.rows[p].line.seq, x: log.rows[p].type === 'head' ? sectionName(log.rows[p].line) : log.cols(log.rows[p].line)[2] })"
            class="evl-row"
            :class="{
              'evl-row--head': log.rows[p].type === 'head',
              'evl-row--warn': log.rows[p].type === 'line' && log.rows[p].line.level === 'warn',
              'evl-row--error': log.rows[p].type === 'line' && log.rows[p].line.level === 'error',
              'evl-row--now': isNow(log.rows[p]),
              'evl-row--picked': isPicked(log.rows[p]),
              'evl-row--cursor': p === current,
            }"
            :style="{ transform: `translateY(${y}px)` }"
            v-tooltip.top="log.rows[p].line.raw ?? null"
            @click="onRow(p)"
          >
            <template v-for="r in [log.rows[p]]" :key="p">
              <template v-if="r.type === 'head'">
                <span class="evl-time" :class="{ 'evl-again': repeated(p).time }">{{ log.cols(r.line)[0] }}</span>
                <span class="evl-step" :class="{ 'evl-again': repeated(p).step }">{{ log.cols(r.line)[1] }}</span>
                <span class="evl-main">
                  <b class="evl-name">{{ sectionName(r.line) }}</b>
                  <template v-if="!log.active">
                    <span v-if="r.warns" v-tooltip.top="t('log.badgeWarn', { n: r.warns })" class="evl-badge evl-badge--warn">
                      <svg viewBox="0 0 16 16" aria-hidden="true"><path v-for="d in LOG_ICONS.alert" :key="d" :d="d" /></svg>{{ r.warns }}
                    </span>
                    <span v-if="r.errors" v-tooltip.top="t('log.badgeError', { n: r.errors })" class="evl-badge evl-badge--error">
                      <svg viewBox="0 0 16 16" aria-hidden="true"><path v-for="d in LOG_ICONS.error" :key="d" :d="d" /></svg>{{ r.errors }}
                    </span>
                  </template>
                  <span class="evl-note">{{ sectionNote(r) }}</span>
                </span>
              </template>
              <template v-else>
                <template v-for="(c, k) in [columns(r.line)]" :key="k">
                  <span class="evl-time" :class="{ 'evl-again': repeated(p).time }"><template v-for="(s, j) in c[0]" :key="j"><mark v-if="s.hit">{{ s.text }}</mark><template v-else>{{ s.text }}</template></template></span>
                  <span class="evl-step" :class="{ 'evl-again': repeated(p).step }"><template v-for="(s, j) in c[1]" :key="j"><mark v-if="s.hit">{{ s.text }}</mark><template v-else>{{ s.text }}</template></template></span>
                  <span class="evl-main">
                    <svg class="evl-icon" viewBox="0 0 16 16" aria-hidden="true"><path v-for="d in LOG_ICONS[iconOf(r.line)]" :key="d" :d="d" /></svg>
                    <span class="evl-words"><template v-for="(s, j) in c[2]" :key="j"><mark v-if="s.hit">{{ s.text }}</mark><template v-else>{{ s.text }}</template></template></span>
                    <b v-if="r.times > 1" v-tooltip.top="t('log.repeat', { n: r.times })" class="evl-times">×{{ r.times }}</b>
                  </span>
                </template>
              </template>
            </template>
          </div>
        </div>
      </div>
      <!-- the head of the section at the top, laid over the list -->
      <div
        v-if="pinned != null"
        class="evl-row evl-row--head evl-pin"
        data-testid="log-pin"
        :data-step="log.rows[pinned].line.i"
        aria-hidden="true"
        @click="onPinned"
      >
        <template v-for="r in [log.rows[pinned]]" :key="pinned">
          <span class="evl-time">{{ log.cols(r.line)[0] }}</span>
          <span class="evl-step">{{ log.cols(r.line)[1] }}</span>
          <span class="evl-main">
            <b class="evl-name">{{ sectionName(r.line) }}</b>
            <span v-if="r.type === 'head'" class="evl-note">{{ sectionNote(r) }}</span>
          </span>
        </template>
      </div>
      <Button
        v-if="log.fresh > 0"
        class="evl-new"
        data-testid="log-new"
        variant="outlined"
        severity="secondary"
        size="small"
        @click="follow.catchUp()"
      >
        <svg viewBox="0 0 16 16" aria-hidden="true"><path v-for="d in LOG_ICONS.down" :key="d" :d="d" /></svg>
        <span>{{ t('log.fresh', { n: log.fresh }) }}</span>
      </Button>
    </div>
    <div v-if="empty" class="evl-empty" :class="{ 'evl-empty--error': empty.error }" role="status" data-testid="log-none">
      <span>{{ empty.text }}</span>
      <Button v-if="empty.clear" class="evl-clear" variant="outlined" severity="secondary" size="small" @click="clearAll">{{ t('log.clear') }}</Button>
    </div>
  </section>
</template>

<style scoped>
/* Measured from the approved look: rows 22 px, heads 28 px with 6 px of air, number columns at
   least 44 px and right-aligned, a 2 px bar on warnings and errors over a 9 % tint. */
.evl {
  --evl-band: color-mix(in srgb, var(--fg) 4%, transparent);
  --evl-faint: color-mix(in srgb, var(--muted) 75%, transparent);
  --evl-hover: color-mix(in srgb, var(--fg) 6%, transparent);
  position: relative;
  flex: none;
  height: var(--logh, 156px);
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-top: 1px solid var(--border);
  background: var(--bg);
  font-size: 12px;
}
.evl-frame {
  position: relative;
  flex: 1;
  min-height: 0;
  display: flex;
}
.evl-list {
  flex: 1;
  min-width: 0;
  overflow: hidden auto;
  overflow-anchor: none;
  outline: none;
}
.evl-list:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
.evl-sizer {
  position: relative;
  contain: layout style;
}

/* a row: the number columns, then the words */
.evl-row {
  position: absolute;
  inset: 0 0 auto 0;
  height: 22px;
  box-sizing: border-box;
  display: grid;
  grid-template-columns: var(--evl-time) var(--evl-step) minmax(0, 1fr);
  align-items: stretch;
  line-height: 22px;
  white-space: nowrap;
  cursor: pointer;
}
.evl-row:hover {
  background-color: var(--evl-hover);
}
.evl-list:focus-visible .evl-row--cursor {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
.evl-time,
.evl-step {
  overflow: hidden;
  padding-right: 4px;
  text-align: right;
  font-variant-numeric: tabular-nums;
  color: var(--evl-faint);
}
.evl-step {
  margin-right: 8px;
}
.evl-again {
  opacity: 0.4;
}
.evl-main {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 12px 0 10px;
  border-left: 1px solid var(--border);
  overflow: hidden;
}
/* a line hangs under its head: indented past a thin guide */
.evl-row:not(.evl-row--head) .evl-main {
  padding-left: 26px;
  background: linear-gradient(var(--border), var(--border)) 15px 0 / 1px 100% no-repeat;
}
.evl-icon {
  flex: none;
  width: 12px;
  height: 12px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.4;
  stroke-linecap: round;
  stroke-linejoin: round;
  color: var(--evl-faint);
}
.evl-words {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}
.evl-row mark {
  border-radius: 2px;
  color: inherit;
  background: color-mix(in srgb, var(--warn) 35%, transparent);
}
.evl-times {
  flex: none;
  margin-left: auto;
  padding: 0 6px;
  height: 16px;
  line-height: 16px;
  border-radius: 8px;
  font-size: 11px;
  font-weight: 400;
  font-variant-numeric: tabular-nums;
  color: var(--evl-faint);
  background: var(--evl-band);
}

/* warnings and errors: tinted, the bar where the guide line was, icon and words in colour */
.evl-row--warn {
  --evl-tone: var(--warn);
}
.evl-row--error {
  --evl-tone: var(--danger);
}
.evl-row--warn,
.evl-row--error {
  background-color: color-mix(in srgb, var(--evl-tone) 9%, transparent);
}
.evl-row--warn .evl-main,
.evl-row--error .evl-main {
  border-left: 2px solid var(--evl-tone);
  padding-left: 25px;
}
.evl-row--warn :is(.evl-icon, .evl-words),
.evl-row--error :is(.evl-icon, .evl-words) {
  color: var(--evl-tone);
}
/* the step on screen; the line last opened */
.evl-row--now {
  background-color: color-mix(in srgb, var(--accent) 12%, transparent);
}
.evl-row--picked {
  background-color: color-mix(in srgb, var(--accent) 22%, transparent);
}
.evl-row--picked .evl-main {
  border-left: 2px solid var(--accent);
}

/* a section head: 6 px of air, then a hairline over a faint band */
.evl-row--head {
  height: 28px;
  padding-top: 6px;
  line-height: 21px;
}
.evl-row--head > * {
  border-top: 1px solid var(--border);
  background: var(--evl-band);
}
.evl-row--head:hover {
  background-color: transparent;
}
.evl-row--head:hover > * {
  background: var(--evl-hover);
}
.evl-row--head.evl-row--now,
.evl-row--head.evl-row--picked {
  background-color: transparent;
}
.evl-row--head.evl-row--now > *,
.evl-row--head.evl-row--picked > * {
  background: color-mix(in srgb, var(--accent) 22%, transparent);
}
.evl-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  font-weight: 600;
  color: var(--fg);
}
.evl-note {
  flex: none;
  margin-left: auto;
  font-variant-numeric: tabular-nums;
  color: var(--evl-faint);
}
.evl-badge {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  height: 16px;
  padding: 0 6px;
  border-radius: 8px;
  font-size: 11px;
  line-height: 16px;
  font-variant-numeric: tabular-nums;
  color: var(--evl-tone);
  background: color-mix(in srgb, var(--evl-tone) 14%, transparent);
}
.evl-badge svg {
  width: 10px;
  height: 10px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
}
.evl-badge--warn {
  --evl-tone: var(--warn);
}
.evl-badge--error {
  --evl-tone: var(--danger);
}

/* the pinned head: laid over the top of the list, opaque, with a soft shadow below */
.evl-pin {
  z-index: 2;
  right: var(--evl-bar, 0px);
  background: var(--bg);
  box-shadow: 0 3px 5px -2px color-mix(in srgb, var(--fg) 25%, transparent);
}
.evl-pin > * {
  background: var(--evl-band);
}

.evl-new {
  position: absolute;
  right: 14px;
  bottom: 8px;
  z-index: 3;
  gap: 4px;
  height: 26px;
  padding: 0 10px;
  font-size: 12px;
  font-weight: 400;
  background: var(--card);
  box-shadow: 0 2px 8px color-mix(in srgb, var(--fg) 18%, transparent);
  animation: evl-rise var(--motion) var(--ease);
}
.evl-new svg {
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.4;
}
@keyframes evl-rise {
  from {
    transform: translateY(8px);
    opacity: 0;
  }
}
.evl-empty {
  position: absolute;
  inset: 37px 0 auto 0;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  font-size: 12px;
  color: var(--muted);
}
.evl-empty--error {
  color: var(--danger);
}
.evl-clear {
  height: 26px;
  padding: 0 10px;
  font-size: 12px;
  font-weight: 400;
}

/* narrow panels drop the step column */
@media (max-width: 480px) {
  .evl-row {
    grid-template-columns: var(--evl-time) minmax(0, 1fr);
  }
  .evl-step {
    display: none;
  }
  .evl-time {
    margin-right: 8px;
  }
}
</style>
