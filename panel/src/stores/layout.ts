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
}

export const DEFAULT_SIZES: Readonly<Sizes> = { inspectorSide: 380, inspectorBottom: 290, frame: 240, log: 156 }

/** The canvas keeps this much beside (side dock) or above (bottom dock) the inspector. */
export const CANVAS_MIN = { side: 200, bottom: 110 } as const
/** The inspector keeps its header and some content. */
export const INSPECTOR_MIN = { side: 260, bottom: 240 } as const

interface Saved {
  inspectorOpen: boolean
  /** the author's choice; null until they make one */
  preferredDock: Dock | null
  sizes: Sizes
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
    typeof s === 'object' &&
    s !== null &&
    (Object.keys(DEFAULT_SIZES) as (keyof Sizes)[]).every((k) => posNum(s[k]))
  )
}

const defaults = (): Saved => ({ inspectorOpen: true, preferredDock: null, sizes: { ...DEFAULT_SIZES } })

export const useLayout = defineStore('layout', () => {
  const saved = prefs.load<Saved>(KEY, defaults(), isSaved)

  const inspectorOpen = ref(saved.inspectorOpen)
  const preferredDock = ref<Dock | null>(saved.preferredDock)
  const maximised = ref(false)
  const sizes = reactive<Sizes>({ ...DEFAULT_SIZES, ...saved.sizes })
  /** window width the dock is decided from; App keeps it current */
  const width = ref(typeof window === 'undefined' ? 1200 : window.innerWidth)

  const dock = computed<Dock>(() => dockSide(width.value, preferredDock.value))

  function open() {
    inspectorOpen.value = true
  }
  function close() {
    maximised.value = false
    inspectorOpen.value = false
  }
  function toggle() {
    if (inspectorOpen.value) close()
    else open()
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
    [inspectorOpen, preferredDock, sizes],
    () => prefs.save(KEY, { inspectorOpen: inspectorOpen.value, preferredDock: preferredDock.value, sizes: { ...sizes } }),
    { deep: true, flush: 'sync' },
  )

  return { inspectorOpen, preferredDock, maximised, sizes, width, dock, open, close, toggle, setDock }
})

/** The inspector's size range in an area of `w` x `h`: it keeps its own minimum
 * and leaves the canvas its minimum. */
export function inspectorBounds(dock: Dock, w: number, h: number): { min: number; max: number } {
  const side = dock !== 'bottom'
  const min = side ? INSPECTOR_MIN.side : INSPECTOR_MIN.bottom
  const room = side ? w - CANVAS_MIN.side : h - CANVAS_MIN.bottom
  return { min, max: Math.max(min, room) }
}

export const clampTo = (b: { min: number; max: number }, v: number) => Math.max(b.min, Math.min(b.max, v))
