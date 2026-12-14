<script setup lang="ts">
// The event log, above the timeline: two fixed columns (time, step) and the words; one section
// per state entered, its header sticking to the top; repeats merged into one row with ×N. Only
// the rows in view are elements (a virtual list). At the bottom it follows the newest line;
// scrolled up it stays put and counts what arrived.
import Button from 'primevue/button'
import { useVirtualizer } from '@tanstack/vue-virtual'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { vTooltip } from '../directives/tooltip'
import { hits, parseFilter } from '../domain/logFilter'
import type { LogLine, Row } from '../domain/logLines'
import { formatDuration } from '../domain/timelineBands'
import { useLog } from '../stores/log'
import { useRun } from '../stores/run'
import LogFilter from './LogFilter.vue'
import { LOG_ICONS, type LogIcon } from './logIcons'

const emit = defineEmits<{ close: [] }>()

/** a row and a section header, in px (the approved demo's) */
const ROW = 22
const HEAD = 28
const OVERSCAN = 6
const PAD = 4

const { t } = useI18n()
const log = useLog()
const run = useRun()

const scroller = ref<HTMLElement | null>(null)
const filter = ref<InstanceType<typeof LogFilter> | null>(null)
const rows = computed(() => log.rows)

const virt = useVirtualizer(
  computed(() => {
    const r = rows.value
    return {
      count: r.length,
      getScrollElement: () => scroller.value,
      estimateSize: (p: number) => (r[p]?.type === 'head' ? HEAD : ROW),
      getItemKey: (p: number) => p,
      overscan: OVERSCAN,
      paddingStart: PAD,
      paddingEnd: PAD,
      // a row brought into view lands below the sticky header, not under it
      scrollPaddingStart: HEAD,
      onChange: onVirt,
    }
  }),
)
const vz = () => virt.value

// -- following the tail --------------------------------------------------------------------------

let height = -1
/** the list grows or is resized: still following means still at the end */
function onVirt(): void {
  const h = scroller.value?.clientHeight ?? 0
  if (h !== height) {
    height = h
    if (log.stick) void nextTick(toEnd)
  }
}

function atEnd(el: HTMLElement): boolean {
  return vz().getTotalSize() - el.scrollTop - el.clientHeight <= 4
}
function toEnd(): void {
  const el = scroller.value
  if (el) el.scrollTop = Math.max(el.scrollHeight, vz().getTotalSize())
}
function onScroll(): void {
  const el = scroller.value
  if (!el) return
  const end = atEnd(el)
  log.stick = end
  if (end) log.fresh = 0
}
function backToEnd(): void {
  log.stick = true
  log.fresh = 0
  const el = scroller.value
  const smooth = !matchMedia?.('(prefers-reduced-motion: reduce)').matches
  if (el) el.scrollTo({ top: Math.max(el.scrollHeight, vz().getTotalSize()), behavior: smooth ? 'smooth' : 'auto' })
}

// lines that arrive: followed at the end, counted when scrolled up
watch(
  () => log.shown.length,
  (n, o) => {
    if (n <= o) return
    if (log.stick) void nextTick(toEnd)
    else log.fresh += n - o
  },
)

// -- the row of a step, and a jump to a step -----------------------------------------------------

/** the row showing step `v`: its first row, else the last row before it */
function rowFor(v: number): number {
  const r = rows.value
  let lo = 0
  let hi = r.length
  while (lo < hi) {
    const m = (lo + hi) >> 1
    if (r[m].line.i < v) lo = m + 1
    else hi = m
  }
  return lo < r.length && r[lo].line.i === v ? lo : Math.max(0, lo - 1)
}
const sameLine = (a: Pick<LogLine, 'i' | 'kind' | 'key'>, b: LogLine) => a.i === b.i && a.kind === b.kind && a.key === b.key
function rowOfLine(l: Pick<LogLine, 'i' | 'kind' | 'key'>): number {
  const r = rows.value
  for (let p = rowFor(l.i); p < r.length && r[p].line.i <= l.i; p++) {
    const x = r[p]
    if (sameLine(l, x.line) || (x.type === 'line' && x.times > 1 && x.line.i <= l.i && x.last.i >= l.i)) return p
  }
  return rowFor(l.i)
}

