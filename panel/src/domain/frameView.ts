// View maths for the inspector's frame viewer. A view maps image pixels to the viewer's own CSS
// pixels: screen = image * scale + (x, y). The image and its boxes share this one transform, so
// a box stays on its pixels at any zoom.

export interface FView {
  scale: number
  x: number
  y: number
}
export interface Size {
  w: number
  h: number
}
export type Rect = readonly [number, number, number, number]

/** the most the viewer zooms in */
export const ZOOM_MAX = 8
/** the room a fit leaves on each side, in CSS px */
export const FIT_MARGIN = 4

/** The view `factor` times larger in which the image point under (px, py) stays under it. With
 * `limits` the scale is clamped, and the point still stays. */
export function zoomAt(v: FView, factor: number, px: number, py: number, limits?: { min: number; max: number }): FView {
  let scale = v.scale * factor
  if (limits) scale = Math.min(limits.max, Math.max(limits.min, scale))
  const f = scale / v.scale
  return { scale, x: px - (px - v.x) * f, y: py - (py - v.y) * f }
}

/** The view that shows the whole image centred in `box`. */
export function fit(img: Size, box: Size): FView {
  const scale = Math.max(1e-3, Math.min((box.w - 2 * FIT_MARGIN) / Math.max(1, img.w), (box.h - 2 * FIT_MARGIN) / Math.max(1, img.h)))
  return { scale, x: (box.w - img.w * scale) / 2, y: (box.h - img.h * scale) / 2 }
}

/** The view that frames `r` with room around it (1.5 times its long side, at least 40 image
 * px), the framed part kept inside the image. */
export function focusFit(img: Size, r: Rect, box: Size): FView {
  const p = Math.max(40, Math.max(r[2], r[3]) * 1.5)
  const x0 = Math.max(0, r[0] - p)
  const y0 = Math.max(0, r[1] - p)
  const x1 = Math.min(img.w, r[0] + r[2] + p)
  const y1 = Math.min(img.h, r[1] + r[3] + p)
  const w = Math.max(1, x1 - x0)
  const h = Math.max(1, y1 - y0)
  const scale = Math.min(ZOOM_MAX, (box.w - 2 * FIT_MARGIN) / w, (box.h - 2 * FIT_MARGIN) / h)
  return { scale, x: (box.w - w * scale) / 2 - x0 * scale, y: (box.h - h * scale) / 2 - y0 * scale }
}

/** An image rect `[x, y, w, h]` as a CSS rect in the viewer. */
export function toScreen(v: FView, r: Rect): { left: number; top: number; width: number; height: number } {
  return { left: v.x + r[0] * v.scale, top: v.y + r[1] * v.scale, width: r[2] * v.scale, height: r[3] * v.scale }
}

/** Keep at least `m` px of the image inside the box, so a pan never loses it. */
export function clampPan(v: FView, img: Size, box: Size, m = 40): FView {
  return {
    scale: v.scale,
    x: Math.max(m - img.w * v.scale, Math.min(box.w - m, v.x)),
    y: Math.max(m - img.h * v.scale, Math.min(box.h - m, v.y)),
  }
}

/** a CSS rect in the viewer */
export interface SRect {
  left: number
  top: number
  width: number
  height: number
}
/** a label's height, in CSS px */
export const LABEL_H = 15

/** Where each box's label goes (its box and label width by index): above the box, else below,
 * inside its corner, left, right, each also slid along, the first spot inside `area` that covers
 * no label placed before it and no other box. With none, a dot on the box's corner (its label
 * then goes in a tooltip). */
export function placeLabels(
  boxes: readonly SRect[],
  widths: readonly number[],
  area: { left: number; top: number; right: number; bottom: number },
): { left: number; top: number; dot: boolean }[] {
  const h = LABEL_H
  const over = (a: SRect, b: SRect) => a.left < b.left + b.width && a.left + a.width > b.left && a.top < b.top + b.height && a.top + a.height > b.top
  const taken: SRect[] = []
  return boxes.map((b, i) => {
    const w = widths[i]
    const spots: [number, number][] = [
      [b.left, b.top - h - 1],
      [b.left, b.top + b.height + 1],
      [b.left + 2, b.top + 2],
      [b.left - w - 2, b.top],
      [b.left + b.width + 2, b.top],
    ]
    const slides = [0, -w / 2, w / 2, -w, w]
    for (const [x, y] of spots)
      for (const dx of slides) {
        const c = { left: x + dx, top: y, width: w, height: h }
        if (c.left < area.left || c.top < area.top || c.left + w > area.right || c.top + h > area.bottom) continue
        if (taken.some((t) => over(c, t)) || boxes.some((o, j) => j !== i && over(c, o))) continue
        taken.push(c)
        return { left: c.left, top: c.top, dot: false }
      }
    const dot = { left: b.left - 4, top: b.top - 4, width: 8, height: 8 }
    taken.push(dot)
    return { left: dot.left, top: dot.top, dot: true }
  })
}
