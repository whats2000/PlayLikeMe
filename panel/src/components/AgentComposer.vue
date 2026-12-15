<script setup lang="ts">
// The title bar's agent icon and the composer it opens. The composer grows out of the icon with the
// focus in its text field; ×, Esc or a click outside fold it back into the icon and keep the words
// and judgements. Its header says where the author is (attached for them) and is its handle: a drag
// there moves it (kept for the session), a double-click gives it back to its own placing. 預覽 shows
// the exact text the agent receives at once, and the pictures as they are drawn; 標記 turns marking
// on and off (標記中 while on; the composer stays open, and fades out of the way while a box is
// drawn); 交給 agent (or Ctrl+Enter) records the handoff with the daemon. Tab stays inside it:
// × → text → 預覽 → 標記 → 交給 agent, round again. A badge's (or a chip's) goTo opens it beside its
// mark, the caret at the end of that mark's line - unless the author placed it.
import Button from 'primevue/button'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { vTooltip } from '../directives/tooltip'
import { numberRuns, TRANSITION } from '../domain/handoff'
import { register } from '../domain/escStack'
import { lineEnd, snapCaret, tokenSpans } from '../domain/markText'
import { domOf, rectOf, seenOf, targetKey, targetName, type MarkTarget, type Rect } from '../domain/markTarget'
import { revealShift } from '../domain/markReveal'
import { loadSession, saveSession } from '../domain/session'
import { motionMs } from '../canvas/motion'
import { cropOf, panelShot } from '../composables/markShot'
import { useAgent } from '../stores/agent'
import { useCanvas } from '../stores/canvas'
import { useConnection } from '../stores/connection'
import { useInspector } from '../stores/inspector'
import { useMarks } from '../stores/marks'
import { useRunStart } from '../stores/runStart'
import { useRunStatus } from '../composables/useRunStatus'

const { t } = useI18n()
const agent = useAgent()
const conn = useConnection()
const rs = useRunStart()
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
const ta = ref<HTMLTextAreaElement | null>(null)
const pv = ref(false)
/** the preview part unfolded (after 預覽 has made room for it) */
const unfolded = ref(false)
const pvPart = ref<HTMLElement | null>(null)
/** the preview's one scroller (pictures, note and text) */
const pvScroll = ref<HTMLElement | null>(null)
const mirror = ref<HTMLElement | null>(null)

const n = computed(() => agent.judgements.length)
const btnTip = computed(() => (n.value ? t('ag.badgeTip', { n: n.value }, n.value) : t('ag.open')))
/** 標記's tip: how marking works (on: how it ends), and how many marks there are */
const markTip = computed(() => {
  const k = marks.marks.length
  const count = k ? `\n${t('mk.count', { n: k }, k)}` : ''
  return marks.picking ? `${t('mk.tipOn')}${count} · Esc` : `${t('mk.tip')}${count}`
})
const sendTip = computed(() => (conn.offline ? t('ag.offlineTip') : !agent.hasSomething ? t('ag.emptyTip') : t('ag.sendTip')))
/** the preview's text in runs: numbers kept whole, each @圖片N a link to its picture */
const runs = computed(() => {
  // built only while 預覽 is open: a keystroke with it closed builds no handoff text
  if (!pv.value) return []
  const tok = new RegExp(`@${t('mk.word')}(\\d+)(?!\\d)`, 'g')
  const out: { text: string; num?: boolean; mark?: number }[] = []
  const text = agent.preview
  let at = 0
  for (const m of text.matchAll(tok)) {
    if (m.index > at) out.push(...numberRuns(text.slice(at, m.index)))
    out.push({ text: m[0], mark: Number(m[1]) })
    at = m.index + m[0].length
  }
  if (at < text.length) out.push(...numberRuns(text.slice(at)))
  return out
})
// 預覽 shows the pictures as the agent gets them: the whole panel (整頁), then each mark cut from
// it with its place outlined. The text shows at once; the pictures are drawn behind it (the composer
// stays on the page and is left out of the picture), each not drawn yet a spinner. The row is
// derived from the marks: one taken out (its chip deleted, clicked again, the prompt cleared) leaves
// in the same paint, one put back (Ctrl+Z) or added shows at once - its crop or thumbnail if it has
// one, else a spinner. Only a change in the marks draws again, once they have settled (never inside
// the edit); an older drawing that lands late is dropped. Typing never draws.
const page = ref<string | null>(null)
const crops = shallowRef(new Map<string, string>())
/** a drawing is under way */
const drawingShots = ref(false)
let shotsFor = 0
/** Taking the pictures blocks the page for a moment: it waits until 預覽 has unfolded (its spinners
 * shown), then two frames so they have painted. Open, it stays open for a redraw. */
let gate: Promise<void> = Promise.resolve()
let openGate: () => void = () => {}
const twoFrames = () => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())))
async function drawShots(): Promise<void> {
  const k = ++shotsFor
  drawingShots.value = true
  await gate
  await twoFrames()
  if (k !== shotsFor || !pv.value) return
  const shot = await panelShot()
  if (k !== shotsFor || !pv.value) return
  if (shot) {
    const made = new Map<string, string>()
    for (const m of marks.marks) {
      const r = rectOf(m.target)
      const src = r ? await cropOf(shot, r) : null
      if (k !== shotsFor) return
      if (src) made.set(targetKey(m.target), src)
    }
    page.value = shot
    // a mark's crop from before stays when this drawing could not cut it again
    crops.value = new Map([...crops.value, ...made])
  }
  drawingShots.value = false
}
let againTimer: ReturnType<typeof setTimeout> | undefined
watch(pv, (on) => {
  shotsFor++
  clearTimeout(againTimer)
  page.value = null
  crops.value = new Map()
  drawingShots.value = false
  openGate()
  if (!on) return
  gate = new Promise((done) => (openGate = done))
  void drawShots()
})
/** how long the marks must stay as they are before the page is drawn again (a run of deletes draws
 * once, after the edits have painted) */
