<script lang="ts">
/** The picture of the viewer that has just gone, as it was drawn: the next view's viewer lays it over
 * its own and fades it out once its own is there. */
let gone: { stage: HTMLElement; faint: boolean; at: number } | null = null
</script>

<script setup lang="ts">
// The frame in the inspector: the wheel zooms at the pointer, a drag pans, a double-click (or the
// percentage, or 0) fits; + and - zoom while it has focus; two fingers on a touchscreen pinch about
// their midpoint. The pan and the zoom are @panzoom/panzoom's (fed the pointer, the wheel and the
// pinch; each gesture starts from the view drawn); the view it answers is clamped and kept here,
// and drawn by this component. The image and its boxes
// sit in one transformed stage, so the boxes never leave their pixels. The zoom is kept across steps (in the
// inspector store); a fitted view fits again when the frame or the viewer's size changes. A
// cleared step shows its state's recorded frame faint and a step that never had a frame shows a
// placeholder: neither zooms, draws boxes or shows a percentage, and a missing frame is never
// asked for. The lower edge is a sash for the viewer's height.
// The frame is asked at the viewer's own size (its px x dpr) while it fits or the step moves; the
// full frame only once a zoom past fit has settled. A frame that fails to load says so and is
// asked again on the next snapshot (a reconnect).
import Panzoom, { type CurrentValues, type PanzoomObject } from '@panzoom/panzoom'
import { useResizeObserver } from '@vueuse/core'
import { vTooltip } from '../directives/tooltip'
import { computed, inject, onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { frameUrl } from '../api/client'
import { useLiveFrame } from '../composables/useLiveFrame'
import type { FrameState } from '../domain/frameRanges'
import { addSurface, mostlyOn, type MarkTarget, type Rect as ClientRect } from '../domain/markTarget'
import { clampPan, fit, focusFit, LABEL_H, placeLabels, toScreen, zoomAt, ZOOM_MAX, type FView, type Rect } from '../domain/frameView'
import type { BoxTone } from '../domain/inspect'
import { opRects, type Op } from '../domain/ops'
import { motionMs } from '../canvas/motion'
import { useOpPlay } from '../composables/useOpPlay'
import { useConnection } from '../stores/connection'
import { useInspector } from '../stores/inspector'
import { FRAME_AUTO, useLayout } from '../stores/layout'
import { useRun } from '../stores/run'
import { useSelection } from '../stores/selection'
import OpMarks from './OpMarks.vue'
import OpOverlay from './OpOverlay.vue'
import Sash from './Sash.vue'

export interface ViewerBox {
  rect: readonly [number, number, number, number]
  label: string
  tone: BoxTone
}

const props = withDefaults(
  defineProps<{
    frameRef: string | null
    frameState: FrameState
    boxes?: ViewerBox[]
    /** what the step did, drawn on its frame */
    ops?: readonly Op[]
    /** the step is known to have done nothing */
    idle?: boolean
    /** it acted, and where is not known */
    lost?: boolean
    /** the step `ops` are of, when not the current one */
    step?: number | null
    /** the stand-in frame is of the step `ops` are of: they are drawn on it */
    pictured?: boolean
    /** the image's pixel size (the scenario's viewport); the natural size when not given */
    viewport?: [number, number] | null
    /** the run whose picture as it goes on is shown in place of the frame, once there is one */
    live?: string | null
    /** with no `live` any more, its last picture stays (the frame kept in its place is still to come) */
    liveStay?: boolean
    /** a note at the lower left (where the frame is from) and its reason */
    note?: string | null
    noteTip?: string | null
    /** the step of this run the note names: pressing it goes there */
    noteSeq?: number | null
    /** a stand-in frame (an earlier step's, a recorded run's): faint, no boxes, and no ops unless `pictured` */
    faint?: boolean
    /** fit around this region instead of the whole frame */
    focus?: Rect | null
    /** the placeholder's tooltip when there is no frame for another reason than `none` */
    emptyTip?: string | null
  }>(),
  { boxes: () => [], ops: () => [], idle: false, lost: false, step: null, pictured: false, viewport: null, live: null, liveStay: false, note: null, noteTip: null, noteSeq: null, faint: false, focus: null, emptyTip: null },
)

const { t } = useI18n()
const run = useRun()
const sel = useSelection()
const conn = useConnection()
const ins = useInspector()
const layout = useLayout()

const el = ref<HTMLDivElement | null>(null)
const stageEl = ref<HTMLDivElement | null>(null)
const box = ref({ w: 0, h: 0 })
const natural = ref<[number, number] | null>(null)
const anim = ref(false)
const grabbing = ref(false)
const sizing = ref(false)

/** the frame shown: never a step that had no frame */
const url = computed(() => (props.frameRef && props.frameState !== 'none' ? props.frameRef : null))
/** what the run sees now: nothing is saved of it, so nothing is marked on it (a pause keeps it) */
const now = ref<string | null>(null)
/** something to look at: what the run sees now, else the frame */
const pictured = computed(() => now.value ?? url.value)
const failed = ref<string | null>(null)
/** the frame did not load (the daemon went away mid-scrub, or the frame was purged) */
const broken = computed(() => !now.value && !!url.value && failed.value === url.value)
const zoomable = computed(() => !!now.value || (!!url.value && !broken.value && props.frameState === 'kept'))
/** what the run sees now does not come: the last of it stays, faint, and says so */
const cut = computed(() => !!now.value && conn.offline)
const dim = computed(() => (now.value ? cut.value : props.faint || props.frameState === 'cleared'))
const shownBoxes = computed(() => (zoomable.value && !dim.value && !now.value ? props.boxes : []))
const told = computed(() => !!now.value || !dim.value || props.pictured)   // the ops are this picture's (`faint` is about the frame kept, not about what is seen now)
const shownOps = computed(() => (zoomable.value && told.value ? props.ops : []))
const opPlay = useOpPlay(() => shownOps.value, () => url.value, () => props.step)
const img = computed(() => {
  const v = props.viewport ?? natural.value ?? [640, 360]
  return { w: v[0], h: v[1] }
})

const fitted = computed<FView>(() => (props.focus && zoomable.value ? focusFit(img.value, props.focus, box.value) : fit(img.value, box.value)))
/** the view drawn: the author's zoom, else the fit; a frame that cannot zoom always fits */
const view = computed<FView>(() => (zoomable.value && ins.view ? ins.view : fitted.value))
/** the view drawn is larger than the whole frame fitted (the author's zoom, or an evidence focus):
 * only then is the full frame worth its bytes */
const zoomedIn = computed(() => zoomable.value && view.value.scale > fit(img.value, box.value).scale * 1.01)

// ---- what is asked: the viewer's size, the full frame once a zoom has settled
const SETTLE_MS = 300
/** the long side asked at fit, in device px, in steps so a resize does not ask again each px */
const fitMax = computed(() => {
  const px = Math.max(box.value.w, box.value.h) * (globalThis.devicePixelRatio || 1)
  return px > 0 ? Math.ceil(px / 128) * 128 : 0
})
const full = ref<string | null>(null)
let settleTimer: ReturnType<typeof setTimeout> | undefined
// any change of the view (each wheel step, a pan) starts the settle again
watch(
  [url, zoomedIn, () => view.value.scale, () => view.value.x, () => view.value.y],
  ([u, z]) => {
    clearTimeout(settleTimer)
    if (full.value !== u) full.value = null
    if (u && z && full.value !== u) settleTimer = setTimeout(() => (full.value = u), SETTLE_MS)
  },
  { immediate: true },
)
/** the image's address: none until the viewer has a size, or after it failed to load */
const src = computed(() => {
  const u = url.value
  if (!u || failed.value === u) return null
  if (full.value === u) return frameUrl(u)
  return fitMax.value ? frameUrl(u, fitMax.value) : null
})
// nothing is asked before the viewer has a size
useLiveFrame(now, () => (fitMax.value ? props.live : null), () => props.liveStay, () => run.steps, () => (zoomedIn.value ? 0 : fitMax.value))
// ---- from one view to another (a node's, the run's): the pictures cross-fade
/** the picture of the view before, over this one until it has faded */
const was = ref<HTMLDivElement | null>(null)
const crossing = ref(false)
let fade: Animation | undefined
let wasTimer: ReturnType<typeof setTimeout> | undefined
function uncross(): void {
  clearTimeout(wasTimer)
  fade?.cancel()
  fade = undefined
  was.value?.replaceChildren()
  crossing.value = false
}
/** this view's picture is drawn (or takes too long): the one before fades out */
function crossOut(): void {
  if (!crossing.value || fade || !was.value) return
  clearTimeout(wasTimer)
  fade = was.value.animate([{ opacity: 1 }, { opacity: 0 }], { duration: motionMs(), easing: 'ease-out', fill: 'forwards' })
  fade.onfinish = uncross
}
onMounted(() => {
  const g = gone
  gone = null
  // only a view taking over there and then, with a picture of its own to come
  if (!g || performance.now() - g.at > 100 || !(pictured.value || props.live) || !was.value?.animate || motionMs() === 0) return
  was.value.classList.toggle('faint', g.faint)
  was.value.replaceChildren(g.stage)
  crossing.value = true
  wasTimer = setTimeout(crossOut, 600)
})
onBeforeUnmount(() => {
  uncross()
  const i = stageEl.value?.querySelector('img')
  gone = stageEl.value && i?.complete && i.naturalWidth ? { stage: stageEl.value, faint: dim.value, at: performance.now() } : null
  const mine = gone
  setTimeout(() => {
    if (gone === mine) gone = null // no view took over: nothing of it is held
  }, 100)
})
function onError(): void {
  if (now.value) return
  failed.value = url.value
  // the daemon may have removed it (live frames are thinned): the run's ranges are read again
  if (url.value) run.frameGone(url.value)
}
const offSnap = conn.on('snapshot', () => {
  failed.value = null
})

const minScale = () => fit(img.value, box.value).scale * 0.5
const pct = computed(() => Math.round(view.value.scale * 100))

const stage = computed(() => ({
  width: `${img.value.w}px`,
  height: `${img.value.h}px`,
  transform: `translate(${view.value.x}px, ${view.value.y}px) scale(${view.value.scale})`,
}))

/** the run's cleared frames went to the storage limit: the note says so, and where to change it */
const cutByLimit = computed(() => !!run.doc?.run?.limit_cut)
/** the reason in the lower left: the frame state's own, else the caller's */
const noteText = computed(() => {
  if (now.value) return cut.value ? t('fv.liveOff') : null
  if (broken.value) return t('fv.failed')
  return props.frameState === 'none' ? t('fv.noFrame') : props.frameState === 'cleared' ? t(cutByLimit.value ? 'fv.clearedLimit' : 'fv.cleared') : (props.note ?? (!url.value ? t('fv.noFrame') : null))
})
const noteTipText = computed(() => {
  if (now.value) return null
  if (broken.value) return t('fv.failedTip')
  return props.frameState === 'none' ? t('fv.noneTip') : props.frameState === 'cleared' ? t(cutByLimit.value ? 'fv.clearedLimitTip' : 'fv.clearedTip') : (props.noteTip ?? (!url.value ? props.emptyTip : null))
})

/** the note names a step of this run: pressing it goes there, and what is selected stays */
const goes = computed(() => !now.value && !broken.value && props.frameState === 'kept' && props.noteSeq !== null)
function toStep(): void {
  const i = run.steps.findIndex((s) => s.seq === props.noteSeq)
  if (i < 0 || i === run.index) return
  sel.stay = true
  run.select(i)
}

// ---- labels: in screen space by their box, so they stay readable at any zoom; each where it covers
// no other label and no other box, else a dot on the box's corner that says it on hover
const LH = LABEL_H
/** a label's width: its text (wide glyphs count wider) and its padding */
const labelW = (s: string) => Math.max(24, [...s].reduce((w, c) => w + (c.charCodeAt(0) > 0x2e7f ? 10.5 : 6.6), 8))
const labels = computed(() => {
  const v = view.value
  const rects = shownBoxes.value.map((b) => toScreen(v, b.rect))
  // inside the viewer and the image both
  const area = {
    left: Math.max(0, v.x),
    top: Math.max(0, v.y),
    right: Math.min(box.value.w, v.x + img.value.w * v.scale),
    bottom: Math.min(box.value.h, v.y + img.value.h * v.scale),
  }
  const at = placeLabels(rects, shownBoxes.value.map((b) => labelW(b.label)), area)
  return shownBoxes.value.map((b, i) => ({ text: b.label, tone: b.tone, dot: at[i].dot, style: { transform: `translate(${at[i].left}px, ${at[i].top}px)` } }))
})
/** the tools (the percentage, and what the step did) sit top right unless a box or a mark is there;
 * then bottom right */
const zoomLow = computed(() => {
  const z = { left: box.value.w - (shownOps.value.length ? 134 : 64), top: 0, right: box.value.w, bottom: 30 }
  const R = 14 // a mark's reach round its place
  const marked = opRects(shownOps.value).some((b) => {
    const r = toScreen(view.value, b)
    return r.left + r.width > z.left - R && r.top < z.bottom + R
  })
  return marked || shownBoxes.value.some((b) => {
    const r = toScreen(view.value, b.rect)
    return r.left < z.right && r.left + r.width > z.left && r.top < z.bottom && r.top + r.height + LH > z.top
  })
})

// ---- the author's zoom and pan
function setView(v: FView, animate = false): void {
  ins.view = clampPan(v, img.value, box.value)
  flash(animate)
}
let animTimer: ReturnType<typeof setTimeout> | undefined
function flash(on: boolean): void {
  clearTimeout(animTimer)
  const ms = motionMs()
  anim.value = on && ms > 0
  if (anim.value) animTimer = setTimeout(() => (anim.value = false), ms + 20)
}
// a marked box under the composer the author placed: the frame shifts it out (the composer stays)
watch(
  () => ins.shift,
  (d) => {
    if (d && zoomable.value) setView({ ...view.value, x: view.value.x + d.dx, y: view.value.y + d.dy }, true)
  },
)
// another piece of evidence to look at (a node, a condition): framed on it, though the author zoomed
watch(
  () => props.focus?.join(),
  (k) => {
    if (k) ins.view = null
  },
)
function fitNow(animate: boolean): void {
  ins.view = null
  flash(animate)
}
function zoomBy(f: number, px: number, py: number, animate = false): void {
  setView(zoomAt(view.value, f, px, py, { min: minScale(), max: ZOOM_MAX }), animate)
}

// ---- panzoom: the pan and the zoom at the pointer. It never draws (the stage's transform is this
// component's, origin top left); its numbers are its own (scale(s) translate(x, y) about the
// stage's centre), turned into and out of the view drawn.
let pz: PanzoomObject | null = null
const centre = () => ({ x: img.value.w / 2, y: img.value.h / 2 })
function fromPz(p: Pick<CurrentValues, 'x' | 'y' | 'scale'>): FView {
  const c = centre()
  return { scale: p.scale, x: c.x * (1 - p.scale) + p.scale * p.x, y: c.y * (1 - p.scale) + p.scale * p.y }
}
/** panzoom starts each gesture from the view drawn, within the zoom's limits */
function seed(): PanzoomObject | null {
  if (!pz) return null
  const v = view.value
  const c = centre()
  pz.setOptions({ minScale: minScale(), maxScale: ZOOM_MAX })
  pz.zoom(v.scale, { force: true, silent: true })
  pz.pan((v.x - c.x * (1 - v.scale)) / v.scale, (v.y - c.y * (1 - v.scale)) / v.scale, { force: true, silent: true })
  return pz
}
watch(
  stageEl,
  (s) => {
    pz?.destroy()
    pz = s
      ? Panzoom(s, {
          // the viewer feeds it its pointer and wheel (a click that moves under 3 px stays a click)
          noBind: true,
          handleStartEvent: () => {},
          origin: '0 0',
          cursor: '',
          animate: undefined,
          // it draws nothing; a transition it turned off is the viewer's own again
          setTransform: (e: HTMLElement | SVGElement) => e.style.setProperty('transition', ''),
        })
      : null
  },
  { flush: 'post' },
)

/** zoom to `to` about client point (x, y): what is under it stays under it */
function zoomAround(p: PanzoomObject, to: number, x: number, y: number): void {
  if (!el.value) return
  const r = el.value.getBoundingClientRect()
  // the point, from the stage's centre, where it lands at the new scale
  const c = centre()
  const z = p.zoom(to, { force: true, silent: true, focal: { x: (x - r.left - c.x) * to, y: (y - r.top - c.y) * to } })
  if (z) setView(fromPz(z))
}
function onWheel(e: WheelEvent): void {
  const p = zoomable.value && el.value ? seed() : null
  if (!p) return
  zoomAround(p, Math.min(ZOOM_MAX, Math.max(minScale(), view.value.scale * Math.exp(-e.deltaY * 0.0018))), e.clientX, e.clientY)
}
let press: { x: number; y: number; id: number; moved: boolean } | null = null
// ---- two fingers on a touchscreen pinch: the scale follows the fingers' spread, about their
// midpoint, so what is under the midpoint stays under it
const touches = new Map<number, { x: number; y: number }>()
let pinch: { d0: number; s0: number } | null = null
function spread(): { d: number; x: number; y: number } {
  const [a, b] = [...touches.values()]
  return { d: Math.hypot(b.x - a.x, b.y - a.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
}
/** keep the pointer's moves here (a pointer that has already gone cannot be held, and need not be) */
function capture(id: number): void {
  try {
    el.value?.setPointerCapture?.(id)
  } catch {
    // no such active pointer
  }
}
function onDown(e: PointerEvent): void {
  if (!zoomable.value || e.button !== 0 || (e.target as Element).closest('button')) return
  if (e.pointerType === 'touch') {
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (touches.size === 2 && press) {
      // the second finger: the pan the first one began gives way to the pinch
      pz?.handleUp({ pointerId: press.id } as PointerEvent)
      press = null
      grabbing.value = false
      const d = spread().d
      if (d > 0) pinch = { d0: d, s0: view.value.scale }
      capture(e.pointerId)
      return
    }
    if (touches.size > 2) return
  }
  const p = seed()
  if (!p) return
  press = { x: e.clientX, y: e.clientY, id: e.pointerId, moved: false }
  p.handleDown(e)
  capture(e.pointerId)
}
function onMove(e: PointerEvent): void {
  if (touches.has(e.pointerId)) touches.set(e.pointerId, { x: e.clientX, y: e.clientY })
  if (pinch) {
    const p = touches.size === 2 ? seed() : null
    if (!p) return
    const m = spread()
    zoomAround(p, Math.min(ZOOM_MAX, Math.max(minScale(), (pinch.s0 * m.d) / pinch.d0)), m.x, m.y)
    return
  }
  if (!press || !pz || e.pointerId !== press.id) return
  if (!press.moved && Math.hypot(e.clientX - press.x, e.clientY - press.y) < 3) return
  press.moved = true
  grabbing.value = true
  pz.handleMove(e)
  setView(fromPz({ ...pz.getPan(), scale: pz.getScale() }))
}
function onUp(e?: PointerEvent): void {
  if (e && touches.delete(e.pointerId) && pinch) {
    // a finger lifted ends the pinch; the other one does nothing until it is lifted too
    if (el.value?.hasPointerCapture?.(e.pointerId)) el.value.releasePointerCapture(e.pointerId)
    if (touches.size < 2) pinch = null
    return
  }
  if (press && e) pz?.handleUp(e)
  if (press && el.value?.hasPointerCapture?.(press.id)) el.value.releasePointerCapture(press.id)
  press = null
  grabbing.value = false
}
function onDbl(e: MouseEvent): void {
  if (zoomable.value && !(e.target as Element).closest('button')) fitNow(true)
}
function onKey(e: KeyboardEvent): void {
  if (!zoomable.value || e.target !== el.value || e.ctrlKey || e.metaKey || e.altKey) return
  const cx = box.value.w / 2
  const cy = box.value.h / 2
  if (e.key === '+' || e.key === '=') zoomBy(1.25, cx, cy, true)
  else if (e.key === '-') zoomBy(0.8, cx, cy, true)
  else if (e.key === '0') fitNow(true)
  else return
  e.preventDefault()
  e.stopPropagation()
}
function onLoad(e: Event): void {
  crossOut()
  const i = e.target as HTMLImageElement
  // a scaled frame's pixels are not the frame's: only a full one tells its size
  if (i.naturalWidth && !now.value && full.value === url.value) natural.value = [i.naturalWidth, i.naturalHeight]
}

// ---- height: the remembered one, shown clamped so the header, a rule row and its first line stay
const PV_MIN = 70
const bodyH = inject<Ref<number>>('inspectorBodyHeight', ref(Infinity))
const maxH = computed(() => Math.max(PV_MIN, bodyH.value - 133))
/** until the author sets one: half the body, at most FRAME_AUTO.max */
const autoH = computed(() => Math.min(FRAME_AUTO.max, Math.round(bodyH.value * FRAME_AUTO.share)))
const height = computed({
  get: () => Math.max(PV_MIN, Math.min(layout.frameSet ? layout.sizes.frame : autoH.value, maxH.value)),
  set: (v: number) => layout.frameHeight(v === autoH.value ? null : v),
})

// ---- feedback marks: this viewer answers for its frame's pixels (a click marks a point on the
// frame, a drag a box on it, both in frame pixels; a click on the viewer off the pixels - its border,
// the letterbox, the note - the whole frame), and says where such a mark is on screen. Each says the
// step its frame is of, and the part of the frame shown when zoomed in.
/** client px to frame px, through the view drawn */
function toFrame(x: number, y: number): [number, number] | null {
  const e = el.value
  if (!e) return null
  const r = e.getBoundingClientRect()
  const v = view.value
  return [(x - r.left - v.x) / v.scale, (y - r.top - v.y) / v.scale]
}
/** where (x, y) is on this viewer: on its frame's pixels, on the viewer off them (its border, the
 * letterbox, the note: the whole frame), or not on it (elsewhere, or on the zoom tools) */
function spotOf(x: number, y: number): 'pixel' | 'whole' | null {
  const e = el.value
  if (!e || !zoomable.value || !url.value || now.value) return null
  const top = document.elementFromPoint?.(x, y)
  if (!top || !e.contains(top)) return null
  if (top.closest('.fv-note')) return 'whole'
  if (top.closest('button')) return null
  const p = toFrame(x, y)
  return p && p[0] >= 0 && p[1] >= 0 && p[0] <= img.value.w && p[1] <= img.value.h ? 'pixel' : 'whole'
}
/** the point is on this viewer's frame (not on a control drawn over it) */
const onFrame = (x: number, y: number) => spotOf(x, y) === 'pixel'
/** the seq of the step the frame shown is of: frames are kept by content, so several steps may
 * share one - the step shown when it is its own, else the nearest earlier one that has it, else
 * any; null when no step of this run has it (another run's frame) */
function frameStep(): number | null {
  const st = run.steps
  const f = url.value
  for (let i = Math.min(run.index, st.length - 1); i >= 0; i--) if (st[i].frame === f || st[i].held === f) return st[i].seq
  return st.find((s) => s.frame === f || s.held === f)?.seq ?? null
}
/** what a frame mark says besides its pixels: the step its frame is of (null: none of this run's,
 * so another run's), and the part of the frame shown when zoomed in */
function says(): { step?: number | null; view?: [number, number, number, number] } {
  const out: { step?: number | null; view?: [number, number, number, number] } = {}
  if (run.doc?.run) out.step = frameStep()
  if (zoomedIn.value) {
    const v = view.value
    const x0 = Math.max(0, -v.x / v.scale)
    const y0 = Math.max(0, -v.y / v.scale)
    const x1 = Math.min(img.value.w, (box.value.w - v.x) / v.scale)
    const y1 = Math.min(img.value.h, (box.value.h - v.y) / v.scale)
    out.view = [x0, y0, x1 - x0, y1 - y0].map(Math.round) as [number, number, number, number]
  }
  return out
}
/** a point mark's square on screen, in css px */
const POINT_PX = 16
/** where frame-pixel mark `tg` is drawn, relative to the viewer: a point is a 16 px square on it */
function drawn(tg: Extract<MarkTarget, { kind: 'frame' }>): { left: number; top: number; width: number; height: number } {
  // the whole frame is the viewer
  if (tg.whole) return { left: 0, top: 0, width: box.value.w, height: box.value.h }
  if (!tg.at) return toScreen(view.value, tg.box)
  const c = toScreen(view.value, [tg.at[0], tg.at[1], 0, 0])
  return { left: c.left - POINT_PX / 2, top: c.top - POINT_PX / 2, width: POINT_PX, height: POINT_PX }
}
/** the mark a click at (x, y) makes: the labelled box under it, else a point in frame pixels; off
 * the frame's pixels, the whole frame */
function pointAt(x: number, y: number): MarkTarget | null {
  const spot = spotOf(x, y)
  if (spot === 'whole') return { kind: 'frame', frame: url.value!, box: [0, 0, img.value.w, img.value.h], whole: true, ...says() }
  const p = spot === 'pixel' ? toFrame(x, y) : null
  if (!p) return null
  const b = shownBoxes.value.find(({ rect: r }) => p[0] >= r[0] && p[0] <= r[0] + r[2] && p[1] >= r[1] && p[1] <= r[1] + r[3])
  if (b) return { kind: 'frame', frame: url.value!, box: b.rect.map(Math.round) as [number, number, number, number], ...(b.label ? { label: b.label } : {}), ...says() }
  const h = POINT_PX / 2 / view.value.scale
  const at: [number, number] = [Math.round(p[0]), Math.round(p[1])]
  return { kind: 'frame', frame: url.value!, box: [Math.round(p[0] - h), Math.round(p[1] - h), Math.round(2 * h), Math.round(2 * h)], at, ...says() }
}
const offMark = addSurface('frame', {
  hit: pointAt,
  rect: (tg: MarkTarget): ClientRect | null => {
    const e = el.value
    if (tg.kind !== 'frame' || !e || !zoomable.value || now.value || tg.frame !== url.value) return null
    const r = e.getBoundingClientRect()
    const s = drawn(tg)
    // only the part inside the viewer is on screen
    const x0 = Math.max(r.left, r.left + s.left)
    const y0 = Math.max(r.top, r.top + s.top)
    const x1 = Math.min(r.left + r.width, r.left + s.left + s.width)
    const y1 = Math.min(r.top + r.height, r.top + s.top + s.height)
    return x1 > x0 && y1 > y0 ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : null
  },
  // the box whole, though zoomed or panned off the viewer, and the viewer it is seen through
  full: (tg) => {
    const e = el.value
    if (tg.kind !== 'frame' || !e || !zoomable.value || now.value || tg.frame !== url.value) return null
    const r = e.getBoundingClientRect()
    const s = drawn(tg)
    return { r: { x: r.left + s.left, y: r.top + s.top, width: s.width, height: s.height }, clip: { x: r.left, y: r.top, width: r.width, height: r.height } }
  },
  boxed: (b) => {
    if (!onFrame(b.x + b.width / 2, b.y + b.height / 2) || !mostlyOn(b, el.value!.getBoundingClientRect())) return null
    const a = toFrame(b.x, b.y)!
    const z = toFrame(b.x + b.width, b.y + b.height)!
    const { w, h } = img.value
    const x0 = Math.max(0, Math.min(w - 1, Math.round(a[0])))
    const y0 = Math.max(0, Math.min(h - 1, Math.round(a[1])))
    const x1 = Math.max(x0 + 1, Math.min(w, Math.round(z[0])))
    const y1 = Math.max(y0 + 1, Math.min(h, Math.round(z[1])))
    return { kind: 'frame', frame: url.value!, box: [x0, y0, x1 - x0, y1 - y0], ...says() }
  },
  // the frame's own picture (a whole-frame mark's)
  image: (tg) => {
    const i = stageEl.value?.querySelector('img')
    return tg.kind === 'frame' && !now.value && tg.frame === url.value && i instanceof HTMLImageElement ? i : null
  },
})

function measure(): void {
  const e = el.value
  if (e) box.value = { w: e.clientWidth, h: e.clientHeight }
}
// measured once it is there, and again whenever its size changes
watch(el, measure, { flush: 'post' })
useResizeObserver(el, measure)
onBeforeUnmount(() => {
  offMark()
  pz?.destroy()
  pz = null
  clearTimeout(animTimer)
  clearTimeout(settleTimer)
  offSnap?.()
})
// another image size: a kept zoom no longer means the same pixels
watch(img, (a, b) => {
  if (a.w !== b.w || a.h !== b.h) ins.view = null
})

defineExpose({ view })
</script>

<template>
  <div class="fvw" :class="{ cross: crossing }">
    <div
      ref="el"
      v-tooltip.top="{ value: zoomable ? t('fv.tip') : !pictured ? t('fv.noZoom') : null, showDelay: 600 }"
      class="fv"
      :class="{ empty: !pictured, faint: dim, zoomed: zoomable && !!ins.view, anim, grab: grabbing, sizing, fixed: !zoomable }"
      :style="pictured ? { height: `${height}px` } : undefined"
      tabindex="0"
      :aria-label="t('fv.aria')"
      @wheel.prevent.stop="onWheel"
      @dragstart.prevent
      @pointerdown.stop="onDown"
      @pointermove="onMove"
      @pointerup="onUp"
      @pointercancel="onUp"
      @lostpointercapture="onUp"
      @dblclick.stop="onDbl"
      @keydown="onKey"
    >
      <div v-if="pictured && !broken" ref="stageEl" class="fv-stage" :style="stage">
        <img v-if="now ?? src" :src="(now ?? src)!" alt="" draggable="false" :width="img.w" :height="img.h" @load="onLoad" @error="onError" />
        <svg :viewBox="`0 0 ${img.w} ${img.h}`" :width="img.w" :height="img.h" aria-hidden="true">
          <rect
            v-for="(b, i) in shownBoxes"
            :key="i"
            class="bx"
            :class="b.tone"
            :x="b.rect[0]"
            :y="b.rect[1]"
            :width="b.rect[2]"
            :height="b.rect[3]"
            rx="2"
          />
          <OpMarks :ops="shownOps" :play="opPlay" :k="1 / view.scale" :width="img.w" />
        </svg>
      </div>
      <div v-show="crossing" ref="was" class="fv-was" aria-hidden="true" />
      <div v-if="!pictured || broken" class="fv-ph" aria-hidden="true">
        <svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="9" cy="10" r="1.6" /><path d="M21 16l-5-5-8 8" /></svg>
      </div>
      <div v-if="labels.length" class="fv-lbls" aria-hidden="true">
        <span
          v-for="(l, i) in labels"
          :key="i"
          v-tooltip.top="l.dot ? { value: l.text, showDelay: 150 } : null"
          class="fv-lbl"
          :class="[l.tone, { dot: l.dot }]"
          :style="l.style"
        >{{ l.dot ? '' : l.text }}</span>
      </div>
      <OpOverlay v-if="zoomable" :ops="shownOps" :play="opPlay" :idle="idle && told && !opPlay.live" :lost="lost && told" :low="zoomLow">
        <button v-tooltip.left="t('fv.zoomTip')" type="button" class="fv-zoom" :aria-label="t('fv.zoom', { p: pct })" @click.stop="fitNow(true)">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3" />
          </svg>
          <span>{{ pct }}%</span>
        </button>
      </OpOverlay>
      <component
        :is="goes ? 'button' : 'span'"
        v-if="noteText"
        :type="goes ? 'button' : undefined"
        v-tooltip.top="noteTipText ? { value: noteTipText, showDelay: 200 } : null"
        class="fv-note"
        :tabindex="noteTipText ? 0 : undefined"
        :aria-description="noteTipText ?? undefined"
        @click="goes && toStep()"
      >{{ noteText }}</component>
    </div>
    <Sash
      v-if="pictured"
      v-model="height"
      class="fv-sash"
      orientation="horizontal"
      :min="PV_MIN"
      :max="maxH"
      :default-value="autoH"
      :label="t('sash.frame')"
      @drag="sizing = $event"
    />
  </div>
</template>

<style scoped>
.fvw {
  flex: none;
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.fv {
  position: relative;
  width: 100%;
  border: 1px solid var(--border);
  border-radius: 6px;
  overflow: hidden;
  background: var(--track);
  cursor: grab;
  touch-action: none;
  outline: none;
  user-select: none;
  box-sizing: border-box;
  transition: height var(--motion) var(--ease);
}
.fv.sizing {
  transition: none;
}
.fv:focus-visible {
  border-color: var(--accent);
}
.fv.grab {
  cursor: grabbing;
}
.fv.fixed {
  cursor: default;
}
.fv.empty {
  height: 120px;
}
.fv-stage {
  position: absolute;
  left: 0;
  top: 0;
  transform-origin: 0 0;
}
.fv.anim .fv-stage,
.fv.anim .fv-lbl {
  transition: transform var(--motion) var(--ease);
}
.fv-stage img {
  display: block;
  width: 100%;
  height: 100%;
  -webkit-user-drag: none;
}
.fv.faint > .fv-stage img,
.fv-was.faint img {
  opacity: 0.5;
}
.fv-was {
  position: absolute;
  inset: 0;
  overflow: hidden;
  background: var(--track);
  pointer-events: none;
}
.fv-stage svg {
  position: absolute;
  left: 0;
  top: 0;
  overflow: visible;
  pointer-events: none;
}
.bx {
  fill: none;
  stroke-width: 2;
  vector-effect: non-scaling-stroke;
}
.bx.ok {
  stroke: var(--ok);
}
.bx.no {
  stroke: var(--muted);
}
.bx.bad {
  stroke: var(--danger);
}
.bx.unk {
  stroke: var(--warn);
}
/* where an action lands off the middle: a small dot, 8 px across whatever the zoom */
.fv-lbls {
  position: absolute;
  inset: 0;
  pointer-events: none;
  overflow: hidden;
}
.fv-lbl {
  position: absolute;
  left: 0;
  top: 0;
  font: 600 10.5px/15px ui-monospace, SFMono-Regular, Consolas, monospace;
  padding: 0 4px;
  border-radius: 3px;
  color: #fff;
  white-space: nowrap;
}
.fv-lbl.ok {
  background: var(--ok);
}
.fv-lbl.no {
  background: var(--muted);
}
.fv-lbl.bad {
  background: var(--danger);
}
.fv-lbl.unk {
  background: var(--warn);
}
/* no room for the words: a dot on the box's corner, its label on hover */
.fv-lbl.dot {
  width: 8px;
  height: 8px;
  padding: 0;
  border-radius: 50%;
  box-shadow: 0 0 0 1.5px #fff;
  pointer-events: auto;
  cursor: default;
}
.fv-ph {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--muted);
  opacity: 0.7;
}
.fv-ph svg {
  width: 36px;
  height: 36px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
  stroke-linecap: round;
  stroke-linejoin: round;
}
/* the demo's chip: the fit icon, then the percentage; muted on the side colour */
/* the tools come and go together (OpOverlay's too) */
.fv:hover,
.fv:focus-visible,
.fv:has(:focus-visible) {
  --tools: 1;
}
.fv-zoom {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 28px;
  padding: 0 6px;
  border: 0;
  border-radius: 6px;
  font: inherit;
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
  color: var(--muted);
  background: color-mix(in srgb, var(--side) 85%, transparent);
  cursor: pointer;
  opacity: var(--tools, 0);
  transition: opacity var(--motion) var(--ease);
}
.fv-zoom svg {
  width: 14px;
  height: 14px;
  flex: none;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.fv-zoom:hover,
.fv-zoom:focus-visible {
  color: var(--fg);
  background: color-mix(in srgb, var(--fg) 8%, var(--side));
}
.fv-note {
  position: absolute;
  left: 6px;
  bottom: 4px;
  z-index: 2;
  max-width: calc(100% - 80px);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11px;
  line-height: 20px;
  color: var(--muted);
  background: color-mix(in srgb, var(--side) 88%, transparent);
  padding: 0 6px;
  border-radius: 4px;
  cursor: default;
}
/* it names a step: a press goes there */
button.fv-note {
  min-height: 24px;
  border: 0;
  font-family: inherit;
  cursor: pointer;
}
button.fv-note:hover,
button.fv-note:focus-visible {
  color: var(--fg);
  text-decoration: underline;
  text-underline-offset: 2px;
}
button.fv-note:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
.fv.empty .fv-note {
  max-width: calc(100% - 12px);
}
.fv-sash {
  margin: 0;
  height: 8px;
}
</style>
