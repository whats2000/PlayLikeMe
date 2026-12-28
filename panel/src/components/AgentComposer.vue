<script setup lang="ts">
// The title bar's agent icon and the composer it opens. The composer grows out of the icon with the
// focus in its text field; ×, Esc or a click outside fold it back into the icon and keep the words
// and marks. Its header says where the author is (attached for them) and is its handle: a drag
// there moves it (kept for the session), a double-click gives it back to its own placing. 預覽 shows
// the exact text the agent receives at once, and the pictures as they are drawn; 標記 turns marking
// on and off (標記中 while on; the composer stays open, and fades out of the way while a box is
// drawn); 交給 agent (or Ctrl+Enter) records the handoff with the daemon. Tab stays inside it:
// × → text → 預覽 → 標記 → 交給 agent, round again. A badge's (or a chip's) goTo opens it beside its
// mark, the caret at the end of that mark's line - unless the author placed it.
import Button from 'primevue/button'
import FocusTrap from 'primevue/focustrap'
import Image from 'primevue/image'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useDraggable, useEventListener, useResizeObserver } from '@vueuse/core'
import { autoUpdate, computePosition, flip, offset, platform, shift, size, type Padding, type Placement, type Platform, type VirtualElement } from '@floating-ui/dom'
import { useI18n } from 'vue-i18n'
import { keyHtml, keyless, vTooltip } from '../directives/tooltip'
import { HANDOFF_ID, numberRuns, xmlRuns } from '../domain/handoff'
import { register } from '../domain/escStack'
import { domOf, rectOf, seenOf, spanOf, targetKey, targetName, type MarkTarget, type Rect, type Span } from '../domain/markTarget'
import { revealShift } from '../domain/markReveal'
import { loadSession, saveSession } from '../domain/session'
import { motionMs } from '../canvas/motion'
import { shotScale } from '../composables/markShot'
import { useAgent } from '../stores/agent'
import { useCanvas } from '../stores/canvas'
import { useConnection } from '../stores/connection'
import { useInspector } from '../stores/inspector'
import { useMarks } from '../stores/marks'
import { useRun } from '../stores/run'
import { useRunStart } from '../stores/runStart'
import { useRunStatus } from '../composables/useRunStatus'
import PromptField from './PromptField.vue'
import SpanThumbs from './SpanThumbs.vue'
import InboxView from './InboxView.vue'
import { useInbox } from '../stores/inbox'
import { useVersions } from '../stores/versions'

const { t } = useI18n()
const agent = useAgent()
/** the inbox the title bar's button turns the box to */
const ib = useInbox()
ib.start()
const conn = useConnection()
const rs = useRunStart()
/** the scenario on screen, named by the inbox's filter button */
const scenarioId = computed(() => useRun().doc?.scenario.id ?? null)
const marks = useMarks()
const canvas = useCanvas()
const ins = useInspector()
/** the box is drawn: open (marking leaves it where it is) */
const shown = computed(() => agent.open)
// the handoff's 執行狀態 is the title bar's status sentence (a stuck run says stuck, with why)
const { status } = useRunStatus()
watch(status, (s) => (agent.runStatus = s), { immediate: true })

const btn = ref<HTMLButtonElement | null>(null)
const box = ref<HTMLElement | null>(null)
const pv = ref(false)
/** closed and still folding: what it shows stays until it has folded, or its height would jump */
const folding = ref(false)
/** the preview part unfolded (after 預覽 has made room for it) */
const unfolded = ref(false)
const pvPart = ref<HTMLElement | null>(null)
/** the preview's one scroller (pictures, note and text) */
const pvScroll = ref<HTMLElement | null>(null)

/** 標記's tip: how marking works (on: how it ends), and how many marks there are */
/** 標記 is on: pressed on, or for as long as Alt is held (which marks too) */
const marking = computed(() => marks.picking || marks.alt)
const markTip = computed(() => {
  const k = marks.marks.length
  const count = k ? `\n${t('mk.count', { n: k }, k)}` : ''
  return marks.picking ? `${t('mk.tipOn')}${count}\n${t('mk.tipEnd')} · Esc` : `${t('mk.tip')}${count}`
})
const sendTip = computed(() => (conn.offline ? t('ag.offlineTip') : ib.returning ? t(useVersions().busy && !agent.sending ? 'ver.busy' : 'ver.sendBackTip') : !agent.hasSomething ? t('ag.emptyTip') : t('ag.sendTip')))
/** the preview's text in runs: the handoff's tags coloured (name, attribute, value), and in the
 * rest numbers kept whole and each @圖片N a link to its picture. The handoff's id in each picture
 * call the panel wrote is still a placeholder (the daemon writes the number in when the agent reads
 * it), so it gets a tip saying so. */
const runs = computed(() => {
  // built only while 預覽 is open: a keystroke with it closed builds no handoff text
  if (!pv.value && !folding.value) return []
  const tok = new RegExp(`@${t('mk.word')}(\\d+)(?!\\d)`, 'g')
  // a picture call the panel wrote, wherever it is (in <images>, or beside a mark the words name):
  // the whole call, so words the author typed that only start like one are left alone
  const idCall = new RegExp(`get_handoff_image\\(${HANDOFF_ID.replace(/[<>]/g, '\\$&')}(?=, "mark \\d+"\\))`, 'g')
  const out: { text: string; num?: boolean; mark?: number; id?: boolean; xml?: 'tag' | 'attr' | 'val' }[] = []
  const plain = (text: string) => {
    let at = 0
    for (const m of text.matchAll(tok)) {
      if (m.index > at) out.push(...numberRuns(text.slice(at, m.index)))
      out.push({ text: m[0], mark: Number(m[1]) })
      at = m.index + m[0].length
    }
    if (at < text.length) out.push(...numberRuns(text.slice(at)))
  }
  for (const x of xmlRuns(agent.preview)) {
    if (x.kind !== 'text') {
      out.push({ text: x.text, xml: x.kind })
      continue
    }
    let at = 0
    for (const m of x.text.matchAll(idCall)) {
      plain(x.text.slice(at, m.index))
      out.push({ text: 'get_handoff_image(' }, { text: HANDOFF_ID, id: true })
      at = m.index + m[0].length
    }
    plain(x.text.slice(at))
  }
  return out
})
// 預覽 shows the pictures the agent can read: one per mark, its own picture (cut by the panel when
// it was marked: a canvas item from the canvas, a frame mark from the frame, a part of the panel
// from that element alone). There is no picture of the whole panel, so 預覽 never waits on one: the
// text and the thumbnails show at once. A mark whose picture is still being cut shows a spinner,
// one that has none says so. The row is derived from the marks: one taken out leaves in the same
// paint, one put back (Ctrl+Z) or added shows at once.
interface Shot {
  key: string
  /** null: no picture (yet) */
  src: string | null
  /** its picture is being cut (a spinner) */
  wait: boolean
  /** no picture because its frame is gone (cleared) */
  gone: boolean
  label: string
  mark: number
  /** an incident's mark: its head and tail, not one picture */
  span?: { span: Span; tail: string }
}
/** a mark's span and its tail (the incident's frame), if it stands for an incident's */
function spanPic(tg: MarkTarget): { span: Span; tail: string } | null {
  const sp = spanOf(tg)
  return sp && tg.kind === 'frame' ? { span: sp, tail: tg.frame } : null
}
const pvPics = computed<Shot[]>(() => {
  if (!pv.value && !folding.value) return []
  return marks.marks.map((m) => ({
    key: `m${m.n}`,
    src: m.thumb,
    wait: !m.thumb && marks.cutting.has(targetKey(m.target)),
    gone: !m.thumb && marks.frameGone.has(targetKey(m.target)),
    label: tokOf(m.n),
    mark: m.n,
    ...(spanPic(m.target) ? { span: spanPic(m.target)! } : {}),
  }))
})
// opened: a mark made off screen (or restored without a picture) gets one where it is now
watch(pv, (on) => {
  if (on) void marks.cutMissing()
})

// ---- a drawn picture in 預覽 opens at its own size over everything (PrimeVue Image's preview); a
// click anywhere on it or Esc closes it, and the keyboard is back on its thumbnail ----------------
/** a picture is stored at device px: shown at its own css size, not one css px per stored px */
function atSize(img: HTMLImageElement): void {
  if (img.naturalWidth) img.style.width = `${img.naturalWidth / shotScale()}px`
}
/** the preview as the demo has it: no rotate or zoom buttons, its × kept only for the keyboard (it
 * takes the focus, so Esc reaches the preview), scrolled when a picture is larger than the window,
 * left out of the screenshot */