/** a jump made from the list itself: the list is already there */
let own = false
function activate(p: number): void {
  const row = rows.value[p]
  if (!row) return
  const l = row.line
  log.selected = { i: l.i, kind: l.kind, key: l.key }
  own = true
  if (l.i >= run.last) run.goLive()
  else run.select(l.i)
  void nextTick(() => (own = false))
}

/** a step chosen elsewhere (the timeline, F8): the list scrolls to its row when it is out of view */
function reveal(v: number): void {
  if (!rows.value.length) return
  const p = rowFor(v)
  const r = vz().range
  if (!r || p <= r.startIndex || p >= r.endIndex) vz().scrollToIndex(p, { align: 'center' })
}
watch(
  () => run.index,
  (v) => {
    if (own || run.follow) return
    void nextTick(() => reveal(v))
  },
)

// -- the one tab stop ----------------------------------------------------------------------------

/** the row ↑ ↓ move among: the one last moved to, else the one last opened, else the newest */
const rove = ref(-1)
const active = computed(() => {
  const n = rows.value.length
  if (!n) return -1
  if (rove.value >= 0 && rove.value < n) return rove.value
  const s = log.selected
  return s ? rowOfLine(s) : n - 1
})
watch(
  () => [log.text, log.off],
  () => {
    rove.value = -1
    log.selected = null
  },
)

function moveTo(p: number): void {
  rove.value = p
  vz().scrollToIndex(p, { align: 'auto' })
}
function onKey(e: KeyboardEvent): void {
  if (e.target !== scroller.value || e.altKey || e.ctrlKey || e.metaKey) return
  const n = rows.value.length
  if (!n) return
  const p = active.value
  const page = Math.max(1, Math.floor((scroller.value?.clientHeight ?? 0) / ROW) - 1)
  let to: number
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault()
    e.stopPropagation()
    activate(p)
    return
  }
  if (e.key === 'ArrowDown') to = p + 1
  else if (e.key === 'ArrowUp') to = p - 1
  else if (e.key === 'Home') to = 0
  else if (e.key === 'End') to = n - 1
  else if (e.key === 'PageDown') to = p + page
  else if (e.key === 'PageUp') to = p - page
  else return
  e.preventDefault()
  e.stopPropagation()
  moveTo(Math.max(0, Math.min(n - 1, to)))
}
function onClick(p: number): void {
  rove.value = p
  scroller.value?.focus({ preventScroll: true })
  activate(p)
}
function fromFilter(): void {
  const n = rows.value.length
  if (!n) return
  scroller.value?.focus({ preventScroll: true })
  moveTo(active.value >= 0 ? active.value : n - 1)
}

// -- a filter remembers where the list was; clearing it goes back there ----------------------------

let saved: 'end' | Pick<LogLine, 'i' | 'kind' | 'key'> | null = null
function topLine(): Pick<LogLine, 'i' | 'kind' | 'key'> | null {
  const it = vz().getVirtualItemForOffset(vz().scrollOffset ?? 0)
  const r = it ? rows.value[it.index] : undefined
  return r ? { i: r.line.i, kind: r.line.kind, key: r.line.key } : null
}
watch(
  () => log.active,
  (on, was) => {
    if (on && !was) saved = log.stick ? 'end' : topLine()
    else if (!on && was) {
      const s = saved
      saved = null
      void nextTick(() => {
        if (s === 'end' || s == null) {
          log.stick = true
          toEnd()
        } else vz().scrollToIndex(rowOfLine(s), { align: 'start' })
      })
    }
  },
)

// -- drawing -------------------------------------------------------------------------------------

const items = computed(() => {
  const v = vz()
  const out = v.getVirtualItems().map((x) => ({ p: x.index, start: x.start }))
  // the active row stays an element when scrolled away: it is the tree's active descendant
  const a = active.value
  if (a >= 0 && !out.some((x) => x.p === a)) {
    out.push({ p: a, start: startOf(a) })
  }
  return out
})

const gutter = (r: Row): [string, string] => [log.time(r.line), log.stepOf(r.line)]
/** faint where the value repeats the row above's */
function repeats(p: number): [boolean, boolean] {
  if (p <= 0) return [false, false]
  const a = gutter(rows.value[p - 1])
  const b = gutter(rows.value[p])
  return [a[0] === b[0], a[1] === b[1]]
}

