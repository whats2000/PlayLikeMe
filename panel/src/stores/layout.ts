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
}

export const DEFAULT_SIZES: Readonly<Sizes> = { inspectorSide: 380, inspectorBottom: 290, frame: 240, log: 156, report: 280 }
/** sizes a layout saved before them may lack: they take their default */
const LATER_SIZES: readonly (keyof Sizes)[] = ['report']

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

/** The incident report keeps this much width beside the inspector. */
export const REPORT_MIN = 240
/** The report pulls out beside the inspector only while the canvas keeps this much next to it. */
export const REPORT_CANVAS_MIN = 120

/** The report's width range beside an inspector `basis` wide in an area `w` wide: its own minimum,
 * and the canvas keeps its side minimum, as the inspector's sash leaves it. */
export function reportBounds(w: number, basis: number): { min: number; max: number } {
  return { min: REPORT_MIN, max: Math.max(REPORT_MIN, w - basis - CANVAS_MIN.side) }
}

/** Where the incident report goes: docked at a side, beside the inspector (over the canvas) while the
 * canvas keeps REPORT_CANVAS_MIN next to a report `width` wide, else over the inspector; docked at the
 * bottom, in the inspector's place. */
export function reportFit(dock: Dock, w: number, basis: number, width: number): 'beside' | 'cover' | 'swap' {
  if (dock === 'bottom') return 'swap'
  return w - basis - Math.max(REPORT_MIN, width) >= REPORT_CANVAS_MIN ? 'beside' : 'cover'
}

export const clampTo = (b: { min: number; max: number }, v: number) => Math.max(b.min, Math.min(b.max, v))

/** The bottom inspector while the event log takes `logH` of the room it shares with the canvas:
 * it keeps its share, so the log takes from both alike. `room` is what is left with the log open. */
export const withLog = (saved: number, room: number, logH: number): number =>
  logH > 0 && room > 0 ? Math.round((saved * room) / (room + logH)) : saved

/** A size set with the log open, as the size kept for when it closes. */
export const withoutLog = (size: number, room: number, logH: number): number =>
  logH > 0 && room > 0 ? Math.round((size * (room + logH)) / room) : size