const hidden = 'position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0 0 0 0);border:0'
const zoomPt = {
  mask: { class: 'pv-zoom', 'data-mark-skip': '', style: 'overflow:auto;cursor:zoom-out' },
  originalContainer: { class: 'pv-zoom-in' },
  rotateRightButton: { style: 'display:none' },
  rotateLeftButton: { style: 'display:none' },
  zoomInButton: { style: 'display:none' },
  zoomOutButton: { style: 'display:none' },
  closeButton: { style: hidden },
}
/** the picture closed (Esc or a click): the keyboard goes back to its thumbnail */
function zoomClosed(key: string): void {
  box.value?.querySelector<HTMLElement>(`[data-shot="${key}"] .p-image-preview-mask`)?.focus({ preventScroll: true })
}
/** a picture's tip: what it is, and that a click shows it at its own size */
const shotTip = (s: Shot) => `${t('mk.pvMarkTip', { tok: s.label })}${s.span ? `\n${t('mk.spanTip')}` : s.src ? `\n${t('mk.zoomTip')}` : ''}`
/** a token in the preview: its picture comes into view */
function toShot(n: number): void {
  box.value?.querySelector(`#pv-mark-${n}`)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
}

// -- 預覽: its text and picture slots fill at once; with no room below, the box first moves up (to
// just under the title bar at most), and only once it is there does the preview unfold. Nothing
// re-places it while it unfolds. Closed, the box goes back to its place (the author's spot stays
// the author's: the move up is not saved). ------------------------------------------------------
let unfolding = false
let pvSeq = 0
let pvTimer: ReturnType<typeof setTimeout> | undefined
const later = (ms: number) => new Promise((done) => setTimeout(done, ms))
/** the room the unfolded preview needs: the box moves up when it would pass the window's bottom */
/** The preview is the part that gives way: its scroller is at most what the window leaves under the
 * title bar once the rest of the box is in (46vh at most, 80 px at least), so more pictures or
 * text scroll inside it and the box itself never scrolls. Fitted whenever the box is placed. */
/** 預覽 and the inbox handle too little height alike: what scrolls in them is at most this high, with
 * `rest` the box without it and `room` from its top to the window's bottom */
const capFor = (rest: number, room: number) => Math.round(Math.max(80, Math.min(window.innerHeight * 0.46, room - rest - 6)))
/** and the box goes up from `at` just as far as a height of `h` needs, under the title bar at most */
const topFor = (at: number, h: number) => Math.max(barBottom() + 4, Math.min(at, window.innerHeight - 8 - h))
let fitSeq = 0
async function pvFit(at?: number): Promise<void> {
  const b = box.value
  const part = pvPart.value
  const sc = pvScroll.value
  if (!b || !part || !sc) return
  const k = ++fitSeq
  // the box's top: as high as it may go (it is being placed), or where it is (it stays)
  const top = at ?? barBottom() + 4
  const rest = b.scrollHeight + 2 - part.offsetHeight
  // the room from that top to the window's bottom: floating-ui's size middleware measures it
  const room = await roomBelow(top)
  if (k !== fitSeq) return
  sc.style.maxHeight = `${capFor(rest, room)}px`
}
/** The prompt field resized (its handle, or it grew with its words), or another part of the box:
 * with 預覽 open the preview gives the room where the box is, and only when it is down to its least
 * and the box still passes the window's bottom is the box placed again; with no preview the box
 * goes up, its bottom kept in the window. */
async function refit(): Promise<void> {
  const b = box.value
  if (!b || unfolding || sliding) return
  // as the preview: the list gives the room where the box is, and only then does the box go up
  if (ib.view !== 'compose') {
    const at = b.getBoundingClientRect().top
    const over = () => at + fullH() > window.innerHeight - 8
    if (over()) fitView(at)
    if (over() && inboxUp()) await place()
    return
  }
  const open = pv.value && unfolded.value
  if (open) await pvFit(b.getBoundingClientRect().top)
  const top = b.getBoundingClientRect().top
  if (top + fullH() <= window.innerHeight - 8) return
  if (open) return place()
  // no preview to give way: the box goes up, its bottom kept in the window
  const y = Math.max(barBottom() + 4, window.innerHeight - 8 - fullH())
  if (y < top) pos.value = { ...pos.value, top: `${y}px`, maxHeight: `${window.innerHeight - y - 8}px` }
}
/** the parts of the box that can change height (not the preview itself), watched for a refit */
const parts = shallowRef<HTMLElement[]>([])
useResizeObserver(parts, () => refit())
function watchParts(): void {
  const b = inner.value
  const f = fieldEl()
  parts.value = b ? ([...b.children, ...(f ? [f] : [])] as HTMLElement[]).filter((el) => el !== pvPart.value) : []
}
async function roomFor(): Promise<void> {
  await pvFit()
  const part = pvPart.value
  const b = box.value
  if (!part || !b) return
  // its unfolded height, read unfolded for one moment with no transition (nothing paints between)
  part.style.transition = 'none'
  part.classList.add('on')
  const need = part.offsetHeight
  part.classList.remove('on')
  void part.offsetHeight
  part.style.transition = ''
  const r = b.getBoundingClientRect()
  const y = topFor(r.top, r.height + need)
  if (y >= r.top - 1) return
  pos.value = { ...pos.value, top: `${y}px`, maxHeight: `${window.innerHeight - y - 8}px` }
  const ms = motionMs()
  if (ms) await later(ms)
}
async function togglePreview(): Promise<void> {
  const k = ++pvSeq
  clearTimeout(pvTimer)
  unfolding = false
  folding.value = false
  if (pv.value) {
    pv.value = false
    unfolded.value = false
    // folded, it goes back where it belongs
    const ms = motionMs()
    if (!ms) return place()
    folding.value = true
    pvTimer = setTimeout(() => {
      folding.value = false
      if (k === pvSeq && !pv.value) place()
    }, ms)
    return
  }
  pv.value = true
  await nextTick()
  await roomFor()
  if (k !== pvSeq || !pv.value) return
  unfolding = true
  unfolded.value = true
  const ms = motionMs()
  pvTimer = setTimeout(() => {
    if (k !== pvSeq) return
    pvTimer = setTimeout(() => {
      if (k === pvSeq) unfolding = false
    }, 40)
  }, ms)
}
// -- where it opens: under the icon, its right edge on the icon's, inside the window; beside a mark
// when a badge opened it; where the author dragged it, once they have ----------------------------
const pos = ref<Record<string, string>>({})
const isSpot = (x: unknown): x is [number, number] => Array.isArray(x) && x.length === 2 && x.every((v) => typeof v === 'number' && Number.isFinite(v))
/** where the author put it (its top left), kept for the session; null: it places itself */
const userAt = ref<[number, number] | null>(loadSession('composerAt', isSpot))
/** the bottom of the title bar, or of the bar that asks whether to trust a scenario while it is open:
 * the composer never goes over either */
const barBottom = () => {
  const bottom = (q: string) => {
    const r = document.querySelector(q)?.getBoundingClientRect()
    return r && r.height > 0 ? r.bottom : 0
  }
  return Math.max(bottom('[data-region="titlebar"]'), bottom('.trb-w'))
}
function boxSize(): { w: number; h: number } {
  const r = box.value?.getBoundingClientRect()
  return { w: box.value?.offsetWidth || r?.width || Math.min(360, window.innerWidth - 12), h: fullH() || r?.height || 240 }
}
/** at (x, y), kept inside the window, below the title bar (the title bar drag, every move) */
function clampSpot(x: number, y: number): [number, number] {
  const { w, h } = boxSize()
  return [Math.max(8, Math.min(window.innerWidth - w - 8, x)), Math.max(barBottom() + 4, Math.min(window.innerHeight - h - 8, y))]
}

// ---- floating-ui computes each place: the box against its icon, a mark, a corner or the author's
// spot, offset, flipped and shifted into the window; which place it takes (the one covering no mark,
// else the least) is ours, the demo's rule ---------------------------------------------------------
type Box = { x: number; y: number; width: number; height: number }
/** a rect (client px) as floating-ui's reference */
const virt = (r: Box): VirtualElement => ({
  getBoundingClientRect: () => ({ x: r.x, y: r.y, left: r.x, top: r.y, width: r.width, height: r.height, right: r.x + r.width, bottom: r.y + r.height }),
})
/** the window, as the panel measures it, is the bound every place is kept in */
const win = (): Box => ({ x: 0, y: 0, width: window.innerWidth, height: window.innerHeight })
/** floating-ui's measures, the box taken at the size it is placed as (w x h) - its whole height,
 * though a max-height squeezes it now */
const sizedAs = (w: number, h: number): Platform => ({
  ...platform,
  getElementRects: async (a) => {
    const e = await platform.getElementRects(a)
    return { reference: e.reference, floating: { ...e.floating, width: w, height: h } }
  },
})
/** where floating-ui puts a w x h box against `ref` at `placement`: `gap` away, flipped when it
 * does not fit (`turn`), shifted into the window by `pad` (across too when `across`) */
