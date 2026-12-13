export type Dock = 'left' | 'right' | 'bottom'

export const DOCKS: readonly Dock[] = ['left', 'right', 'bottom']

/** Narrower than this, the inspector always sits below the canvas. */
export const DOCK_BREAKPOINT = 1000

export const isDock = (x: unknown): x is Dock => typeof x === 'string' && (DOCKS as readonly string[]).includes(x)

export const isSide = (d: Dock): boolean => d !== 'bottom'

/** Where the inspector goes at this window width: below the canvas when narrow,
 * otherwise the side the author chose. */
export function dockSide(width: number, preferred: Dock): Dock {
  return width < DOCK_BREAKPOINT ? 'bottom' : preferred
}

export interface Area {
  left: number
  top: number
  width: number
  height: number
}

/** Where a header dragged to (x, y) over `area` would dock: the lower 40 % is
 * the bottom, above that the nearer side. Outside the area there is no zone
 * (dropping there cancels). A side under the breakpoint is too narrow: it
 * previews the bottom and dropping changes nothing. */
export function dropZone(area: Area, x: number, y: number, windowWidth: number): { zone: Dock | null; narrow: boolean } {
  if (x < area.left || x > area.left + area.width || y < area.top || y > area.top + area.height) return { zone: null, narrow: false }
  const zone: Dock = y > area.top + area.height * 0.6 ? 'bottom' : x < area.left + area.width / 2 ? 'left' : 'right'
  if (isSide(zone) && windowWidth < DOCK_BREAKPOINT) return { zone: 'bottom', narrow: true }
  return { zone, narrow: false }
}
