// How wide a short text is on screen, for a place worked out before the text is drawn. Measured with
// the page's own font; where nothing can be measured (tests), a full-width character counts as one
// em and any other as 0.6 em.
let ctx: CanvasRenderingContext2D | null | undefined

/** Chinese, Japanese and Korean characters and their full-width punctuation take a whole em */
const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/

export function estimate(text: string, px: number): number {
  let em = 0
  for (const c of text) em += WIDE.test(c) || c.length > 1 ? 1 : 0.6
  return em * px
}

export function textWidth(text: string, px: number): number {
  if (ctx === undefined) {
    try {
      ctx = typeof document !== 'undefined' && !/jsdom/i.test(navigator.userAgent) ? document.createElement('canvas').getContext('2d') : null
    } catch {
      ctx = null
    }
  }
  if (!ctx) return estimate(text, px)
  ctx.font = `${px}px ${getComputedStyle(document.body).fontFamily}`
  return ctx.measureText(text).width
}
