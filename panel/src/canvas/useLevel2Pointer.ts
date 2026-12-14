// Level 2's pointer: litegraph only zooms and draws there. A drag anywhere pans and never selects;
// a click selects (a node also opens its preview, a second click closes it); a group's title
// selects the group; Ctrl/Shift adds or removes; empty space clears the selection.
import { useLayout } from '../stores/layout'
import type { View } from '../domain/viewport'
import type { CanvasHost, Item } from './host'
import { PNode } from './nodes/level2Nodes'

interface Press2 {
  x: number
  y: number
  v: View
  item: Item | null
  mods: boolean
  btn: number
  moved: boolean
  id: number
}

export function useLevel2Pointer(h: CanvasHost) {
  const layout = useLayout()
  let press: Press2 | null = null
  /** the last click on a node (its second press of a double-click must not fold it straight back) */
  let lastClick: { n: PNode; t: number } | null = null

  function down(e: PointerEvent): void {
    const g2 = h.g2
    if (!g2) return
    const [gx, gy] = h.graphPoint(e)
    if (e.button === 0 && !h.space)
      for (const gr of g2.groups2)
        if (h.foldArrowHit(gr, gx, gy)) {
          h.toggleFold(gr)
          return
        }
    if (e.button !== 0 && e.button !== 1) return
    h.stopTween()
    press = {
      x: e.clientX,
      y: e.clientY,
      v: h.getView(),
      item: h.space || e.button !== 0 ? null : h.itemAt(gx, gy),
      mods: e.ctrlKey || e.metaKey || e.shiftKey,
      btn: e.button,
      moved: false,
      id: e.pointerId,
    }
    h.cv.value?.setPointerCapture?.(e.pointerId)
  }
  function move(e: PointerEvent): void {
    const p = press!
    if (!p.moved && Math.hypot(e.clientX - p.x, e.clientY - p.y) < 4) return
    p.moved = true
    h.hideTip()
    h.setView({ s: p.v.s, tx: p.v.tx + e.clientX - p.x, ty: p.v.ty + e.clientY - p.y })
  }
  function up(): void {
    const p = press!
    press = null
    const cv = h.cv.value
    if (cv?.hasPointerCapture?.(p.id)) cv.releasePointerCapture(p.id)
    if (p.moved || p.btn !== 0 || !h.lgc) return
    click(p.item, p.mods)
  }
  /** A click: a node is selected and its preview opens (a second click closes it); a group's title
   * selects the group; Ctrl/Shift adds or removes; empty space clears the selection. */
  function click(it: Item | null, mods: boolean): void {
    const lgc = h.lgc
    if (!lgc) return
    const now = performance.now()
    if (mods) {
      if (it) {
        if (lgc.selectedItems.has(it)) lgc.deselect(it)
        else lgc.select(it)
        h.picked = it
      }
    } else if (it instanceof PNode) {
      const only = lgc.selectedItems.size === 1 && lgc.selectedItems.has(it)
      if (!only) {
        lgc.deselectAll()
        lgc.select(it)
        it.manual = true
        lastClick = { n: it, t: now }
      } else if (!(lastClick?.n === it && now - lastClick.t < 400)) {
        it.manual = !it.manual
        lastClick = { n: it, t: now }
      }
      h.picked = it
    } else {
      lgc.deselectAll()
      if (it) lgc.select(it)
      h.picked = it
    }
    h.fromCanvas()
    if (it && !mods) layout.open()
    h.animateNodes(true)
  }

  return {
    /** a level-2 press is held */
    active: () => press !== null,
    reset: () => {
      press = null
    },
    down,
    move,
    up,
    click,
  }
}