const ICON: Record<string, LogIcon> = { wait: 'clock', error: 'error', warn: 'alert' }
const iconOf = (l: LogLine): LogIcon => ICON[l.level] ?? ICON[l.kind] ?? 'bolt'

/** each column's text cut into plain and lit pieces (a match may run across columns) */
function pieces(l: LogLine): { t: string; hit: boolean }[][] {
  const cols = log.cols(l)
  const f = log.active ? hits(cols.join(' '), parseQ.value) : []
  let off = 0
  return cols.map((c) => {
    const out: { t: string; hit: boolean }[] = []
    let at = 0
    for (const [a, b] of f) {
      const x0 = Math.max(a, off) - off
      const x1 = Math.min(b, off + c.length) - off
      if (x1 > x0) {
        if (x0 > at) out.push({ t: c.slice(at, x0), hit: false })
        out.push({ t: c.slice(x0, x1), hit: true })
        at = x1
      }
    }
    if (at < c.length || !out.length) out.push({ t: c.slice(at), hit: false })
    off += c.length + 1
    return out
  })
}
const parseQ = computed(() => parseFilter(log.text))

function headName(l: LogLine): string {
  if (l.key === 'log.enter') return String(l.args.s)
  return log.say(l)
}
function headMeta(r: Extract<Row, { type: 'head' }>): string {
  const n = log.active ? `${r.matched} / ${r.count}` : String(r.count)
  return t('log.sectionMeta', { n, d: formatDuration(r.dwellMs) })
}

/** which row the step on screen is (lit), and the line last opened (selected) */
function on(r: Row): boolean {
  const v = run.index
  return r.type === 'head' ? r.line.i === v : v >= r.line.i && v <= r.last.i
}
function isSelected(r: Row): boolean {
  const s = log.selected
  if (!s) return false
  return r.type === 'line' && r.times > 1 ? s.i >= r.line.i && s.i <= r.last.i && s.key === r.line.key : sameLine(s, r.line)
}

/** tree semantics: a header is level 1 among the headers, a line level 2 among its section's rows */
const tree = computed(() => {
  const r = rows.value
  const level = new Uint8Array(r.length)
  const pos = new Int32Array(r.length)
  const size = new Int32Array(r.length)
  let heads = 0
  for (let p = 0; p < r.length; ) {
    // a header, then its lines up to the next header
    level[p] = 1
    pos[p] = ++heads
    let q = p + 1
    while (q < r.length && r[q].type !== 'head') q++
    for (let k = p + 1; k < q; k++) {
      level[k] = 2
      pos[k] = k - p
      size[k] = q - p - 1
    }
    p = q
  }
  for (let p = 0; p < r.length; p++) if (level[p] === 1) size[p] = heads
  // headers before each row: where a row starts without asking the list
  const before = new Int32Array(r.length + 1)
  for (let p = 0; p < r.length; p++) before[p + 1] = before[p] + (level[p] === 1 ? 1 : 0)
  return { level, pos, size, before }
})

const startOf = (p: number) => PAD + p * ROW + tree.value.before[p] * (HEAD - ROW)

/** the section whose rows are at the top: its header stays there */
const sticky = computed(() => {
  const v = vz()
  const off = v.scrollOffset ?? 0
  const it = v.getVirtualItemForOffset(off)
  if (!it) return null
  const r = rows.value
  const row = r[it.index]
  if (!row) return null
  if (row.type === 'head' && it.start >= off) return null // the header itself is in place
  let p = it.index
  while (p > 0 && r[p].type !== 'head') p--
  return r[p]?.type === 'head' ? p : null
})

/** the gutter grows with the longest time and step, never below the approved 44 px */
const widths = computed(() => {
  let a = 0
  let b = 0
  for (const l of log.lines) {
    a = Math.max(a, log.time(l).length)
    b = Math.max(b, log.stepOf(l).length)
  }
  return { '--lgt': a, '--lgn': b }
})

const none = computed(() => {
  if (rows.value.length) return null
  if (!log.lines.length) return { text: t('log.empty'), clear: false }
  if (log.off.length >= 3) return { text: t('log.noneLevels'), clear: true }
  const q = log.text.trim()
  return { text: q ? t('log.noneQ', { q }) : t('log.none'), clear: true }
})

