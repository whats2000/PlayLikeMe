// Level 2's pointer: litegraph only zooms and draws there. Selection follows the press (ComfyUI):
// pressing an unselected node or group title selects only it (Ctrl/Shift adds it), pressing one
// already selected keeps the selection, and either stays selected after a drag; a press never
// expands, enters or opens a closed inspector. A drag on empty space pans. Releasing without moving
// is a click: a node is selected and its preview opens (a second click closes it); a group's title
// selects the group; Ctrl/Shift adds or removes; empty space clears the selection.
// Dragging a node or a group's title moves it, or the whole selection when it is in it (plm2-l2-drag):
// panel layout only, kept as offsets from the automatic layout (level2.dragBy).
import { useCanvas } from '../stores/canvas'
import { useLayout } from '../stores/layout'
import type { View } from '../domain/viewport'
import type { CanvasHost, Item } from './host'
import * as L2 from './level2'
import { EventGroup, PNode } from './nodes/level2Nodes'

interface Press2 {
  x: number
  y: number
  v: View
  item: Item | null
  mods: boolean
  btn: number
  moved: boolean
  id: number
  /** the press itself selected the item ('added'), or found it selected ('was') */
  pre: 'added' | 'was' | null
  /** what the press drags, when it is on a node or a group's title */
  drag: L2.Drag2 | null
  /** the drag is, at this moment, a reorder (refused); the view-only note was shown for it */
  refused: boolean
  warned: boolean
}

export function useLevel2Pointer(h: CanvasHost) {
  const layout = useLayout()
  const store = useCanvas()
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
    const item = h.space || e.button !== 0 ? null : h.itemAt(gx, gy)
    const mods = e.ctrlKey || e.metaKey || e.shiftKey
    press = {
      x: e.clientX,
      y: e.clientY,
      v: h.getView(),
      item,
      mods,
      btn: e.button,
      moved: false,
      id: e.pointerId,
      pre: item ? pressSelect(item, mods) : null,
      drag: null,
      refused: false,
      warned: false,
    }
    if (item instanceof PNode || item instanceof EventGroup) press.drag = L2.startDrag(g2, item, [...(h.lgc?.selectedItems ?? [])])
    h.cv.value?.setPointerCapture?.(e.pointerId)
  }
  function move(e: PointerEvent): void {
    const p = press!
    if (!p.moved && Math.hypot(e.clientX - p.x, e.clientY - p.y) < 4) return
    if (!p.moved) {
      p.moved = true
      h.hideTip()
      if (p.drag) h.liftL2(p.drag, true)
    }
    if (p.drag && h.g2) {
      const s = p.v.s
      const r = L2.dragBy(h.g2, p.drag, (e.clientX - p.x) / s, (e.clientY - p.y) / s, s)
      h.setGuides(r.guides)
      // pulling a group over the one before it would change the priority, an edit: say so once
      p.refused = r.refused
      if (r.refused && !p.warned) {
        p.warned = true
        store.refuse()
      }
      h.dirty()
      return
    }
    h.setView({ s: p.v.s, tx: p.v.tx + e.clientX - p.x, ty: p.v.ty + e.clientY - p.y })
  }
  function up(): void {
    const p = press!
    press = null
    const cv = h.cv.value
    if (cv?.hasPointerCapture?.(p.id)) cv.releasePointerCapture(p.id)
    if (p.moved && p.drag) {
      h.liftL2(p.drag, false)
      h.setGuides([])
      // a reorder is refused whole: everything it moved slides back to where it was
      if (p.refused && h.g2) {
        const to = new Map(h.g2.off)
        for (const it of p.drag.items) {
          if (it.o[0] || it.o[1]) to.set(it.key, it.o)
          else to.delete(it.key)
        }
        h.slideL2(to)
      } else {
        h.saveL2()
        h.movedL2()
      }
      h.dirty()
      return
    }
    if (p.moved || p.btn !== 0 || !h.lgc) return
    click(p.item, p.mods, p.pre)
  }
  /** The press selects (ComfyUI): an unselected item becomes the selection, or is added to it with
   * Ctrl/Shift; a selected one keeps the selection, so a drag moves all of it. The inspector, if
   * open, shows what was pressed; a closed one stays closed. */
  function pressSelect(it: Item, mods: boolean): 'added' | 'was' | null {
    const lgc = h.lgc
    if (!lgc) return null
    if (lgc.selectedItems.has(it)) return 'was'
    if (!mods) lgc.deselectAll()
    lgc.select(it)
    h.picked = it
    h.fromCanvas()
    h.dirty()
    return 'added'
  }
  /** A click: a node is selected and its preview opens (a second click closes it); a group's title
   * selects the group; Ctrl/Shift adds or removes; empty space clears the selection. */
  function click(it: Item | null, mods: boolean, pre: 'added' | 'was' | null = null): void {
    const lgc = h.lgc
    if (!lgc) return
    const now = performance.now()
    if (mods) {
      // a Ctrl/Shift press just added it: the click only shows it (a second one removes it)
      if (it && pre === 'added') h.picked = it
      else if (it) {
        if (lgc.selectedItems.has(it)) lgc.deselect(it)
        else lgc.select(it)
        h.picked = it
      }
    } else if (it instanceof PNode) {
      // (a press that just selected it is this click's own selecting: it opens the preview)
      const only = pre !== 'added' && lgc.selectedItems.size === 1 && lgc.selectedItems.has(it)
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