async function spotOf(
  ref: Element | VirtualElement,
  placement: Placement,
  gap: number,
  w: number,
  h: number,
  pad: Padding,
  { turn = false, across = true } = {},
): Promise<[number, number] | null> {
  const b = box.value
  if (!b) return null
  const bound = { boundary: win(), rootBoundary: win(), padding: pad }
  const r = await computePosition(ref, b, {
    strategy: 'fixed',
    placement,
    platform: sizedAs(w, h),
    middleware: [offset(gap), ...(turn ? [flip({ ...bound, crossAxis: false })] : []), shift({ ...bound, crossAxis: across })],
  })
  return [r.x, r.y]
}
/** the room from `top` down to the window's bottom (8 px kept), by floating-ui's size middleware */
async function roomBelow(top: number): Promise<number> {
  const b = box.value
  let room = window.innerHeight - 8 - top
  if (!b) return room
  await computePosition(virt({ x: 0, y: top, width: 0, height: 0 }), b, {
    strategy: 'fixed',
    placement: 'bottom-start',
    platform: sizedAs(1, 1),
    middleware: [size({ boundary: win(), rootBoundary: win(), padding: { top: 0, bottom: 8, left: 0, right: 0 }, apply: ({ availableHeight }) => void (room = availableHeight) })],
  })
  return room
}