function clearFilter(): void {
  log.clear()
  filter.value?.focus()
}

onMounted(() => {
  if (log.stick) void nextTick(toEnd)
  filter.value?.focus()
})
onBeforeUnmount(() => {
  saved = null
})
</script>

<template>
  <section class="log" :aria-label="t('log.region')" :style="widths">
    <LogFilter ref="filter" @close="emit('close')" @down="fromFilter" />
    <div
      ref="scroller"
      class="log-in"
      role="tree"
      tabindex="0"
      :aria-label="t('log.tree')"
      :aria-activedescendant="active >= 0 ? `log-row-${active}` : undefined"
      @scroll.passive="onScroll"
      @keydown="onKey"
    >
      <div v-if="sticky != null" class="ll-skw">
        <div class="ll sg ll-sk stuck" aria-hidden="true" @click="onClick(sticky)">
          <template v-for="r in [rows[sticky]]" :key="sticky">
            <span class="t">{{ log.time(r.line) }}</span>
            <span class="n">{{ log.stepOf(r.line) }}</span>
            <span class="m"><b class="gn">{{ headName(r.line) }}</b><span class="sgm">{{ r.type === 'head' ? headMeta(r) : '' }}</span></span>
          </template>
        </div>
      </div>
      <div class="ll-box" :style="{ height: `${virt.getTotalSize()}px` }">
        <div
          v-for="x in items"
          :id="`log-row-${x.p}`"
          :key="x.p"
          role="treeitem"
          :aria-level="tree.level[x.p]"
          :aria-setsize="tree.size[x.p]"
          :aria-posinset="tree.pos[x.p]"
          :aria-selected="isSelected(rows[x.p])"
          class="ll"
          :class="[
            rows[x.p].type === 'head' ? 'sg' : 'in',
            rows[x.p].line.level === 'warn' && rows[x.p].type === 'line' ? 'warn' : '',
            rows[x.p].line.level === 'error' && rows[x.p].type === 'line' ? 'err' : '',
            { on: on(rows[x.p]), sel: isSelected(rows[x.p]), act: x.p === active },
          ]"
          :style="{ transform: `translateY(${x.start}px)` }"
          :data-step="rows[x.p].line.i"
          @click="onClick(x.p)"
        >
          <template v-for="r in [rows[x.p]]" :key="x.p">
            <template v-if="r.type === 'head'">
              <span class="t" :class="{ rp: repeats(x.p)[0] }">{{ log.time(r.line) }}</span>
              <span class="n" :class="{ rp: repeats(x.p)[1] }">{{ log.stepOf(r.line) }}</span>
              <span class="m">
                <b class="gn">{{ headName(r.line) }}</b>
                <span v-if="!log.active && r.warns" v-tooltip.top="t('log.badgeWarn', { n: r.warns })" class="bd w">
                  <svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path v-for="d in LOG_ICONS.alert" :key="d" :d="d" /></svg>{{ r.warns }}
                </span>
                <span v-if="!log.active && r.errors" v-tooltip.top="t('log.badgeError', { n: r.errors })" class="bd err">
                  <svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path v-for="d in LOG_ICONS.error" :key="d" :d="d" /></svg>{{ r.errors }}
                </span>
                <span class="sgm">{{ headMeta(r) }}</span>
              </span>
            </template>
            <template v-else>
              <span v-for="(c, k) in [pieces(r.line)]" :key="k" class="cols">
                <span class="t" :class="{ rp: repeats(x.p)[0] }"><template v-for="(s, j) in c[0]" :key="j"><mark v-if="s.hit">{{ s.t }}</mark><template v-else>{{ s.t }}</template></template></span>
                <span class="n" :class="{ rp: repeats(x.p)[1] }"><template v-for="(s, j) in c[1]" :key="j"><mark v-if="s.hit">{{ s.t }}</mark><template v-else>{{ s.t }}</template></template></span>
                <span class="m">
                  <span class="ico"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path v-for="d in LOG_ICONS[iconOf(r.line)]" :key="d" :d="d" /></svg></span>
                  <span class="tx"><template v-for="(s, j) in c[2]" :key="j"><mark v-if="s.hit">{{ s.t }}</mark><template v-else>{{ s.t }}</template></template></span>
                  <b v-if="r.times > 1" v-tooltip.top="t('log.repeat', { n: r.times })" class="rep">×{{ r.times }}</b>
                </span>
              </span>
            </template>
          </template>
        </div>
      </div>
      <div v-if="none" class="lf-none" role="status">
        <span>{{ none.text }}</span>
        <Button v-if="none.clear" class="lbtn" variant="outlined" severity="secondary" size="small" @click="clearFilter">{{ t('log.clear') }}</Button>
      </div>
    </div>
    <Button
      v-if="log.fresh > 0"
      class="lbtn lnew"
      variant="outlined"
      severity="secondary"
      size="small"
      @click="backToEnd"
    >
      <svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path v-for="d in LOG_ICONS.down" :key="d" :d="d" /></svg>
      <span>{{ t('log.fresh', { n: log.fresh }) }}</span>
    </Button>
  </section>