const AGAIN_MS = 300
// the marks changed while 預覽 is open: drawn again once they settle
watch(
  () => marks.marks.map((m) => targetKey(m.target)).join('|'),
  () => {
    if (!pv.value) return
    shotsFor++
    drawingShots.value = true
    clearTimeout(againTimer)
    againTimer = setTimeout(() => void drawShots(), AGAIN_MS)
  },
)
interface Shot {
  key: string
  /** null: not drawn yet (a spinner) */
  src: string | null
  label: string
  mark: number | null
}
const pvShots = computed<Shot[]>(() => {
  if (!pv.value) return []
  const list: Shot[] = []
  if (page.value || drawingShots.value)
    list.push({ key: 'page', src: page.value ? `data:image/png;base64,${page.value}` : null, label: t('mk.pvShot'), mark: null })
  for (const m of marks.marks) {
    const src = crops.value.get(targetKey(m.target)) ?? m.thumb
    if (src || drawingShots.value) list.push({ key: `m${m.n}`, src: src ?? null, label: tokOf(m.n), mark: m.n })
  }
  return list
})

// ---- a drawn picture in 預覽 opens at its own size over everything; a click or Esc closes it ----
const zoom = shallowRef<{ src: string; from: HTMLElement } | null>(null)
const zoomEl = ref<HTMLElement | null>(null)
/** the thumbnail's rect as a transform of the big picture: it grows out of it, shrinks back in */
function fromThumb(big: HTMLElement, thumb: Element | null | undefined): string | null {
  const a = thumb?.getBoundingClientRect()
  const z = big.getBoundingClientRect()
  if (!a || !z.width || !z.height) return null
  return `translate(${a.left + a.width / 2 - (z.left + z.width / 2)}px, ${a.top + a.height / 2 - (z.top + z.height / 2)}px) scale(${a.width / z.width}, ${a.height / z.height})`
}
async function openZoom(s: Shot, e: Event): Promise<void> {
  if (!s.src) return
  zoom.value = { src: s.src, from: e.currentTarget as HTMLElement }
  await nextTick()
  const o = zoomEl.value
  o?.focus({ preventScroll: true })
  const big = o?.querySelector('img')
  const ms = motionMs()
  if (!o || !big || ms <= 0 || typeof big.animate !== 'function') return
  const go = (): void => {
    const tf = fromThumb(big, zoom.value?.from.querySelector('img'))
    if (!tf) return
    big.animate([{ transform: tf }, { transform: 'none' }], { duration: ms, easing: 'ease-out' })
    o.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ms, easing: 'ease-out' })
  }
  if (big.complete) go()
  else big.addEventListener('load', go, { once: true })
}
function closeZoom(): void {
  const z = zoom.value
  if (!z) return
  const o = zoomEl.value
  const big = o?.querySelector('img')
  const done = (): void => {
    if (zoom.value !== z) return
    zoom.value = null
    if (z.from.isConnected) z.from.focus({ preventScroll: true })
  }
  const ms = Math.round(motionMs() * 0.9)
  if (!o || !big || ms <= 0 || typeof o.animate !== 'function') return done()
  const tf = fromThumb(big, z.from.querySelector('img'))
  if (tf) big.animate([{ transform: 'none' }, { transform: tf }], { duration: ms, easing: 'ease-out', fill: 'forwards' })
  o.animate([{ opacity: 1 }, { opacity: 0 }], { duration: ms, easing: 'ease-out', fill: 'forwards' }).onfinish = done
}
function zoomKey(s: Shot, e: KeyboardEvent): void {
  if (e.key !== 'Enter' && e.key !== ' ') return
  e.preventDefault()
  e.stopPropagation()
  void openZoom(s, e)
}
/** Esc closes the picture only (never the composer, never marking) */
function zoomEsc(e: KeyboardEvent): void {
  if (!zoom.value || e.key !== 'Escape') return
  e.preventDefault()
  e.stopImmediatePropagation()
  closeZoom()
}
watch(pv, (on) => {
  if (!on) zoom.value = null
})
/** a picture's tip: what it is, and that a click shows it at its own size */
const shotTip = (s: Shot) => `${s.mark === null ? t('mk.pvShotTip') : t('mk.pvMarkTip', { tok: s.label })}${s.src ? `\n${t('mk.zoomTip')}` : ''}`
/** a token in the preview: its picture comes into view */
function toShot(n: number): void {
  box.value?.querySelector(`#pv-mark-${n}`)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
}
const asName = (as: string) => (as === TRANSITION ? t('judge.transition') : as)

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
function pvFit(at?: number): void {
  const b = box.value
  const part = pvPart.value
  const sc = pvScroll.value
  if (!b || !part || !sc) return
  const vh = window.innerHeight
  // the box's top: as high as it may go (it is being placed), or where it is (it stays)
  const top = at ?? barBottom() + 4
  const rest = b.scrollHeight + 2 - part.offsetHeight
  sc.style.maxHeight = `${Math.round(Math.max(80, Math.min(vh * 0.46, vh - 8 - top - rest - 6)))}px`
}
/** The prompt field resized (its handle, or its text grew), or another part of the box: with 預覽
 * open the preview gives the room where the box is; only when it is down to its least and the box
 * still passes the window's bottom is the box placed again. */
