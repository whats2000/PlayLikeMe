export type Dock = 'left' | 'right' | 'bottom'

export const DOCKS: readonly Dock[] = ['left', 'right', 'bottom']

/** With no remembered choice: right from this width, below under it. */
export const DOCK_BREAKPOINT = 1000
/** A remembered left / right needs at least this width; narrower, the
 * inspector sits below for now and the choice is kept. */
export const SIDE_MIN = 560

export const isDock = (x: unknown): x is Dock => typeof x === 'string' && (DOCKS as readonly string[]).includes(x)

export const isSide = (d: Dock): boolean => d !== 'bottom'

/** Where the inspector goes at this width. `preferred` is the author's
 * remembered choice, null when there is none. */
export function dockSide(width: number, preferred: Dock | null): Dock {
  if (preferred === null) return width < DOCK_BREAKPOINT ? 'bottom' : 'right'
  return isSide(preferred) && width < SIDE_MIN ? 'bottom' : preferred
}

/** Whether a side dock fits at this width. */
export const sideFits = (width: number): boolean => width >= SIDE_MIN

export interface Area {
  left: number
  top: number
  width: number
  height: number
}

/** Where a header dragged to (x, y) over `area` would dock: the lower 40 % is
 * the bottom, above that the nearer side. Outside the area there is no zone
 * (dropping there cancels). A side that does not fit is too narrow: it
 * previews the bottom and dropping only hints, keeping the remembered side. */
export function dropZone(area: Area, x: number, y: number, windowWidth: number): { zone: Dock | null; narrow: boolean } {
  if (x < area.left || x > area.left + area.width || y < area.top || y > area.top + area.height) return { zone: null, narrow: false }
  const zone: Dock = y > area.top + area.height * 0.6 ? 'bottom' : x < area.left + area.width / 2 ? 'left' : 'right'
  if (isSide(zone) && !sideFits(windowWidth)) return { zone: 'bottom', narrow: true }
  return { zone, narrow: false }
}