</template>

<style scoped>
.log {
  position: relative;
  flex: none;
  height: var(--logh, 156px);
  display: flex;
  flex-direction: column;
  min-height: 0;
  border-top: 1px solid var(--border);
  background: var(--bg);
  overflow: hidden;
}
.ic {
  width: 12px;
  height: 12px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.4;
  stroke-linecap: round;
  stroke-linejoin: round;
  flex: none;
}

/* rows are placed inside a block as tall as the whole list; only the rows move. No mask,
   scroll-snap, will-change or filter on the scroller or its rows. */
.log-in {
  --band: color-mix(in srgb, var(--fg) 4%, transparent);
  --faint: color-mix(in srgb, var(--muted) 75%, transparent);
  flex: 1;
  min-height: 0;
  position: relative;
  overflow-y: auto;
  overflow-x: hidden;
  overflow-anchor: none;
  font-size: 12px;
  outline: none;
}
.log-in:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
.ll-box {
  position: relative;
  contain: layout style;
}
.ll {
  position: absolute;
  left: 0;
  right: 0;
  top: 0;
  display: flex;
  align-items: center;
  height: 22px;
  line-height: 22px;
  padding: 0 12px 0 0;
  box-sizing: border-box;
  white-space: nowrap;
  min-width: 0;
  cursor: pointer;
}
.ll:hover {
  background: color-mix(in srgb, var(--fg) 6%, transparent);
}
.log-in:focus-visible .ll.act {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
.cols {
  display: contents;
}
.ll .t,
.ll .n {
  flex: none;
  box-sizing: border-box;
  width: 44px;
  text-align: right;
  color: var(--faint);
  font-variant-numeric: tabular-nums;
}
.ll .t {
  width: max(44px, calc(var(--lgt, 0) * 1.15ch + 6px));
}
.ll .n {
  width: max(44px, calc(var(--lgn, 0) * 1ch + 6px));
  margin-right: 12px;
}
/* the same value as the row above: drawn faint */
.ll .rp {
  opacity: 0.4;
}
.ll .m {
  flex: 1;
  min-width: 0;
  height: 100%;
  position: relative;
  display: flex;
  align-items: center;
  gap: 6px;
  border-left: 1px solid var(--border);
  padding: 0 0 0 10px;
  overflow: hidden;
}
/* a line sits under its header: indented, with a thin line on its left */
.ll.in .m {
  padding-left: 28px;
}
.ll.in .m::before {
  content: '';
  position: absolute;
  left: 16px;
  top: 0;
  bottom: 0;
  border-left: 1px solid var(--border);
}
.ll .ico {
  width: 12px;
  height: 12px;
  flex: none;
  color: var(--faint);
  display: inline-flex;
}
.ll .tx {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--fg);
}
.ll mark {
  background: color-mix(in srgb, var(--warn) 35%, transparent);
  color: inherit;
  border-radius: 2px;
}
/* warnings and errors: tinted, a thick bar on the left, icon and words in the level's colour */
.ll.warn {
  background: color-mix(in srgb, var(--warn) 9%, transparent);
}
.ll.err {
  background: color-mix(in srgb, var(--danger) 9%, transparent);
}
.ll.warn .m {
  box-shadow: inset 2px 0 0 var(--warn);
}
.ll.err .m {
  box-shadow: inset 2px 0 0 var(--danger);
}
.ll.warn .ico,
.ll.warn .tx {
  color: var(--warn);
}
.ll.err .ico,
.ll.err .tx {
  color: var(--danger);
}
/* the step on screen, and the line last opened */
.ll.on {
  background: color-mix(in srgb, var(--accent) 12%, transparent);
}
.ll.sel {
  background: color-mix(in srgb, var(--accent) 22%, transparent);
}
.ll.sel .m {
  box-shadow: inset 2px 0 0 var(--accent);
}
.ll .rep {
  flex: none;
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  height: 16px;
  padding: 0 6px;
  border-radius: 8px;
  font-size: 11px;
  line-height: 16px;
  font-weight: 400;
  font-variant-numeric: tabular-nums;
  color: var(--faint);
  background: var(--band);
}