/** the author's spot, kept in the window as it is now (it goes back there when there is room) */
async function userSpot(at: [number, number]): Promise<Record<string, string> | null> {
  const { h } = boxSize()
  const w = Math.min(360, window.innerWidth - 12)
  const xy = await spotOf(virt({ x: at[0], y: at[1], width: 0, height: 0 }), 'bottom-start', 0, w, h, { top: barBottom() + 4, left: 8, right: 8, bottom: 8 })
  if (!xy) return null
  const [x, y] = xy
  return { top: `${y}px`, left: `${x}px`, width: `${w}px`, maxHeight: `${window.innerHeight - y - 8}px`, transformOrigin: 'center' }
}
/** the mark the composer stands beside (its badge's goTo), and whether its thing is gone */
const besideMark = computed(() => (agent.beside === null ? null : (marks.marks.find((m) => m.n === agent.beside) ?? null)))
const lostMark = computed(() => (besideMark.value && marks.lost === besideMark.value.n ? besideMark.value : null))
function badgeOf(n: number): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-badge="${n}"]`)
}
/** what mark n is on screen: its thing, or its badge when its thing is gone */
function markRect(n: number): Box | null {
  const m = marks.marks.find((x) => x.n === n)
  const r = (m && marks.lost !== n ? rectOf(m.target) : null) ?? badgeOf(n)?.getBoundingClientRect() ?? null
  return r ? { x: r.x, y: r.y, width: r.width, height: r.height } : null
}
/** how much of a and b overlap (px²) */
const over = (a: Box, b: Box) =>
  Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))
const boxOfEl = (q: string): Box | null => {
  const r = document.querySelector(q)?.getBoundingClientRect()
  return r && r.width > 0 && r.height > 0 ? { x: r.x, y: r.y, width: r.width, height: r.height } : null
}
/** room under a mark for its stack of badges */
const BADGE_ROW = 12
/** Beside the mark (or its badge, when its thing is gone): of nine places around it (right, left and
 * below, each at its top, middle or bottom), the first that covers neither the mark nor other marks
 * and their badges; when every one covers something, the one covering least. */
async function besideSpot(n: number): Promise<Record<string, string> | null> {
  const r = markRect(n)
  if (!r) return null
  const vw = window.innerWidth
  const vh = window.innerHeight
  const w = Math.min(360, vw - 12)
  const h = Math.min(fullH() || 320, vh - 12)
  // clear of the mark's badge, which sits over its top left corner
  const gap = 16
  const places: [Placement, number][] = [
    ['right-start', gap], ['left-start', gap], ['right', gap], ['left', gap], ['right-end', gap], ['left-end', gap],
    ['bottom-start', gap + BADGE_ROW], ['bottom', gap + BADGE_ROW], ['bottom-end', gap + BADGE_ROW],
  ]
  const spots = await Promise.all(places.map(([pl, g]) => spotOf(virt(r), pl, g, w, h, 6, { turn: true })))
  const own: Box = { x: r.x - 12, y: r.y - 12, width: r.width + 12, height: r.height + 12 }
  const others = obstacles(n)
  let best = null as [number, number] | null
  let score = Infinity
  spots.forEach((xy, k) => {
    if (!xy) return
    const b = { x: xy[0], y: xy[1], width: w, height: h }
    // its right first, then its left, then below: the first free one, else the one covering least
    const sc = over(b, own) * 1e4 + others.reduce((a, o) => a + over(b, o), 0) * 20 + k
    if (sc < score) {
      score = sc
      best = xy
    }
  })
  if (!best) return null
  const [left, top] = best
  return { top: `${top}px`, left: `${left}px`, width: `${w}px`, maxHeight: `${vh - top - 6}px`, transformOrigin: 'center' }
}
/** what the box must not cover: every mark's thing on screen (but mark `but`), and every badge */
function obstacles(but: number | null = null): Box[] {
  const out: Box[] = marks.marks
    .filter((m) => m.n !== but)
    .map((m) => rectOf(m.target))
    .filter((r): r is NonNullable<typeof r> => !!r)
  for (const el of document.querySelectorAll<HTMLElement>('[data-badge]')) if (Number(el.dataset.badge) !== but) out.push(el.getBoundingClientRect())
  return out
}
/** the box's whole height, its preview fitted: what it needs, though a max-height squeezes it now */
function fullH(): number {
  const b = box.value
  return b ? Math.max(b.offsetHeight, b.scrollHeight ? b.scrollHeight + 2 : 0) : 0
}
/** a new place, set only when it differs (a re-render per frame would restart its motion) */
function setPos(next: Record<string, string>): void {
  if (JSON.stringify(next) !== JSON.stringify(pos.value)) pos.value = next
}
/** placed at least once since it opened: until then it is hidden, so it never shows off the window
 * first and then jumps */
const ready = ref(false)
let placeSeq = 0
/** Placed again (opened, the window resized, a mark made or moved): never while the preview unfolds,
 * and with the preview open the whole box stays inside the window; while the inbox shows, the box
 * goes up only as far as it needs. A place worked out for an older call is dropped. */
async function place(): Promise<void> {
  const k = ++placeSeq
  await pvFit()
  if (unfolding || k !== placeSeq) return
  const next = await placeNow()
  if (k !== placeSeq) return
  // the inbox stays where it stands, and goes up when it has no room there
  const inbox = inboxUp()
  if (next && !(inbox && pos.value.top)) setPos(next)
  if (inbox && !sliding) riseFor(fitView())
  ready.value = true
  if (inbox || !pv.value || !unfolded.value) return
  const h = fullH()
  if (!h) return
  const y = parseFloat(pos.value.top ?? '')
  const up = Math.max(barBottom() + 4, window.innerHeight - 8 - h)
  if (Number.isFinite(y) && y > up) pos.value = { ...pos.value, top: `${up}px`, maxHeight: `${window.innerHeight - up - 8}px` }
}
/** Opened (or opened again) with 預覽 on: once the box is in the page, its preview is fitted and it is
 * placed whole, with no move to watch - all before it is shown, so it never shows off the window
 * first. */
async function placeWhole(): Promise<void> {
  await nextTick()
  const b = box.value
  if (!b || !pv.value) return
  b.style.transition = 'none'
  await place()
  await nextTick()
  void b.offsetHeight
  b.style.transition = ''
}
/** Under the icon, unless that covers a mark: then the canvas' corner (clear of its breadcrumb row and
 * zoom controls) that covers no mark; when every place covers something, the one covering least. */
async function placeNow(): Promise<Record<string, string> | null> {
  if (userAt.value) return userSpot(userAt.value)
  if (agent.beside !== null) {
    const at = await besideSpot(agent.beside)
    if (at) return at
  }
  const icon = btn.value
  const b = icon?.getBoundingClientRect()
  if (!icon || !b) return null
  const vw = window.innerWidth
  const vh = window.innerHeight
  const w = Math.min(360, vw - 12)
  const h = fullH() || 240
  // its right edge on the icon's, 4 px under it, kept in the window across (it never goes up over
  // the icon: a max-height squeezes it instead)
  const under = await spotOf(icon, 'bottom-end', 4, w, h, 6, { across: false })
  if (!under) return null
  const [left, top] = under
  const usual = {
    top: `${top}px`,
    left: `${left}px`,
    width: `${w}px`,
    maxHeight: `${Math.max(160, vh - b.bottom - 50)}px`,
    transformOrigin: `${b.left + b.width / 2 - left}px -4px`,
  }
  const hits = obstacles()
  const chrome = [boxOfEl('[data-region="canvas"] .bc'), boxOfEl('[data-region="canvas"] .cc')].filter((x): x is Box => !!x)
  const cost = (x: number, y: number) => {
    const at = { x, y, width: w, height: h }
    return hits.reduce((a, r) => a + over(at, r), 0) + chrome.reduce((a, r) => a + over(at, r), 0)
  }
  if (cost(left, top) === 0) return usual
  // the canvas' corners: floating-ui sets the box against each corner point, inside the window
  const cv = document.querySelector('[data-region="canvas"]')?.getBoundingClientRect()
  const corners: [Box, Placement][] = cv
    ? [
        [{ x: cv.right - 8, y: cv.bottom - 8, width: 0, height: 0 }, 'top-end'],
        [{ x: cv.left + 8, y: cv.bottom - 8, width: 0, height: 0 }, 'top-start'],
        [{ x: cv.left + 8, y: cv.top + 48, width: 0, height: 0 }, 'bottom-start'],
        [{ x: cv.right - 8, y: cv.top + 48, width: 0, height: 0 }, 'bottom-end'],
      ]
    : []
  const spots = await Promise.all(corners.map(([pt, pl]) => spotOf(virt(pt), pl, 0, w, h, 6)))
  let best: [number, number] | null = null
  let least = cost(left, top)
  for (const xy of spots) {
    if (!xy) continue
    const c = cost(xy[0], xy[1])
    if (c < least) {
      least = c
      best = xy
    }
  }
  return best
    ? { top: `${best[1]}px`, left: `${best[0]}px`, width: `${w}px`, maxHeight: `${vh - best[1] - 6}px`, transformOrigin: 'center' }
    : usual
}

// floating-ui's autoUpdate keeps it placed: beside a mark it follows the mark each frame (the canvas
// pans, a pane resizes); else it follows its icon (the bar reflows) and the page (scrolled). The box
// growing is the fit's (refit), not a new place.
// A window resize the canvas refits after moves every mark 260 ms later: a box the author has not
// dragged waits for that refit and moves once, with the marks (the demo moves both in one go). The
// resize is placed a frame late, once the canvas has seen it and said whether a refit is due; one
// the author dragged is only kept in the window, at once.
// Until then it holds its place, unless the resize left part of it outside the window: then it is
// kept inside at once, with no motion, and holds there.
/** a window resize is waiting for the canvas (a frame late) or for its refit: no move but keepIn */
let held = false
const follow = () => {
  if (userAt.value || (!canvas.refitting && !held)) void place()
}
/** the box as placed (its shown height, a max-height may squeeze it) kept inside the window at once */
function keepIn(): void {
  const b = box.value
  const x = parseFloat(pos.value.left ?? '')
  const y = parseFloat(pos.value.top ?? '')
  if (!b || !Number.isFinite(x) || !Number.isFinite(y)) return
  const w = boxSize().w
  const h = b.getBoundingClientRect().height || boxSize().h
  const vw = window.innerWidth
  const vh = window.innerHeight
  if (x >= 0 && y >= 0 && x + w <= vw && y + h <= vh) return
  ++placeSeq
  const nx = Math.max(8, Math.min(vw - w - 8, x))
  const ny = Math.max(barBottom() + 4, Math.min(vh - h - 8, y))
  const next: Record<string, string> = { ...pos.value, left: `${nx}px`, top: `${ny}px` }
  if (ny + h > vh - 8) next.maxHeight = `${Math.max(0, vh - ny - 8)}px`
  b.style.transition = 'none'
  setPos(next)
  void nextTick(() => {
    void b.offsetHeight
    b.style.transition = ''
  })
}
useEventListener(window, 'resize', () => {
  if (!shown.value) return
  if (userAt.value) return void place()
  held = true
  keepIn()
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      if (canvas.refitting) return
      held = false
      if (shown.value) void place()
    }),
  )
})
watch(
  () => canvas.refitted,
  () => {
    held = false
    if (shown.value) void place()
  },
)
let stopFollow: (() => void) | null = null
watch(
  () => [box.value, shown.value && agent.beside !== null && !userAt.value ? agent.beside : null] as const,
  ([b, n]) => {
    stopFollow?.()
    stopFollow = null
    const icon = btn.value
    if (!b || (n === null && !icon)) return
    const ref: Element | VirtualElement = n !== null ? { getBoundingClientRect: () => DOMRect.fromRect(markRect(n) ?? undefined) } : icon!
    stopFollow = autoUpdate(ref, b, follow, { elementResize: false, ancestorResize: false, animationFrame: n !== null })
  },
)

// ---- the title bar is its handle: dragged, it stays where it is put; a double-click gives it back --
const moving = ref(false)
const head = ref<HTMLElement | null>(null)
/** where the press began (client px), and where the box is put */
let pressAt: [number, number] | null = null
let dragAt: [number, number] | null = null
useDraggable(box, {
  handle: head,
  onStart: (_p, e) => {
    if ((e.target as Element | null)?.closest?.('button')) return false
    pressAt = [e.clientX, e.clientY]
    dragAt = null
  },
  onMove: (p, e) => {
    if (!pressAt) return
    if (!moving.value) {
      // a press that has not moved 3 px is a click (a double-click gives it back)
      if (Math.hypot(e.clientX - pressAt[0], e.clientY - pressAt[1]) < 3) return
      moving.value = true
      chipOut()
      agent.beside = null
    }
    dragAt = clampSpot(p.x, p.y)
    pos.value = { ...pos.value, left: `${dragAt[0]}px`, top: `${dragAt[1]}px`, maxHeight: `${window.innerHeight - dragAt[1] - 8}px` }
  },
  onEnd: () => {
    pressAt = null
    if (!moving.value) return
    moving.value = false
    if (dragAt) {
      // moved by the author while the inbox shows: it stays there, there and back
      if (ib.view !== 'compose') raised = false
      wordsAt = null
      userAt.value = dragAt
      saveSession('composerAt', dragAt)
    }
  },
})
function headDouble(e: MouseEvent): void {
  if ((e.target as Element | null)?.closest?.('button')) return
  e.preventDefault()
  if (!userAt.value) return
  userAt.value = null
  saveSession('composerAt', null)
  place()
}

/** A marked thing (just marked, or gone to) under the composer the author placed: the content moves
 * it out beside the composer - the canvas pans, the frame shifts, a list scrolls - and the composer
 * stays. Nothing moves when the thing cannot fit beside it in its view. */
async function reveal(tg: MarkTarget): Promise<void> {
  if (!userAt.value || !shown.value || !box.value) return
  const r = rectOf(tg)
  if (!r) return
  const b = box.value.getBoundingClientRect()
  const p: Rect = { x: b.left, y: b.top, width: b.width, height: b.height }
  const clip = seenOf(tg)?.clip ?? { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight }
  const top = Math.max(clip.y, barBottom())
  const view: Rect = { x: clip.x, y: top, width: clip.width, height: clip.y + clip.height - top }
  const onCanvas = tg.kind === 'node' || tg.kind === 'area' || tg.kind === 'wire'
  const inList = tg.kind === 'dom' || tg.kind === 'around'
  if (!onCanvas && tg.kind !== 'frame' && !inList) return
  const d = revealShift(r, p, view, !inList)
  if (!d) return
  const settle = () => new Promise((done) => setTimeout(done, motionMs() + 40))
  if (onCanvas) {
    canvas.panBy(d[0], d[1])
    return void (await settle())
  }
  if (tg.kind === 'frame') {
    ins.shiftBy(d[0], d[1])
    return void (await settle())
  }
  let sc = domOf(tg.ref)?.parentElement ?? null
  while (sc && sc !== document.body) {
    const cs = getComputedStyle(sc)
    if (/(auto|scroll)/.test(cs.overflowY) && sc.scrollHeight > sc.clientHeight) break
    sc = sc.parentElement
  }
  if (!sc || sc === document.body) return
  sc.scrollBy?.({ top: -d[1], behavior: motionMs() > 0 ? 'smooth' : 'auto' })
  await settle()
}

// ---- the inbox: the button in the title bar turns the box to the list of what was handed over;
// a row opens an item; ← and Esc step back one view at a time ----
/** which way the views slide: 1 deeper (in from the right), -1 back */
const dir = ref(1)
let inboxSeq = 0
/** the box may go up for the inbox (until the author moves it there) */
let raised = false
/** the inbox shows and the box makes room for it: from where it placed itself, or from the
 * author's spot (not saved), until the author moves it while it shows */
const inboxUp = () => ib.view !== 'compose' && (!userAt.value || raised)
/** The inbox button. Like 預覽, the box first goes up just as far as the list needs (from wherever
 * it stands, the author's spot included: the move is not saved; not at all when the list fits), and
 * only once it is there does the list take the words' place. */
async function toggleInbox(): Promise<void> {
  const k = ++inboxSeq
  if (ib.view !== 'compose') {
    dir.value = -1
    ib.view = 'compose'
    return
  }
  dir.value = 1
  // pressed again before the box went back: it does not
  clearTimeout(refitTimer)
  sliding = false
  const need = agent.open ? await listNeeds() : 0
  if (k !== inboxSeq || ib.view !== 'compose') return
  if (need && agent.open) {
    wordsAt ??= { ...pos.value }
    raised = true
    const ms = riseFor(need) ? motionMs() : 0
    if (ms) await later(ms)
    if (k !== inboxSeq || ib.view !== 'compose' || !agent.open) return
  }
  ib.view = 'list'
}
/** one step back (an item → the list → the words); false when there is none */
function goBack(): boolean {
  dir.value = -1
  return ib.back()
}
/** the words are a rewrite of an item (sending makes a new one); ← and Esc drop it */
const editing = computed(() => ib.view === 'compose' && !!ib.rewriting)
/** the words are why a draft goes back (sending sends it back); ← and Esc keep the draft */
const sendingBack = computed(() => (ib.view === 'compose' ? ib.returning : null))
/** ←'s tip */
const backTip = computed(() =>
  editing.value ? t('ib.cancelEditTip', { id: ib.rewriting?.id }) : sendingBack.value ? t('ver.returnCancelTip', { n: sendingBack.value.n }) : t('ib.backTip'),
)
// a draft to send back takes a box already open: the caret goes into it (one just opening does so itself)
watch(
  () => ib.returning?.n,
  (n) => {
    if (n !== undefined && agent.open && ready.value) void nextTick(() => field.value?.focus())
  },
)
/** it ended, sent or not, and the box folded: the keyboard goes back to the trash it came from, or
 * to the version chip when the review is over (never from something the author has since focused) */
watch(
  () => ib.returning,
  (now, was) => {
    if (!was || now || agent.open) return
    void nextTick(() => {
      const on = document.activeElement
      if (on && on !== document.body && !box.value?.contains(on)) return
      const to = document.querySelector<HTMLElement>('.rvb-w.on [data-a="reject"]') ?? document.querySelector<HTMLElement>('[data-version-chip]')
      to?.focus({ preventScroll: true })
    })
  },
)
/** the title bar's words for the view shown */
const title = computed(() => {
  const x = ib.current
  if (ib.view === 'item' && x) return `#${x.id} · ${t(`ib.kind.${x.kind}`)}`
  return ib.view === 'list' ? t('ib.title') : ''
})
/** the list is laid out unseen, to read its height */
const sizing = ref(false)
const views = ref<HTMLElement | null>(null)
const ghost = ref<HTMLElement | null>(null)
/** The inbox's scroller (the list, or an open item's words) gives way as the preview's does: at most
 * `capFor` in the room under `top`, with `rest` the box without it. */