function refit(): void {
  const b = box.value
  if (!b || !pv.value || !unfolded.value || unfolding) return
  pvFit(b.getBoundingClientRect().top)
  if (b.getBoundingClientRect().top + fullH() > window.innerHeight - 8) place()
}
let fitRo: ResizeObserver | undefined
function watchParts(): void {
  fitRo?.disconnect()
  fitRo = undefined
  const b = box.value
  if (!b || typeof ResizeObserver === 'undefined') return
  fitRo = new ResizeObserver(refit)
  // the parts that can change height, not the preview itself
  for (const el of [...b.children, ...(ta.value ? [ta.value] : [])]) if (el !== pvPart.value) fitRo.observe(el)
}
async function roomFor(): Promise<void> {
  pvFit()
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
  const y = Math.max(barBottom() + 4, Math.min(r.top, window.innerHeight - 8 - (r.height + need)))
  if (y >= r.top - 1) return
  pos.value = { ...pos.value, top: `${y}px`, maxHeight: `${window.innerHeight - y - 8}px` }
  const ms = motionMs()
  if (ms) await later(ms)
}
async function togglePreview(): Promise<void> {
  const k = ++pvSeq
  clearTimeout(pvTimer)
  unfolding = false
  if (pv.value) {
    pv.value = false
    unfolded.value = false
    // folded, it goes back where it belongs
    const ms = motionMs()
    if (!ms) return place()
    pvTimer = setTimeout(() => {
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
  // unfolded: the pictures may be taken
  const ms = motionMs()
  pvTimer = setTimeout(() => {
    if (k !== pvSeq) return
    openGate()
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
/** the title bar's bottom: the composer never goes over it */
const barBottom = () => {
  const r = document.querySelector('[data-region="titlebar"]')?.getBoundingClientRect()
  return r && r.height > 0 ? r.bottom : 0
}
function boxSize(): { w: number; h: number } {
  const r = box.value?.getBoundingClientRect()
  return { w: box.value?.offsetWidth || r?.width || Math.min(360, window.innerWidth - 12), h: fullH() || r?.height || 240 }
}
/** at (x, y), kept inside the window, below the title bar */
function clampSpot(x: number, y: number): [number, number] {
  const { w, h } = boxSize()
  return [Math.max(8, Math.min(window.innerWidth - w - 8, x)), Math.max(barBottom() + 4, Math.min(window.innerHeight - h - 8, y))]
}
/** the author's spot, clamped to the window as it is now (it goes back there when there is room) */
function placeUser(at: [number, number]): void {
  const [x, y] = clampSpot(at[0], at[1])
  const w = Math.min(360, window.innerWidth - 12)
  pos.value = { top: `${y}px`, left: `${x}px`, width: `${w}px`, maxHeight: `${window.innerHeight - y - 8}px`, transformOrigin: 'center' }
}
/** the mark the composer stands beside (its badge's goTo), and whether its thing is gone */
const besideMark = computed(() => (agent.beside === null ? null : (marks.marks.find((m) => m.n === agent.beside) ?? null)))
const lostMark = computed(() => (besideMark.value && marks.lost === besideMark.value.n ? besideMark.value : null))
function badgeOf(n: number): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-badge="${n}"]`)
}
type Box = { x: number; y: number; width: number; height: number }
/** how much of a and b overlap (px²) */
const over = (a: Box, b: Box) =>
  Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))
const boxOfEl = (q: string): Box | null => {
  const r = document.querySelector(q)?.getBoundingClientRect()
  return r && r.width > 0 && r.height > 0 ? { x: r.x, y: r.y, width: r.width, height: r.height } : null
}
/** Beside the mark (or its badge, when its thing is gone): of nine places around it (right, left and
 * below, each at its top, middle or bottom), the first that covers neither the mark nor other marks
 * and their badges; when every one covers something, the one covering least. */
function placeBeside(n: number): boolean {
  const m = marks.marks.find((x) => x.n === n)
  const r = (m && marks.lost !== n ? rectOf(m.target) : null) ?? badgeOf(n)?.getBoundingClientRect() ?? null
  if (!r) return false
  const vw = window.innerWidth
  const vh = window.innerHeight
  const w = Math.min(360, vw - 12)
  const h = Math.min(fullH() || 320, vh - 12)
  // clear of the mark's badge, which sits over its top left corner
  const gap = 16
  const cx = r.x + r.width / 2
  const cy = r.y + r.height / 2
  const spots: [number, number][] = []
  for (const y of [r.y, cy - h / 2, r.y + r.height - h]) spots.push([r.x + r.width + gap, y], [r.x - gap - w, y])
  for (const x of [r.x, cx - w / 2, r.x + r.width - w]) spots.push([x, r.y + r.height + gap + BADGE_ROW])
  const own: Box = { x: r.x - 12, y: r.y - 12, width: r.width + 12, height: r.height + 12 }
  const others = obstacles(n)
  let best: [number, number] = [r.x + r.width + gap, r.y]
  let score = Infinity
  spots.forEach(([x0, y0], k) => {
    const x = Math.max(6, Math.min(vw - w - 6, x0))
    const y = Math.max(6, Math.min(vh - h - 6, y0))
    const b = { x, y, width: w, height: h }
    // its right first, then its left, then below: the first free one, else the one covering least
    const sc = over(b, own) * 1e4 + others.reduce((a, o) => a + over(b, o), 0) * 20 + k
    if (sc < score) {
      score = sc
      best = [x, y]
    }
  })
  const [left, top] = best
  const next = { top: `${top}px`, left: `${left}px`, width: `${w}px`, maxHeight: `${vh - top - 6}px`, transformOrigin: 'center' }
  if (JSON.stringify(next) !== JSON.stringify(pos.value)) pos.value = next
  return true
}
/** room under a mark for its stack of badges */
const BADGE_ROW = 12
/** what the box must not cover: every mark's thing on screen (but mark `but`), and every badge */
function obstacles(but: number | null = null): Box[] {
  const out: Box[] = marks.marks
    .filter((m) => m.n !== but)
    .map((m) => rectOf(m.target))
    .filter((r): r is NonNullable<typeof r> => !!r)
  for (const el of document.querySelectorAll<HTMLElement>('[data-badge]')) if (Number(el.dataset.badge) !== but) out.push(el.getBoundingClientRect())
  return out
}
/** Under the icon, unless that covers a mark: then the canvas' corner (clear of its breadcrumb row and
 * zoom controls) that covers no mark; when every place covers something, the one covering least. */
/** Placed again (opened, the window resized, a mark made): never while the preview unfolds, and with
 * the preview open the whole box stays inside the window. */
function place(): void {
  pvFit()
  if (unfolding) return
  placeNow()
  if (!pv.value || !unfolded.value) return
  const h = fullH()
  if (!h) return
  const y = parseFloat(pos.value.top ?? '')
  const up = Math.max(barBottom() + 4, window.innerHeight - 8 - h)
  if (Number.isFinite(y) && y > up) pos.value = { ...pos.value, top: `${up}px`, maxHeight: `${window.innerHeight - up - 8}px` }
}
/** the box's whole height, its preview fitted: what it needs, though a max-height squeezes it now */
function fullH(): number {
  const b = box.value
  return b ? Math.max(b.offsetHeight, b.scrollHeight ? b.scrollHeight + 2 : 0) : 0
}
/** Opened (or opened again) with 預覽 on: once the box is in the page, its preview is fitted and it is
 * placed whole, with no move to watch - all before it is painted, so it never shows off the window
 * first. */
async function placeWhole(): Promise<void> {
  await nextTick()
  const b = box.value
  if (!b || !pv.value) return
  b.style.transition = 'none'
  place()
  await nextTick()
  void b.offsetHeight
  b.style.transition = ''
}
function placeNow(): void {
  if (userAt.value) return placeUser(userAt.value)
  if (agent.beside !== null && placeBeside(agent.beside)) return
  const b = btn.value?.getBoundingClientRect()
  if (!b) return
  const vw = window.innerWidth
  const vh = window.innerHeight
  const w = Math.min(360, vw - 12)
  const h = fullH() || 240
  const left = Math.max(6, Math.min(vw - w - 6, b.right - w))
  const usual = {
    top: `${b.bottom + 4}px`,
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
  if (cost(left, b.bottom + 4) === 0) {
    pos.value = usual
    return
  }
  const cv = document.querySelector('[data-region="canvas"]')?.getBoundingClientRect()
  const spots: [number, number][] = cv
    ? [
        [cv.right - w - 8, cv.bottom - h - 8],
        [cv.left + 8, cv.bottom - h - 8],
        [cv.left + 8, cv.top + 48],
        [cv.right - w - 8, cv.top + 48],
      ]
    : []
  let best: [number, number] | null = null
  let least = cost(left, b.bottom + 4)
  for (const [x0, y0] of spots) {
    const x = Math.max(6, Math.min(vw - w - 6, x0))
    const y = Math.max(6, Math.min(vh - h - 6, y0))
    const c = cost(x, y)
    if (c < least) {
      least = c
      best = [x, y]
    }
  }
  pos.value = best
    ? { top: `${best[1]}px`, left: `${best[0]}px`, width: `${w}px`, maxHeight: `${vh - best[1] - 6}px`, transformOrigin: 'center' }
    : usual
}

// beside a mark, the box goes where the mark goes (the canvas pans, a pane resizes)
let followRaf = 0
function follow(): void {
  followRaf = 0
  if (!shown.value || agent.beside === null || userAt.value) return
  if (!unfolding) placeBeside(agent.beside)
  followRaf = requestAnimationFrame(follow)
}
watch(
  () => shown.value && agent.beside !== null && !userAt.value,
  (on) => {
    cancelAnimationFrame(followRaf)
    followRaf = on ? requestAnimationFrame(follow) : 0
  },
)

// the bar reflows while it is open (a control appears or goes): the box follows the icon
let ro: ResizeObserver | undefined
function watchBar(on: boolean): void {
  ro?.disconnect()
  ro = undefined
  const bar = btn.value?.parentElement
  if (!on || !bar || typeof ResizeObserver === 'undefined') return
  ro = new ResizeObserver(() => place())
  // a control that comes or goes resizes its neighbours (the bar's gap): any of them moves the icon
  for (const el of [bar, ...bar.children]) ro.observe(el)
}

// ---- the title bar is its handle: dragged, it stays where it is put; a double-click gives it back --
const moving = ref(false)
function headDown(e: PointerEvent): void {
  if (e.button !== 0 || (e.target as Element | null)?.closest?.('button')) return
  const r = box.value?.getBoundingClientRect()
  if (!r) return
  const x0 = e.clientX
  const y0 = e.clientY
  let at: [number, number] | null = null
  const move = (ev: PointerEvent): void => {
    const dx = ev.clientX - x0
    const dy = ev.clientY - y0
    if (!moving.value) {
      if (Math.hypot(dx, dy) < 3) return
      moving.value = true
      chipOut()
      agent.beside = null
    }
    at = clampSpot(r.left + dx, r.top + dy)
    pos.value = { ...pos.value, left: `${at[0]}px`, top: `${at[1]}px`, maxHeight: `${window.innerHeight - at[1] - 8}px` }
  }
  const up = (): void => {
    window.removeEventListener('pointermove', move, true)
    window.removeEventListener('pointerup', up, true)
    window.removeEventListener('pointercancel', up, true)
    if (!moving.value) return
    moving.value = false
    if (at) {
      userAt.value = at
      saveSession('composerAt', at)
    }
  }
  window.addEventListener('pointermove', move, true)
  window.addEventListener('pointerup', up, true)
  window.addEventListener('pointercancel', up, true)
}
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
  const onCanvas = tg.kind === 'node' || tg.kind === 'area'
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
    if (!on) marks.stop()
  },
)

/** 標記: marking on or off (the composer stays where it is) */
function toggleMarking(): void {
  if (marks.picking) marks.stop()
  else marks.start()
}

// ---- the words: the stores hold them (one model, one history); the field shows them -------------
let composing = false
/** the textarea's own edit, made whole for tokens by the store; the field shows the result */
function onInput(e: Event): void {
  const el = ta.value
  if (!el || composing || (e as InputEvent).isComposing) return
  show(marks.edit(el.value, el.selectionEnd ?? el.value.length))
}
function onCompositionEnd(): void {
  composing = false
  const el = ta.value
  if (el) show(marks.edit(el.value, el.selectionEnd ?? el.value.length))
}
function show(r: { text: string; caret: number }): void {
  const el = ta.value
  if (!el) return
  if (el.value !== r.text) el.value = r.text
  el.setSelectionRange(r.caret, r.caret)
}
async function caretAtPos(c: number): Promise<void> {
  await nextTick()
  const el = ta.value
  if (!el) return
  el.value = agent.text
  el.focus({ preventScroll: true })
  el.setSelectionRange(c, c)
}
/** the caret is never left inside a token: an arrow takes it across, a click to the nearer edge */
let arrow: -1 | 0 | 1 = 0
function onSelection(): void {
  const el = ta.value
  if (!el || document.activeElement !== el || el.selectionStart !== el.selectionEnd) return
  const p = el.selectionStart ?? 0
  const q = snapCaret(el.value, p, arrow)
  if (q !== p) el.setSelectionRange(q, q)
}

// ---- chips: each token drawn as one block over the field, at the field's own wrapping -----------
const segs = computed(() => {
  const text = agent.text
  const out: { text: string; n: number | null }[] = []
  let at = 0
  for (const sp of tokenSpans(text)) {
    if (sp.start > at) out.push({ text: text.slice(at, sp.start), n: null })
    out.push({ text: text.slice(sp.start, sp.end), n: sp.n })
    at = sp.end
  }
  if (at < text.length) out.push({ text: text.slice(at), n: null })
  return out
})
const mirrorStyle = ref<Record<string, string>>({})
/** what decides where each character of the field falls: the overlay takes the field's own */
const METRICS = [
  'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'fontStretch', 'fontVariant', 'fontKerning', 'fontFeatureSettings',
  'lineHeight', 'letterSpacing', 'wordSpacing', 'tabSize', 'textIndent', 'textTransform', 'textRendering',
  'whiteSpace', 'overflowWrap', 'wordBreak', 'direction', 'paddingTop', 'paddingRight', 'paddingLeft',
] as const
/** The overlay lies on the field's padding box less its scrollbar (so it wraps at the same width),
 * with the field's metrics, and can scroll as far as the field does: room below its text for a
 * whole field's height. It scrolls with the field. */
function fitMirror(): void {
  const el = ta.value
  if (!el) return
  const cs = getComputedStyle(el)
  const st: Record<string, string> = {}
  for (const k of METRICS) {
    const v = cs[k as keyof CSSStyleDeclaration]
    if (typeof v === 'string' && v) st[k] = v
  }
  const pb = parseFloat(cs.paddingBottom) || 0
  Object.assign(st, {
    boxSizing: 'border-box',
    left: `${el.offsetLeft + el.clientLeft}px`,
    top: `${el.offsetTop + el.clientTop}px`,
    width: `${el.clientWidth}px`,
    height: `${el.clientHeight}px`,
    paddingBottom: `${pb + el.clientHeight}px`,
  })
  mirrorStyle.value = st
  syncScroll()
  // once the style is applied the overlay can reach the field's scroll
  void nextTick(() => {
    syncScroll()
    findSplit()
  })
}
/** the chips whose token the field wraps over two lines: they show their own text, not the label */
const split = shallowRef(new Set<number>())
function findSplit(): void {
  const next = new Set<number>()
  for (const c of mirror.value?.querySelectorAll<HTMLElement>('.ag-chip') ?? []) if (c.getClientRects().length > 1) next.add(Number(c.dataset.n))
  if ([...next].join() !== [...split.value].join()) split.value = next
}
function syncScroll(): void {
  const el = ta.value
  const m = mirror.value
  if (!el || !m) return
  m.scrollTop = el.scrollTop
  m.scrollLeft = el.scrollLeft
}
let taRo: ResizeObserver | undefined
watch(ta, (el) => {
  taRo?.disconnect()
  if (!el) return
  fitMirror()
  if (typeof ResizeObserver !== 'undefined') {
    taRo = new ResizeObserver(fitMirror)
    taRo.observe(el)
  }
})
watch(() => agent.text, () => nextTick(fitMirror))

/** the mark the pointer is on in the field: its thing lights on the page, its card shows */
const card = ref<{ n: number; style: Record<string, string> } | null>(null)
const cardMark = computed(() => (card.value ? (marks.marks.find((m) => m.n === card.value!.n) ?? null) : null))
const tokOf = (n: number) => `@${t('mk.word')}${n}`
function chipIn(e: PointerEvent, n: number): void {
  marks.hovered = n
  const c = (e.currentTarget as HTMLElement).getBoundingClientRect()
  const b = box.value?.getBoundingClientRect()
  const W = 180
  const left = b && b.left - W - 8 >= 6 ? b.left - W - 8 : (b?.right ?? c.right) + 8
  card.value = { n, style: { left: `${Math.min(window.innerWidth - W - 6, left)}px`, top: `${Math.max(6, c.top - 8)}px`, width: `${W}px` } }
}
function chipOut(): void {
  marks.hovered = null
  card.value = null
}
/** the text position under client (x, y), by the field's own layout (the chips' mirror) */
function offsetAt(x: number, y: number): number | null {
  const m = mirror.value
  if (!m) return null
  const was = m.style.pointerEvents
  m.style.pointerEvents = 'auto'
  m.style.zIndex = '5'
  const d = document as Document & { caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null }
  let node: Node | null = null
  let off = 0
  if (d.caretPositionFromPoint) {
    const cp = d.caretPositionFromPoint(x, y)
    if (cp) ({ offsetNode: node, offset: off } = cp)
  } else if (document.caretRangeFromPoint) {
    const r = document.caretRangeFromPoint(x, y)
    if (r) ({ startContainer: node, startOffset: off } = r)
  }
  m.style.pointerEvents = was
  m.style.zIndex = ''
  if (!node || !m.contains(node)) return null
  // the chars before that point in the mirror, a chip counting whole (its near half before it)
  let at = 0
  for (const child of m.childNodes) {
    if (child === node || child.contains(node)) {
      const chip = child instanceof HTMLElement ? child : null
      if (!chip) return at + off
      const r = chip.getBoundingClientRect()
      return at + (x < r.left + r.width / 2 ? 0 : chip.textContent!.length)
    }
    at += child.textContent?.length ?? 0
  }
  return at
}
/** a chip pressed: a click puts the caret before it (its left half) or after it; a drag moves it */
let chipPress: { n: number; x: number; y: number; moved: boolean; el: HTMLElement } | null = null
const dragging = ref<number | null>(null)
function chipDown(e: PointerEvent, n: number): void {
  if (e.button !== 0) return
  e.preventDefault()
  const el = e.currentTarget as HTMLElement
  chipPress = { n, x: e.clientX, y: e.clientY, moved: false, el }
  try {
    el.setPointerCapture?.(e.pointerId)
  } catch {
    /* no such pointer (a synthetic press): the drag still works while over the chip */
  }
}
function chipMove(e: PointerEvent): void {
  const p = chipPress
  if (!p) return
  if (!p.moved && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 4) {
    p.moved = true
    dragging.value = p.n
  }
  if (p.moved) {
    const at = offsetAt(e.clientX, e.clientY)
    const el = ta.value
    if (el && at !== null) {
      el.focus({ preventScroll: true })
      el.setSelectionRange(at, at)
    }
  }
}
function chipUp(e: PointerEvent): void {
  const p = chipPress
  chipPress = null
  dragging.value = null
  if (!p) return
  const el = ta.value
  if (!el) return
  if (p.moved) {
    const at = offsetAt(e.clientX, e.clientY)
    if (at !== null) void caretAtPos(marks.moveTo(p.n, at))
    return
  }
  // a click goes to the marked thing (the caret after its line); arrow keys pass a chip by
  const sp = tokenSpans(agent.text).find((x) => x.n === p.n)
  if (!sp) return
  el.focus({ preventScroll: true })
  el.setSelectionRange(sp.end, sp.end)
  chipOut()
  void marks.goTo(p.n, undefined, true)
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
  const el = ta.value
  if (!el) return
  const at = n === null ? el.value.length : lineEnd(el.value, n)
  el.focus({ preventScroll: true })
  el.setSelectionRange(at, at)
}

watch(
  () => agent.open,
  async (on) => {
    watchBar(on)
    if (!on) return
    // one floating box at a time: the run start box folds away (the versions list watches this too)
    if (rs.isOpen) rs.close()
    place()
    // 預覽 kept on from before: fitted and placed whole as it appears
    if (pv.value) await placeWhole()
    await nextTick()
    ta.value?.focus({ preventScroll: true })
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

const focusables = () =>
  [...(box.value?.querySelectorAll<HTMLElement>('button:not(:disabled), textarea') ?? [])].filter((x) => x.tabIndex >= 0)

function onKey(e: KeyboardEvent): void {
  const mod = e.ctrlKey || e.metaKey
  if (mod && !e.altKey && (e.key === 'z' || e.key === 'Z' || e.key === 'y' || e.key === 'Y') && e.target === ta.value) {
    // the composer's own history (words and marks together); the field's native undo never runs
    e.preventDefault()
    e.stopPropagation()
    const redo = e.key === 'y' || e.key === 'Y' || e.shiftKey
    const c = redo ? marks.redo() : marks.undo()
    if (c !== null) void caretAtPos(c)
    return
  }
  if (e.key === 'ArrowLeft') arrow = -1
  else if (e.key === 'ArrowRight') arrow = 1
  else arrow = 0
  if (e.key === 'Escape') {
    // marking ends first, and the composer stays
    e.preventDefault()
    e.stopPropagation()
    if (marks.picking) marks.stop()
    else close(true)
  } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault()
    e.stopPropagation()
    void agent.send()
  } else if (e.key === 'Tab') {
    const f = focusables()
    if (!f.length) return
    const i = f.indexOf(document.activeElement as HTMLElement)
    e.preventDefault()
    const next = e.shiftKey ? (i <= 0 ? f.length - 1 : i - 1) : i < 0 || i === f.length - 1 ? 0 : i + 1
    f[next].focus({ preventScroll: true })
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
  if (!el || box.value?.contains(el) || btn.value?.contains(el) || el.closest?.('.toasts .toast, .pv-zoom')) return
  agent.open = false
}
// while marking, Esc is marking's (it ends, the composer stays)
const offEsc = register('popover', () => shown.value && !marks.picking, () => close(true))
onMounted(() => {
  marks.revealer = reveal
  window.addEventListener('keydown', zoomEsc, true)
  document.addEventListener('pointerdown', outside, true)
  document.addEventListener('selectionchange', onSelection)
  window.addEventListener('resize', place)
})
// the parts of the box are watched again when one comes or goes
watch(
  () => [box.value, ta.value, agent.judgements.length, !!lostMark.value] as const,
  () => void nextTick(watchParts),
)
onBeforeUnmount(() => {
  if (marks.revealer === reveal) marks.revealer = null
  window.removeEventListener('keydown', zoomEsc, true)
  clearTimeout(againTimer)
  clearTimeout(pvTimer)
  fitRo?.disconnect()
  // a drawing still waiting is dropped
  shotsFor++
  openGate()
  offEsc()
  cancelAnimationFrame(followRaf)
  ro?.disconnect()
  document.removeEventListener('pointerdown', outside, true)
  document.removeEventListener('selectionchange', onSelection)
  taRo?.disconnect()
  window.removeEventListener('resize', place)
})

function dropJudgement(seq: number): void {
  agent.drop(seq)
  ta.value?.focus({ preventScroll: true })
}
</script>

<template>
  <button
    ref="btn"
    v-tooltip.bottom="btnTip"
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
    <span v-if="n" class="ag-n">{{ n }}</span>
  </button>
  <Teleport to="body">
    <Transition name="ag">
      <div
        v-if="shown"
        ref="box"
        class="ag"
        :class="{ ghost: marks.drawing, moving, placed: !!userAt }"
        role="dialog"
        :aria-label="t('ag.aria')"
        :style="pos"
        @keydown="onKey"
      >
        <div class="ag-h" @pointerdown="headDown" @dblclick="headDouble">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
          <span v-tooltip.bottom="`${t('ag.whereTip')}\n${t('ag.dragTip')}`" class="ag-where">{{ agent.where }}</span>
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
        <div v-if="lostMark" class="ag-lost" data-lost role="status">
          <img v-if="lostMark.thumb" :src="lostMark.thumb" alt="" />
          <span>{{ t('mk.gone') }}</span>
        </div>
        <div class="ag-ed">
          <textarea
            ref="ta"
            :value="agent.text"
            :placeholder="t('ag.placeholder')"
            :aria-label="t('ag.textAria')"
            @input="onInput"
            @compositionstart="composing = true"
            @compositionend="onCompositionEnd"
            @scroll="fitMirror"
          />
          <div ref="mirror" class="ag-mirror" :style="mirrorStyle" aria-hidden="true"><template v-for="(sg, i) in segs" :key="i"><span
            v-if="sg.n !== null"
            class="ag-chip"
            :class="{ drag: dragging === sg.n, split: split.has(sg.n) }"
            :data-n="sg.n"
            :data-label="sg.text"
            @pointerenter="chipIn($event, sg.n)"
            @pointerleave="chipOut"
            @pointerdown="chipDown($event, sg.n)"
            @pointermove="chipMove"
            @pointerup="chipUp"
            @pointercancel="chipUp"
          >{{ sg.text }}</span><template v-else>{{ sg.text }}</template></template>&#8203;</div>
        </div>
        <div v-if="card && cardMark" class="ag-card" :style="card.style" role="tooltip">
          <img v-if="cardMark.thumb" :src="cardMark.thumb" alt="" />
          <span v-else class="ag-card-none">{{ t('mk.peekNone') }}</span>
          <b>{{ tokOf(cardMark.n) }} · {{ targetName(cardMark.target, t) }}</b>
          <span>{{ t('mk.chipKeys') }}</span>
        </div>
        <div v-if="agent.judgements.length" v-tooltip.bottom="{ value: t('ag.chipsTip'), showDelay: 400 }" class="ag-j" :aria-description="t('ag.chipsTip')">
          <div v-for="j in agent.judgements" :key="j.seq" class="ag-jr">
            <span>{{ t('judge.line', { n: j.seq, s: asName(j.as) }) }}</span>
            <Button
              v-tooltip.bottom="t('judge.remove')"
              class="ag-jx"
              variant="text"
              severity="secondary"
              size="small"
              :aria-label="t('judge.remove')"
              @click="dropJudgement(j.seq)"
            >
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
            </Button>
          </div>
        </div>
        <div ref="pvPart" class="ag-pv" :class="{ on: unfolded }">
          <div>
            <!-- one box scrolls: the pictures, the note and the text together -->
            <div v-show="pv" ref="pvScroll" class="pv-box">
            <template v-if="pv && pvShots.length">
              <div class="pv-imgs">
                <figure
                  v-for="s in pvShots"
                  :id="s.mark === null ? undefined : `pv-mark-${s.mark}`"
                  :key="s.key"
                  v-tooltip.bottom="shotTip(s)"
                  class="pv-th"
                  :role="s.src ? 'button' : undefined"
                  :tabindex="s.src ? 0 : undefined"
                  :aria-description="s.src ? shotTip(s) : undefined"
                  :aria-busy="s.src ? undefined : 'true'"
                  @click="openZoom(s, $event)"
                  @keydown="zoomKey(s, $event)"
                >
                  <img v-if="s.src" :src="s.src" :alt="s.label" />
                  <span v-else class="pv-wait"><i class="ag-spin" aria-hidden="true" /></span>
                  <figcaption>{{ s.label }}</figcaption>
                </figure>
              </div>
              <p class="pv-note">{{ t('mk.shotNote') }}</p>
            </template>
            <pre data-preview><template v-for="(r, i) in runs" :key="i"><a v-if="r.mark" class="pv-tok" :href="`#pv-mark-${r.mark}`" @click.prevent="toShot(r.mark)">{{ r.text }}</a><span v-else-if="r.num" class="nb">{{ r.text }}</span><template v-else>{{ r.text }}</template></template></pre>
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
            :class="{ on: marks.picking }"
            size="small"
            data-a="mark"
            :aria-pressed="marks.picking"
            :aria-description="markTip"
            @click="toggleMarking"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0z" /><circle cx="12" cy="10" r="3" /></svg>
            <span>{{ marks.picking ? t('mk.toggleOn') : t('mk.toggle') }}</span>
          </Button>
          <span class="ag-sp" />
          <span v-tooltip.bottom="agent.canSend ? undefined : sendTip" class="ag-w">
            <Button
              v-tooltip.bottom="agent.canSend ? sendTip : undefined"
              class="ag-accent"
              size="small"
              data-a="send"
              :disabled="!agent.canSend"
              :aria-busy="agent.sending || undefined"
              @click="agent.send()"
            >
              <i v-if="agent.sending" class="ag-spin" aria-hidden="true" />
              <svg v-else viewBox="0 0 24 24" aria-hidden="true"><path d="m22 2-7 20-4-9-9-4z" /><path d="M22 2 11 13" /></svg>
              <span>{{ agent.sending ? t('ag.sending') : t('ag.send') }}</span>
            </Button>
          </span>
        </div>
      </div>
    </Transition>
    <div
      v-if="zoom"
      ref="zoomEl"
      class="pv-zoom"
      data-mark-skip
      role="dialog"
      :aria-label="t('mk.zoomAria')"
      tabindex="-1"
      @click="closeZoom"
    >
      <div class="pv-zoom-in"><img :src="zoom.src" alt="" /></div>
    </div>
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
.ag-n {
  position: absolute;
  right: -1px;
  top: 0;
  min-width: 15px;
  height: 15px;
  box-sizing: border-box;
  padding: 0 3px;
  border-radius: 8px;
  background: var(--review);
  color: #fff;
  font-size: 10px;
  line-height: 15px;
  text-align: center;
  font-variant-numeric: tabular-nums;
}
:root.dark .ag-n {
  color: #10131a;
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
.ag .p-button.ag-x,
.ag .p-button.ag-jx {
  width: 28px;
  height: 28px;
  flex: none;
  padding: 0;
  color: var(--muted);
}
.ag .p-button.ag-x svg,
.ag .p-button.ag-jx svg {
  width: 16px;
  height: 16px;
  stroke-width: 1.5;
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
  max-width: 96px;
  max-height: 64px;
  border: 1px solid var(--border);
  border-radius: 4px;
}
/* the field and its chips: the mirror lies over the text area's content box with its own wrapping,
   transparent but for the tokens, each drawn as one block */
.ag-ed {
  position: relative;
}
.ag-mirror {
  position: absolute;
  overflow: hidden;
  white-space: pre-wrap;
  overflow-wrap: break-word;
  color: transparent;
  pointer-events: none;
}
/* The chip's box is exactly its token's in the field (nothing here may move a character: no padding,
   margin, border or font change). Its room inside comes from drawing the word smaller, from the
   label, in the middle of that box; its ring reaches 1 px out, less than the space beside it, so two
   chips on a line never touch. A token wrapped over two lines shows its own text instead. */
.ag-chip {
  position: relative;
  border-radius: 4px;
  background: color-mix(in srgb, var(--review) 16%, var(--bg));
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--review) 45%, transparent);
  color: transparent;
  cursor: grab;
  pointer-events: auto;
  animation: ag-pop var(--motion) var(--ease);
}
.ag-chip::after {
  content: attr(data-label);
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  font-size: 0.82em;
  font-weight: 600;
  white-space: nowrap;
  color: var(--review);
  pointer-events: none;
}
.ag-chip.split {
  color: var(--review);
}
.ag-chip.split::after {
  content: none;
}
.ag-chip.drag {
  cursor: grabbing;
  opacity: 0.6;
}
@keyframes ag-pop {
  from {
    transform: scale(0.85);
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
  max-width: 100%;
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
  max-height: 64px;
  max-width: 120px;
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
.ag-pv pre .pv-tok {
  color: var(--review);
  text-decoration: none;
}
.ag textarea {
  width: 100%;
  min-height: 80px;
  box-sizing: border-box;
  resize: vertical;
  padding: 6px;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  background: var(--bg);
  color: var(--fg);
  font: inherit;
  font-size: 12.5px;
  outline: none;
}
.ag textarea:focus {
  border-color: var(--accent);
}
.ag-j {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.ag-jr {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--accent);
}
.ag-jr span {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ag .p-button.ag-jx {
  width: 22px;
  height: 22px;
}
.ag .p-button.ag-jx svg {
  width: 13px;
  height: 13px;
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
/* a picture not drawn yet: as tall as a picture can be, so the box does not grow when one arrives */
.pv-wait {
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
/* a drawn picture opens at its own size */
.pv-th[role='button'] {
  cursor: zoom-in;
  border-radius: 4px;
}
.pv-th[role='button']:hover img {
  border-color: var(--accent);
}
.pv-th[role='button']:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.pv-zoom {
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
  transform-origin: center;
}
</style>
