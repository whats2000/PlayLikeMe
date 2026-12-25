import { defineStore } from 'pinia'
import { computed, reactive, ref, watch } from 'vue'
import { dockSide, isDock, type Dock } from '../domain/dock'
import * as prefs from '../domain/prefs'

export interface Sizes {
  /** inspector width when docked left or right */
  inspectorSide: number
  /** inspector height when docked at the bottom */
  inspectorBottom: number
  /** frame viewer height inside the inspector */
  frame: number
  /** event log height */
  log: number
  /** the incident report's width, pulled out beside a side-docked inspector */
  report: number
  /** the incident report's height, pulled out above a bottom-docked inspector */
  reportBottom: number
}

export const DEFAULT_SIZES: Readonly<Sizes> = { inspectorSide: 380, inspectorBottom: 290, frame: 240, log: 156, report: 280, reportBottom: 260 }
/** sizes a layout saved before them may lack: they take their default */
const LATER_SIZES: readonly (keyof Sizes)[] = ['report', 'reportBottom']

/** Until the author sets it, the frame viewer takes this share of the inspector body, at most
 * FRAME_AUTO.max px. */
export const FRAME_AUTO = { share: 0.5, max: 360 } as const

/** The canvas keeps this much beside (side dock) or above (bottom dock) the inspector. */
export const CANVAS_MIN = { side: 200, bottom: 110 } as const
/** The inspector keeps its header and some content. */
export const INSPECTOR_MIN = { side: 260, bottom: 240 } as const

interface Saved {
  inspectorOpen: boolean
  /** the author's choice; null until they make one */
  preferredDock: Dock | null
  sizes: Sizes
  /** the author set the frame viewer's height; until then it follows the inspector (FRAME_AUTO) */
  frameSet?: boolean
}

const KEY = 'layout'

const posNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && x > 0

function isSaved(x: unknown): x is Saved {
  if (typeof x !== 'object' || x === null) return false
  const o = x as Record<string, unknown>
  const s = o.sizes as Record<string, unknown> | null
  return (
    typeof o.inspectorOpen === 'boolean' &&
    (o.preferredDock === null || isDock(o.preferredDock)) &&
    (o.frameSet === undefined || typeof o.frameSet === 'boolean') &&
    typeof s === 'object' &&
    s !== null &&
    (Object.keys(DEFAULT_SIZES) as (keyof Sizes)[]).every((k) => posNum(s[k]) || (LATER_SIZES.includes(k) && s[k] === undefined))
  )
}

const defaults = (): Saved => ({ inspectorOpen: true, preferredDock: null, sizes: { ...DEFAULT_SIZES } })

export const useLayout = defineStore('layout', () => {
  const saved = prefs.load<Saved>(KEY, defaults(), isSaved)

  const inspectorOpen = ref(saved.inspectorOpen)
  const preferredDock = ref<Dock | null>(saved.preferredDock)
  const maximised = ref(false)
  const sizes = reactive<Sizes>({ ...DEFAULT_SIZES, ...saved.sizes })
  const frameSet = ref(saved.frameSet === true)
  /** window width the dock is decided from; App keeps it current */
  const width = ref(typeof window === 'undefined' ? 1200 : window.innerWidth)

  const dock = computed<Dock>(() => dockSide(width.value, preferredDock.value))

  function open() {
    inspectorOpen.value = true
  }
  /** how many times the inspector was asked to light up ("this is where you were taken") */
  const flashes = ref(0)
  function flash() {
    flashes.value++
  }
  function close() {
    maximised.value = false
    inspectorOpen.value = false
  }
  function toggle() {
    if (inspectorOpen.value) close()
    else open()
  }
  /** the frame viewer's height as the author sets it; null goes back to following the inspector */
  function frameHeight(v: number | null) {
    if (v === null) frameSet.value = false
    else {
      sizes.frame = v
      frameSet.value = true
    }
  }
  function setDock(side: Dock) {
    maximised.value = false
    preferredDock.value = side
  }

  // a move to another side, whatever caused it, ends maximise
  watch(dock, () => {
    maximised.value = false
  })

  watch(
    [inspectorOpen, preferredDock, sizes, frameSet],
    () =>
      prefs.save(KEY, { inspectorOpen: inspectorOpen.value, preferredDock: preferredDock.value, sizes: { ...sizes }, frameSet: frameSet.value }),
    { deep: true, flush: 'sync' },
  )

  return { inspectorOpen, preferredDock, maximised, sizes, frameSet, width, dock, flashes, open, flash, close, toggle, setDock, frameHeight }
})

/** The inspector's size range in an area of `w` x `h`: it keeps its own minimum
 * and leaves the canvas its minimum. */
export function inspectorBounds(dock: Dock, w: number, h: number): { min: number; max: number } {
  const side = dock !== 'bottom'
  const min = side ? INSPECTOR_MIN.side : INSPECTOR_MIN.bottom
  const room = side ? w - CANVAS_MIN.side : h - CANVAS_MIN.bottom
  return { min, max: Math.max(min, room) }
}

/** The incident report keeps this much width beside a side-docked inspector, height above a bottom one. */
export const REPORT_MIN = { side: 240, bottom: 200 } as const
/** The report pulls out next to the inspector only while the canvas keeps this much. */
export const REPORT_CANVAS_MIN = 120

/** which of the report's two sizes counts: its width at a side, its height at the bottom */
export const reportKey = (dock: Dock) => (dock === 'bottom' ? 'reportBottom' : 'report')

/** The report's size range next to an inspector `basis` in size, in an area of `w` x `h`: its own
 * minimum, and the canvas keeps its side minimum as the inspector's sash leaves it (at the bottom,
 * what keeps the report out: its sash never makes it cover the inspector). */
export function reportBounds(dock: Dock, w: number, h: number, basis: number): { min: number; max: number } {
  const bottom = dock === 'bottom'
  const min = bottom ? REPORT_MIN.bottom : REPORT_MIN.side
  const room = bottom ? h - basis - REPORT_CANVAS_MIN : w - basis - CANVAS_MIN.side
  return { min, max: Math.max(min, room) }
}

/** Where the incident report goes: next to the inspector, over the canvas (beside it, or above one
 * docked at the bottom), while the canvas keeps REPORT_CANVAS_MIN past a report `size` px wide (or
 * high); else over the inspector. */
export function reportFit(dock: Dock, w: number, h: number, basis: number, size: number): 'beside' | 'cover' {
  const bottom = dock === 'bottom'
  const own = Math.max(bottom ? REPORT_MIN.bottom : REPORT_MIN.side, size)
  return (bottom ? h : w) - basis - own >= REPORT_CANVAS_MIN ? 'beside' : 'cover'
}

export const clampTo = (b: { min: number; max: number }, v: number) => Math.max(b.min, Math.min(b.max, v))

/** The bottom inspector while the event log takes `logH` of the room it shares with the canvas:
 * it keeps its share, so the log takes from both alike. `room` is what is left with the log open. */
export const withLog = (saved: number, room: number, logH: number): number =>
  logH > 0 && room > 0 ? Math.round((saved * room) / (room + logH)) : saved

/** A size set with the log open, as the size kept for when it closes. */
export const withoutLog = (size: number, room: number, logH: number): number =>
  logH > 0 && room > 0 ? Math.round((size * (room + logH)) / room) : size