function viewCap(rest: number, top = barBottom() + 4): void {
  views.value?.style.setProperty('--view-max', `${capFor(rest, window.innerHeight - 8 - top)}px`)
}
/** the box's height once the list is in it, fitted as the preview is (nothing paints between) */
async function listNeeds(): Promise<number> {
  sizing.value = true
  await nextTick()
  const rest = (box.value?.offsetHeight ?? 0) - (views.value?.offsetHeight ?? 0)
  viewCap(rest)
  const h = rest + (ghost.value?.querySelector<HTMLElement>('.ib-list')?.offsetHeight ?? 0)
  sizing.value = false
  return h
}
/** the inbox view on screen, fitted under `top`; the box's height then */
function fitView(top?: number): number {
  const all = [...(views.value?.querySelectorAll<HTMLElement>('.ib-list, .ib-scroll') ?? [])]
  const sc = all.find((x) => x.offsetHeight > 0)
  if (sc) viewCap(fullH() - sc.offsetHeight, top)
  return fullH()
}
/** The box goes up for a height of `h`, as 預覽 makes room; true when it moved. */
function riseFor(h: number): boolean {
  const at = parseFloat(pos.value.top ?? '')
  const y = topFor(at, h)
  if (!(y < at - 1)) return false
  pos.value = { ...pos.value, top: `${y}px`, maxHeight: `${window.innerHeight - y - 8}px` }
  return true
}
/** one view slides over another and the height glides: the box's height is not read meanwhile */
let sliding = false
/** The views' height glides from `from` to the new view's, as 預覽 unfolds, and the box goes up
 * with it where it must (an item higher than the list). */
function glideViews(from: number, ms: number): void {
  const el = views.value
  if (!el) return
  el.classList.remove('gliding')
  el.style.height = ''
  // the new view's own height: the one leaving taken out for the reading (nothing paints between)
  const out = [...el.querySelectorAll<HTMLElement>('.ibv-leave-active')]
  for (const x of out) x.style.display = 'none'
  const whole = ib.view === 'compose' ? 0 : fitView()
  const to = el.offsetHeight
  for (const x of out) x.style.display = ''
  if (inboxUp()) riseFor(whole)
  if (!ms || Math.abs(to - from) < 1) return
  el.style.height = `${from}px`
  void el.offsetHeight
  el.classList.add('gliding')
  el.style.height = `${to}px`
}
function glided(): void {
  sliding = false
  views.value?.classList.remove('gliding')
  if (views.value) views.value.style.height = ''
}
/** placed again for the view it now shows */
async function refitView(): Promise<void> {
  if (agent.open) await place()
}
let refitTimer: ReturnType<typeof setTimeout> | undefined
/** where the words stood when the inbox took their place: back there after it */
let wordsAt: Record<string, string> | null = null
watch(
  () => ib.view,
  async (v, was) => {
    if (v === 'item' && was === 'list') dir.value = 1
    if (was === 'compose' && agent.open) {
      wordsAt ??= { ...pos.value }
      raised = true
    }
    if (v === 'compose') raised = false
    clearTimeout(refitTimer)
    sliding = true
    const from = views.value?.offsetHeight ?? 0
    await nextTick()
    if (v !== ib.view) return
    const ms = motionMs()
    glideViews(from, ms)
    if (v === 'compose') field.value?.focus()
    // once the view is in: placed again, or, as 預覽 folded, back where the words stood
    const done = () => {
      glided()
      if (v !== 'compose') return void refitView()
      const at = wordsAt
      wordsAt = null
      if (!at || !agent.open || moving.value) return
      // (the words may need more room than when they were left: a rewrite)
      const y = Math.max(barBottom() + 4, Math.min(parseFloat(at.top ?? ''), window.innerHeight - 8 - fullH()))
      setPos(Number.isFinite(y) && y < parseFloat(at.top ?? '') ? { ...at, top: `${y}px`, maxHeight: `${window.innerHeight - y - 8}px` } : at)
    }
    if (ms) refitTimer = setTimeout(done, ms)
    else done()
  },
)
// the box folds in the view it was in; it opens again on the words, placed afresh
watch(
  () => agent.open,
  (on) => {
    clearTimeout(refitTimer)
    glided()
    wordsAt = null
    raised = false
    if (on) ib.view = 'compose'
  },
)

/** 🤖: the composer opens or folds (folding ends marking) */
function toggle(): void {
  agent.open = !agent.open
}
/** fold back into the icon; `focus`: the keyboard goes back to it (×, Esc), or to the badge it
 * was opened beside (the next open is in the usual place) */
function close(focus: boolean): void {
  const n = agent.beside
  agent.open = false
  agent.beside = null
  if (!focus) return
  const badge = n === null ? null : badgeOf(n)
  ;(badge ?? btn.value)?.focus({ preventScroll: true })
}

// the composer closed (×, Esc, 🤖, sent): marking ends with it, so it always opens with marking off
watch(
  () => agent.open,
  (on) => {
    if (on) return
    marks.stop()
    // folded with nothing written: the next open is the composer's own
    if (ib.returning && !agent.hasSomething && !agent.sending) ib.dropReturn()
  },
)

/** 標記: marking on or off (the composer stays where it is) */
function toggleMarking(): void {
  if (marks.picking) marks.stop()
  else marks.start()
}

// ---- the words: the stores hold them (one model, one history); the field (Tiptap) shows them ----
const field = ref<InstanceType<typeof PromptField> | null>(null)
/** the field's element */
const fieldEl = () => field.value?.dom() ?? null

/** the mark the pointer is on in the field: its thing lights on the page, its card shows */
const card = ref<{ n: number; style: Record<string, string> } | null>(null)
const cardMark = computed(() => (card.value ? (marks.marks.find((m) => m.n === card.value!.n) ?? null) : null))
const cardSpan = computed(() => (cardMark.value ? spanPic(cardMark.value.target) : null))
const tokOf = (n: number) => `@${t('mk.word')}${n}`
function chipIn(el: HTMLElement, n: number): void {
  marks.hovered = n
  const c = el.getBoundingClientRect()
  const b = box.value?.getBoundingClientRect()
  // an incident's card holds two pictures and what lies between them: wider
  const W = marks.marks.some((m) => m.n === n && spanOf(m.target)) ? 280 : 180
  const left = b && b.left - W - 8 >= 6 ? b.left - W - 8 : (b?.right ?? c.right) + 8
  card.value = { n, style: { left: `${Math.min(window.innerWidth - W - 6, left)}px`, top: `${Math.max(6, c.top - 8)}px`, width: `${W}px` } }
}
function chipOut(): void {
  marks.hovered = null
  card.value = null
}
// marks made while it is open (Alt+click): it moves off them, the page stays
watch(
  () => marks.marks.length,
  () => {
    if (shown.value && agent.beside === null) nextTick(place)
  },
)