/* a section header: 6 px of air above (inside its 28 px slot), a hairline, a faint band */
.ll.sg {
  height: 28px;
  padding-top: 6px;
  background:
    linear-gradient(var(--border), var(--border)) 0 6px / 100% 1px no-repeat,
    linear-gradient(var(--band), var(--band)) 0 6px / 100% 100% no-repeat;
}
.ll.sg:hover {
  background:
    linear-gradient(var(--border), var(--border)) 0 6px / 100% 1px no-repeat,
    linear-gradient(color-mix(in srgb, var(--fg) 6%, transparent), color-mix(in srgb, var(--fg) 6%, transparent)) 0 6px / 100% 100% no-repeat;
}
.ll.sg.on,
.ll.sg.sel {
  background:
    linear-gradient(var(--border), var(--border)) 0 6px / 100% 1px no-repeat,
    linear-gradient(color-mix(in srgb, var(--accent) 22%, transparent), color-mix(in srgb, var(--accent) 22%, transparent)) 0 6px / 100% 100% no-repeat;
}
.ll.sg .t,
.ll.sg .n {
  padding-top: 1px;
}
.ll.sg .m {
  padding-left: 10px;
  padding-top: 1px;
  box-sizing: border-box;
}
.ll.sg .gn {
  font-weight: 600;
  color: var(--fg);
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}
.ll.sg .sgm {
  margin-left: auto;
  flex: none;
  color: var(--faint);
  font-variant-numeric: tabular-nums;
}
.ll .bd {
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
}
.ll .bd .ic {
  width: 10px;
  height: 10px;
}
.ll .bd.w {
  color: var(--warn);
  background: color-mix(in srgb, var(--warn) 14%, transparent);
}
.ll .bd.err {
  color: var(--danger);
  background: color-mix(in srgb, var(--danger) 14%, transparent);
}
/* the sticky copy of the header: identical, opaque, with a soft shadow while it covers rows */
.ll-skw {
  position: sticky;
  top: 0;
  height: 0;
  z-index: 3;
}
.ll-skw .ll.ll-sk {
  background:
    linear-gradient(var(--border), var(--border)) 0 6px / 100% 1px no-repeat,
    linear-gradient(var(--band), var(--band)) 0 6px / 100% 100% no-repeat,
    var(--bg);
}
.ll-skw .ll.ll-sk.stuck {
  box-shadow: 0 4px 6px -3px color-mix(in srgb, var(--fg) 28%, transparent);
}

.lf-none {
  display: flex;
  gap: 10px;
  align-items: center;
  flex-wrap: wrap;
  padding: 8px 10px;
  font-size: 12px;
  color: var(--muted);
}
.lbtn {
  height: 26px;
  padding: 0 10px;
  font-size: 12px;
  font-weight: 400;
}
/* "N new": back to the newest line */
.lnew {
  position: absolute;
  right: 14px;
  bottom: 8px;
  z-index: 4;
  gap: 4px;
  background: var(--card);
  box-shadow: 0 2px 8px color-mix(in srgb, var(--fg) 18%, transparent);
  animation: lnew-in var(--motion) var(--ease);
}
.lnew .ic {
  width: 14px;
  height: 14px;
}
@keyframes lnew-in {
  from {
    transform: translateY(8px);
    opacity: 0;
  }
}
/* narrow: the step column goes */
@media (max-width: 480px) {
  .ll .n {
    display: none;
  }
  .ll .t {
    margin-right: 12px;
  }
}
</style>
