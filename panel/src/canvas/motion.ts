// The panel's motion time (`--motion`; 0 with reduced motion), read from the page.
export function motionMs(): number {
  if (typeof document === 'undefined') return 0
  const v = getComputedStyle(document.documentElement).getPropertyValue('--motion').trim()
  return parseFloat(v) * (v.endsWith('ms') ? 1 : 1000) || 0
}

/** A fixed time (e.g. the 160 ms fold) that still drops to 0 with reduced motion. */
export const scaled = (ms: number) => (motionMs() > 0 ? ms : 0)

/** The demo's canvas time: a preview opening or closing, the view moving (fit, reveal), a reset's slide. */
export const DUR = 200
export const viewMs = () => scaled(DUR)