/** the caret at the end of mark n's line (a badge's goTo), else at the end of the text */
async function caretAt(n: number | null): Promise<void> {
  await nextTick()
  field.value?.caretAtLine(n)
}

/** the box was opened but a placing was superseded by another before it showed: the field takes the
 * focus once the box is shown (a hidden box cannot) */
let focusWhenShown = false
watch(ready, (on) => {
  if (!on || !focusWhenShown) return
  focusWhenShown = false
  void nextTick(() => field.value?.focus())
})
watch(
  () => agent.open,
  async (on) => {
    ready.value = false
    focusWhenShown = false
    if (!on) return
    // one floating box at a time: the run start box folds away (the versions list watches this too)
    if (rs.isOpen) rs.close()
    await nextTick()
    await place()
    // 預覽 kept on from before: fitted and placed whole as it appears
    if (pv.value) await placeWhole()
    await nextTick()
    if (ready.value) field.value?.focus()
    else focusWhenShown = true
  },
  { immediate: true },
)
// a badge's goTo: beside its mark, the caret at the end of its line
watch(
  () => agent.caret,
  (c) => {
    if (!c || !agent.open) return
    place()
    void caretAt(c.n)
  },
)

/** Tab and Shift+Tab stay inside the box (PrimeVue's FocusTrap: its two hidden ends send the focus
 * round), through every control in it - the field, the buttons, 預覽's pictures */
const vFocustrap = FocusTrap
/** the box's one child: the trap watches its own children, and a part coming or going (the card, a
 * judgement) must never pull the focus into the box from the page */
const inner = ref<HTMLElement | null>(null)

function onKey(e: KeyboardEvent): void {
  const mod = e.ctrlKey || e.metaKey
  // (the field's own keys - Ctrl+Z, Ctrl+Y, Enter - are the field's)
  if (mod && !e.altKey && /^[zy]$/i.test(e.key) && fieldEl()?.contains(e.target as globalThis.Node)) return
  if (e.key === 'Escape') {
    // marking ends first, and the composer stays; then the inbox steps back, one view at a time
    e.preventDefault()
    e.stopPropagation()
    if (marks.picking) marks.stop()
    else if (!goBack()) close(true)
  } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault()
    e.stopPropagation()
    void agent.send()
  } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Home' || e.key === 'End') {
    // typing moves the caret, never the step
    e.stopPropagation()
  }
}

// an empty composer folds on a click outside; one holding words or marks stays (the click still
// does what it does there: a node is selected, a step chosen)
function outside(e: PointerEvent): void {
  if (!shown.value || agent.hasSomething) return
  const el = e.target as Element | null
  if (!el || box.value?.contains(el) || btn.value?.contains(el) || el.closest?.('.p-toast-message, .pv-zoom, .p-image-mask, [data-a="reject"]')) return
  agent.open = false
}
// while marking, Esc is marking's (it ends, the composer stays)
const offEsc = register('popover', () => shown.value && !marks.picking, () => {
  if (!goBack()) close(true)
})
useEventListener(document, 'pointerdown', outside, true)
onMounted(() => {
  marks.revealer = reveal
})
// the parts of the box are watched again when one comes or goes
watch(
  () => [box.value, field.value, !!lostMark.value] as const,
  () => void nextTick(watchParts),
)
onBeforeUnmount(() => {
  if (marks.revealer === reveal) marks.revealer = null
  clearTimeout(pvTimer)
  clearTimeout(refitTimer)
  offEsc()
  stopFollow?.()
})

</script>

<template>
  <button
    ref="btn"
    v-tooltip.bottom="t('ag.open')"
    type="button"
    class="ag-btn"
    data-agent
    aria-haspopup="dialog"
    :aria-expanded="agent.open"
    :aria-label="t('ag.aria')"
    @click="toggle"
  >
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 8V4H8" /><rect width="16" height="12" x="4" y="8" rx="2" /><path d="M2 14h2M20 14h2M15 13v2M9 13v2" />
    </svg>
  </button>
  <Teleport to="body">
    <Transition name="ag">
      <div
        v-if="shown"
        ref="box"
        v-focustrap
        class="ag"
        :class="{ ghost: marks.drawing, moving, placed: !!userAt }"
        role="dialog"
        :aria-label="t('ag.aria')"
        :style="ready ? pos : { ...pos, visibility: 'hidden' }"
        @keydown="onKey"
      >
        <div ref="inner" class="ag-in">
        <div ref="head" class="ag-h" @dblclick="headDouble">
          <Button
            v-if="ib.view === 'item' || editing || sendingBack"
            v-tooltip.bottom="backTip"
            class="ag-x ag-back"
            variant="text"
            severity="secondary"
            size="small"
            data-a="back"
            :aria-label="keyless(backTip)"
            @click="goBack"
          >
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3 5 8l5 5" /></svg>
          </Button>
          <svg v-else-if="ib.view === 'compose'" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
          <span v-if="editing" class="ag-where ag-title ag-editing" data-editing>{{ t('ib.editing', { id: ib.rewriting?.id }) }}</span>
          <span v-else-if="sendingBack" class="ag-where ag-title ag-editing" data-returning>{{ t('ver.returning', { n: sendingBack.n }) }}</span>
          <span v-else-if="ib.view === 'compose'" v-tooltip.bottom="`${t('ag.whereTip')}\n${t('ag.dragTip')}`" class="ag-where">{{ agent.where }}</span>
          <span v-else class="ag-where ag-title">{{ title }}</span>
          <!-- left of the inbox button, which stays under the pointer: pressed twice it opens and goes back -->
          <Transition name="ag-fade">
            <Button
              v-if="ib.view === 'list'"
              v-tooltip.bottom="ib.onlyHere ? t('ib.showEvery') : scenarioId ? t('ib.onlyHere', { id: scenarioId }) : t('ib.onlyThis')"
              class="ag-x ag-inbox"
              variant="text"
              severity="secondary"
              size="small"
              data-a="inbox-here"
              :aria-pressed="ib.onlyHere"
              :aria-label="t('ib.onlyThis')"
              @click="ib.onlyHere = !ib.onlyHere"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M22 3H2l8 9.46V19l4 2v-8.54z" /></svg>
            </Button>
          </Transition>
          <Button
            v-tooltip.bottom="ib.view === 'compose' ? (ib.count ? `${t('ib.openTip')}\n${t('ib.waitTip', { n: ib.count })}` : t('ib.openTip')) : t('ib.closeTip')"
            class="ag-x ag-inbox"
            variant="text"
            severity="secondary"
            size="small"
            data-a="inbox"
            :aria-pressed="ib.view !== 'compose'"
            :aria-label="t('ib.title')"
            @click="toggleInbox"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M22 12h-6l-2 3h-4l-2-3H2" /><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" /></svg>
            <Transition name="ag-fade"><span v-if="ib.count && ib.view === 'compose'" class="ag-wait" data-wait>{{ ib.count }}</span></Transition>
          </Button>
          <Button
            v-tooltip.bottom="t('ag.close')"
            class="ag-x"
            variant="text"
            severity="secondary"
            size="small"
            data-a="close"
            :aria-label="t('ag.close')"
            @click="close(true)"
          >
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
          </Button>
        </div>
        <div ref="views" class="ag-views" :style="{ '--ib-dir': dir }">
        <Transition name="ibv">
        <div v-show="ib.view === 'compose'" class="ag-compose">
        <div v-if="lostMark" class="ag-lost" data-lost role="status">
          <img v-if="lostMark.thumb" :src="lostMark.thumb" alt="" />
          <span>{{ t('mk.gone') }}</span>
        </div>
        <PromptField ref="field" class="ag-ed" @chip-in="chipIn" @chip-out="chipOut" />
        <div v-if="card && cardMark" class="ag-card" :style="card.style" role="tooltip">
          <SpanThumbs v-if="cardSpan" :span="cardSpan.span" :tail="cardSpan.tail" size="card" />
          <img v-else-if="cardMark.thumb" :src="cardMark.thumb" alt="" />
          <span v-else class="ag-card-none">{{ marks.frameGone.has(targetKey(cardMark.target)) ? t('mk.peekFrameGone') : t('mk.peekNone') }}</span>
          <b>{{ tokOf(cardMark.n) }} · {{ targetName(cardMark.target, t) }}</b>
          <span class="key-text" v-html="keyHtml(t('mk.chipKeys'))" />
        </div>
        <div ref="pvPart" class="ag-pv" :class="{ on: unfolded }">
          <div>
            <!-- one box scrolls: the pictures, the note and the text together. It is no Tab stop: a
                 browser makes a scroller with nothing focusable in it one (nothing marked), and the
                 round from the text goes to the pictures, then 預覽 -->
            <div v-show="pv || folding" ref="pvScroll" class="pv-box" tabindex="-1">
            <template v-if="(pv || folding) && pvPics.length">
              <div class="pv-imgs">
                <figure
                  v-for="s in pvPics"
                  :id="`pv-mark-${s.mark}`"
                  :key="s.key"
                  v-tooltip.bottom="shotTip(s)"
                  class="pv-th"
                  :data-shot="s.key"
                  :aria-busy="s.wait ? 'true' : undefined"
                >
                  <SpanThumbs v-if="s.span" :span="s.span.span" :tail="s.span.tail" size="pv" />
                  <Image
                    v-else-if="s.src"
                    :src="s.src"
                    :alt="s.label"
                    preview
                    :preview-button-props="{ 'aria-label': `${s.label}: ${keyless(t('mk.zoomTip'))}`, 'aria-description': keyless(shotTip(s)) }"
                    :pt="zoomPt"
                    @hide="zoomClosed(s.key)"
                  >
                    <template #previewicon><span /></template>
                    <template #original><img class="pv-zoom-img" :src="s.src" alt="" @load="atSize($event.target as HTMLImageElement)" /></template>
                  </Image>
                  <span v-else-if="s.wait" class="pv-wait"><i class="ag-spin" aria-hidden="true" /></span>
                  <span v-else class="pv-none">{{ s.gone ? t('mk.peekFrameGone') : t('mk.peekNone') }}</span>
                  <figcaption>{{ s.label }}</figcaption>
                </figure>
              </div>
              <p class="pv-note">{{ t('mk.shotNote') }}</p>
            </template>
            <pre data-preview><template v-for="(r, i) in runs" :key="i"><span v-if="r.xml" :class="r.xml === 'tag' ? 'xt' : r.xml === 'attr' ? 'xa' : 'xv'">{{ r.text }}</span><a v-else-if="r.mark" class="pv-tok" tabindex="-1" :href="`#pv-mark-${r.mark}`" @click.prevent="toShot(r.mark)">{{ r.text }}</a><span v-else-if="r.id" v-tooltip.bottom="t('ag.idTip')" class="pv-id" :aria-description="t('ag.idTip')">{{ r.text }}</span><span v-else-if="r.num" class="nb">{{ r.text }}</span><template v-else>{{ r.text }}</template></template></pre>
            </div>
          </div>
        </div>
        <div class="ag-acts">
          <Button v-tooltip.bottom="t('ag.previewTip')" class="ag-text" size="small" data-a="preview" :aria-pressed="pv" @click="togglePreview">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></svg>
            <span>{{ t('ag.preview') }}</span>
          </Button>
          <Button
            v-tooltip.bottom="markTip"
            class="ag-text ag-mark"
            :class="{ on: marking }"
            size="small"
            data-a="mark"
            :aria-pressed="marking"
            :aria-description="keyless(markTip)"
            @click="toggleMarking"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0z" /><circle cx="12" cy="10" r="3" /></svg>
            <span>{{ marking ? t('mk.toggleOn') : t('mk.toggle') }}</span>
          </Button>
          <span class="ag-sp" />
          <span v-tooltip.bottom="agent.canSend ? undefined : sendTip" class="ag-w">
            <Button
              v-tooltip.bottom="agent.canSend ? (ib.replacing !== null ? t('ib.replaceTip', { id: ib.replacing }) : sendTip) : undefined"
              class="ag-accent"
              size="small"
              data-a="send"
              :disabled="!agent.canSend"
              :aria-busy="agent.sending || undefined"
              @click="agent.send()"
            >
              <i v-if="agent.sending" class="ag-spin" aria-hidden="true" />
              <svg v-else-if="sendingBack" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 14 4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" /></svg>
              <svg v-else viewBox="0 0 24 24" aria-hidden="true"><path d="m22 2-7 20-4-9-9-4z" /><path d="M22 2 11 13" /></svg>
              <span>{{ sendingBack ? t(agent.sending ? 'ver.rejectIng' : 'ver.sendBack') : agent.sending ? t('ag.sending') : t('ag.send') }}</span>
            </Button>
          </span>
        </div>
        </div>
        </Transition>
        <InboxView />
        <div v-if="sizing" ref="ghost" class="ag-ghost" aria-hidden="true" inert><InboxView ghost /></div>
        </div>
        </div>
      </div>
    </Transition>

  </Teleport>
</template>

<style scoped>
/* the title bar's icon button: 28 x 28, as the inspector toggle beside it */
.ag-btn {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  flex: none;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--muted);
  cursor: pointer;
}
.ag-btn:hover {
  background: color-mix(in srgb, var(--fg) 7%, transparent);
  color: var(--fg);
}
.ag-btn[aria-expanded='true'] {
  background: color-mix(in srgb, var(--fg) 10%, transparent);
  color: var(--fg);
}
.ag-btn:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
.ag-btn svg {
  width: 16px;
  height: 16px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
</style>

<style>
/* teleported to <body>: not scoped */
.ag {
  position: fixed;
  z-index: 1100;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 6px;
  overflow: auto;
  padding: 8px;
  background: var(--card);
  color: var(--fg);
  border: 1px solid var(--border-strong);
  border-radius: 8px;
  box-shadow: 0 6px 20px rgb(0 0 0 / 0.18);
  font-size: 12.5px;
}
/* it moves to a new place over the motion time (not while dragged); it fades out of the way, and
   lets the pointer through, while a box is drawn */
.ag {
  transition:
    top var(--motion) var(--ease),
    left var(--motion) var(--ease),
    opacity 150ms ease-out;
}
.ag.moving {
  transition: none;
}
.ag.ghost {
  opacity: 0;
  pointer-events: none;
}
.ag.ghost * {
  pointer-events: none;
}
@media (prefers-reduced-motion: reduce) {
  .ag,
  .ag.ghost {
    transition: none;
  }
}
/* the title bar is its handle */
.ag-h {
  cursor: move;
  user-select: none;
}
.ag-h button {
  cursor: pointer;
}
.ag-enter-active,
.ag-leave-active {
  transition:
    transform var(--motion) var(--ease),
    opacity var(--motion) var(--ease);
}
.ag-leave-active {
  transition-timing-function: ease-in;
}
.ag-enter-from,
.ag-leave-to {
  opacity: 0;
  transform: scale(0.6);
}
.ag svg {
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
/* the header row is the icon button's height: where you are, then × as the inspector's (28 x 28, 4 px from the edge) */
.ag-h {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  margin: -4px -4px 0 0;
  font-size: 11.5px;
  color: var(--muted);
}
.ag-h > svg {
  width: 13px;
  height: 13px;
  flex: none;
}
.ag-where {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ag .p-button.ag-x {
  width: 28px;
  height: 28px;
  flex: none;
  padding: 0;
  color: var(--muted);
}
.ag .p-button.ag-x svg {
  width: 16px;
  height: 16px;
  stroke-width: 1.5;
}
/* the words and the inbox share one place in the box; the one shown slides over the other */
.ag-views {
  display: grid;
  min-height: 0;
}
.ag-views > * {
  grid-area: 1 / 1;
  min-width: 0;
}
.ag-views.gliding {
  overflow-y: clip;
  transition: height var(--motion) var(--ease);
}
.ag-ghost {
  height: 0;
  overflow: hidden;
  visibility: hidden;
}
.ag-compose {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-height: 0;
}
.ag-title {
  font-weight: 600;
}
.ag-editing {
  color: var(--accent);
}
.ag-h .p-button.ag-back {
  margin-left: -6px;
}
.ag .p-button.ag-inbox {
  position: relative;
  overflow: visible;
}
.ag .p-button.ag-inbox[aria-pressed='true'] {
  background: color-mix(in srgb, var(--fg) 10%, transparent);
  color: var(--fg);
}
/* how many still wait: quiet, no colour */
.ag-wait {
  position: absolute;
  top: 1px;
  right: 0;
  min-width: 13px;
  height: 13px;
  padding: 0 3px;
  box-sizing: border-box;
  border: 1px solid var(--border-strong);
  border-radius: 7px;
  background: var(--card);
  color: var(--fg);
  font-size: 9.5px;
  line-height: 11px;
  font-variant-numeric: tabular-nums;
}
.ag-fade-enter-active,
.ag-fade-leave-active,
.ag .p-button.ag-fade-enter-active,
.ag .p-button.ag-fade-leave-active {
  /* a fading button (the inbox filter) too: PrimeVue's own button transition would replace it */
  transition: opacity 150ms ease-out;
}
.ag-fade-enter-from,
.ag-fade-leave-to {
  opacity: 0;
}
@media (prefers-reduced-motion: reduce) {
  .ag-fade-enter-active,
  .ag-fade-leave-active,
  .ag .p-button.ag-fade-enter-active,
  .ag .p-button.ag-fade-leave-active {
    transition: none;
  }
}
/* the box's one child (the focus trap's ends go round it): laid out as if it were not there */
.ag-in {
  display: contents;
}
/* a mark whose thing is gone: the picture kept when it was marked, and that it is gone */
.ag-lost {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: var(--muted);
}
.ag-lost img {
  height: 64px;
  max-width: 96px;
  object-fit: contain;
  border: 1px solid var(--border);
  border-radius: 4px;
}
/* the prompt field (the demo's .cmp): it grows with its words from 80 px to 40vh, then scrolls
   inside; its handle still sets a height. Each mark is a chip (the demo's .mention): a real inline
   box, shorter than the line, so chips stacked line on line keep a gap */
.ag-field {
  box-sizing: border-box;
  width: 100%;
  min-height: 80px;
  max-height: 40vh;
  overflow: auto;
  resize: vertical;
  padding: 6px;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  background: var(--bg);
  color: var(--fg);
  font: inherit;
  font-size: 12.5px;
  line-height: 1.6;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  outline: none;
}
.ag-field:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 1px var(--accent);
}
.ag-field.dropping {
  border-color: var(--review);
  box-shadow: 0 0 0 1px var(--review);
}
.ag-field p {
  margin: 0;
}
/* blank: the placeholder */
.ag-field p.is-editor-empty:first-child::before {
  content: attr(data-placeholder);
  float: left;
  height: 0;
  color: var(--muted);
  pointer-events: none;
}
.ag-chip {
  display: inline-block;
  line-height: 1.35;
  padding: 0 5px;
  margin: 0 1px;
  border-radius: 4px;
  background: color-mix(in srgb, var(--review) 16%, transparent);
  color: var(--review);
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
  user-select: none;
  cursor: grab;
  vertical-align: baseline;
  transition:
    background 0.12s ease-out,
    box-shadow 0.12s ease-out;
}
.ag-chip:hover,
.ag-chip.hot,
.ag-chip.anchored {
  background: color-mix(in srgb, var(--review) 28%, transparent);
  box-shadow: 0 0 0 1px var(--review);
}
.ag-chip.dragging {
  opacity: 0.4;
}
.ag-chip.new {
  animation: ag-pop 160ms var(--ease);
}
@keyframes ag-pop {
  from {
    transform: scale(0.5);
    opacity: 0;
  }
  to {
    transform: none;
    opacity: 1;
  }
}
@media (prefers-reduced-motion: reduce) {
  .ag-chip {
    transition: none;
  }
  .ag-chip.new {
    animation: none;
  }
}
.ag-card {
  position: fixed;
  z-index: 1101;
  display: flex;
  flex-direction: column;
  gap: 4px;
  box-sizing: border-box;
  padding: 6px;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  background: var(--card);
  box-shadow: 0 6px 20px rgb(0 0 0 / 0.18);
  font-size: 11.5px;
  color: var(--muted);
  pointer-events: none;
}
.ag-card img {
  width: 100%;
  max-height: 110px;
  object-fit: contain;
  border-radius: 4px;
}
.ag-card b {
  color: var(--fg);
  font-weight: 600;
}
.ag-spin {
  width: 12px;
  height: 12px;
  flex: none;
  border: 2px solid color-mix(in srgb, currentColor 30%, transparent);
  border-top-color: currentColor;
  border-radius: 50%;
  animation: ag-spin 0.8s linear infinite;
}
@keyframes ag-spin {
  to {
    transform: rotate(360deg);
  }
}
@media (prefers-reduced-motion: reduce) {
  .ag-spin {
    animation: none;
  }
}
.ag-card-none {
  color: var(--muted);
  font-size: 11px;
}
.pv-imgs {
  display: flex;
  gap: 6px;
  overflow-x: auto;
  padding-bottom: 2px;
}
.pv-th {
  margin: 0;
  display: flex;
  flex: none;
  flex-direction: column;
  align-items: center;
  gap: 2px;
}
.pv-th img {
  height: 64px;
  max-width: 120px;
  object-fit: contain;
  border: 1px solid var(--border);
  border-radius: 4px;
}
.pv-th figcaption {
  font-size: 11px;
  color: var(--muted);
}
.pv-note {
  margin: 4px 0;
  font-size: 11px;
  color: var(--muted);
}
/* the handoff's own tags, as the demo colours them: name, attribute, value (never the author's words) */
.ag-pv pre .xt {
  color: var(--past);
}
.ag-pv pre .xa {
  color: var(--review);
}
.ag-pv pre .xv {
  color: var(--ok);
}
.ag-pv pre .pv-id {
  text-decoration: underline dotted;
  text-underline-offset: 3px;
  cursor: help;
}
.ag-pv pre .pv-tok {
  color: var(--review);
  text-decoration: none;
}
/* the preview unfolds in place */
.ag-pv {
  display: grid;
  grid-template-rows: 0fr;
  transition: grid-template-rows var(--motion) var(--ease);
}
.ag-pv.on {
  grid-template-rows: 1fr;
}
.ag-pv > div {
  overflow: hidden;
  min-height: 0;
}
/* the text wraps at spaces (and between CJK characters); a number is one run that never splits.
   It has no scroll of its own: the box around the pictures, the note and it scrolls as one */
.ag-pv .pv-box {
  max-height: 46vh;
  overflow: auto;
  margin-top: 6px;
  padding: 6px;
  border: 1px solid var(--border);
  border-radius: 6px;
}
.ag-pv pre {
  margin: 0 0 6px;
  font: 11px/1.45 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  word-break: normal;
}
.ag-pv pre .nb {
  white-space: nowrap;
}
.ag-acts {
  display: flex;
  align-items: center;
  gap: 6px;
}
.ag-sp {
  flex: 1;
}
.ag-w {
  display: inline-flex;
}
.ag .p-button.ag-text,
.ag .p-button.ag-accent {
  height: 26px;
  gap: 6px;
  padding: 0 10px;
  border-radius: 6px;
  font-size: 12px;
  flex: none;
  white-space: nowrap;
}
.ag .p-button.ag-text svg,
.ag .p-button.ag-accent svg {
  width: 14px;
  height: 14px;
}
.ag .p-button.ag-text {
  border: 1px solid var(--border-strong);
  background: var(--card);
  color: var(--fg);
  font-weight: 400;
}
.ag .p-button.ag-text:not(:disabled):hover,
.ag .p-button.ag-text[aria-pressed='true'] {
  border-color: var(--border-strong);
  background: color-mix(in srgb, var(--fg) 10%, var(--card));
  color: var(--fg);
}
.ag .p-button.ag-accent {
  border: 1px solid var(--accent);
  background: var(--accent);
  color: var(--bg);
  font-weight: 600;
}
.ag .p-button.ag-accent:not(:disabled):hover {
  border-color: var(--accent);
  background: var(--accent);
  color: var(--bg);
  filter: brightness(1.1);
}
.ag .p-button:disabled {
  opacity: 0.4;
}
/* 標記中: filled in the marking colour, so it reads as on at a glance */
.ag .p-button.ag-mark {
  transition:
    background-color 150ms ease-out,
    color 150ms ease-out,
    border-color 150ms ease-out;
}
.ag .p-button.ag-mark.on,
.ag .p-button.ag-mark.on:not(:disabled):hover {
  border-color: var(--review);
  background: var(--review);
  color: #fff;
}
.ag .p-button.ag-mark.on:not(:disabled):hover {
  background: color-mix(in srgb, var(--review) 88%, #000);
}
:root.dark .ag .p-button.ag-mark.on {
  color: #10131a;
}
@media (prefers-reduced-motion: reduce) {
  .ag .p-button.ag-mark {
    transition: none;
  }
}
/* a picture not drawn yet (or none): as tall as a picture can be, so the box does not grow when one arrives */
.pv-wait,
.pv-none {
  box-sizing: border-box;
  width: 96px;
  height: 64px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--border);
  border-radius: 4px;
  color: var(--muted);
}
/* a mark with no picture (it was never on screen): its slot says so */
.pv-none {
  padding: 4px;
  font-size: 11px;
  text-align: center;
}
/* a drawn picture opens at its own size (PrimeVue Image): its whole thumbnail is the button, no eye */
.pv-th .p-image {
  position: relative;
  display: inline-flex;
}
.pv-th .p-image-preview-mask {
  position: absolute;
  inset: 0;
  opacity: 1;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  cursor: zoom-in;
}
.pv-th:hover img {
  border-color: var(--accent);
}
.pv-th .p-image-preview-mask:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.p-image-mask.pv-zoom {
  position: fixed;
  inset: 0;
  z-index: 1200;
  display: flex;
  overflow: auto;
  background: rgb(0 0 0 / 0.6);
  cursor: zoom-out;
  outline: none;
}
.pv-zoom-in {
  margin: auto;
  padding: 16px;
}
.pv-zoom img {
  display: block;
  max-width: none;
  border-radius: 4px;
  box-shadow: 0 8px 32px rgb(0 0 0 / 0.5);
}
</style>
