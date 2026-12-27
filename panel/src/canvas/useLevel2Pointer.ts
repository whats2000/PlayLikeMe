// Level 2's pointer: litegraph only zooms and draws there. Selection follows the press (ComfyUI):
// pressing an unselected node or group title selects only it (Ctrl/Shift adds it), pressing one
// already selected keeps the selection, and either stays selected after a drag; a press never
// expands, enters or opens a closed inspector. A drag on empty space pans. Releasing without moving
// is a click: a node is selected and its preview opens (a second click closes it); a group's title
// selects the group; Ctrl/Shift adds or removes; empty space clears the selection and closes the
// inspector (as its x does). Dragging a node or a group's title moves it, or the whole selection when it is in it (plm2-l2-drag):
// panel layout only, kept as offsets from the automatic layout (level2Move). It snaps near a grid line
// only while Shift is held (ComfyUI), and Shift pressed or released mid-drag switches at once; Shift
// at the press still adds to the selection.
import { useCanvas } from '../stores/canvas'
import { useLayout } from '../stores/layout'
import type { View } from '../domain/viewport'
import type { CanvasHost, Item } from './host'
import { shown } from './level2'
import { beginMove, endMove, moveTo, type MoveSession } from './level2Move'
import { AnySection, EventGroup, PNode } from './nodes/level2Nodes'

/** what a press did to the selection: selected what it is on, or found it already selected */
type PressEffect = 'newlySelected' | 'wasSelected'

interface Press2 {
  x: number
  y: number
  v: View
  /** where it was pressed, in graph units (a move follows the graph point, so a zoom while held
   * keeps the thing under the pointer) */
  at: [number, number]
  item: Item | null
  mods: boolean
  btn: number
  /** Space was held at the press (a pan, never a click) */
  space: boolean
  moved: boolean
  id: number
  effect: PressEffect | null
  /** the move it makes, when it is on a node or a group's title */
  session: MoveSession | null
  /** the view-only note was shown during this press (once is enough) */
  noted: boolean
  /** where the pointer is now (client px), so a Shift press can move it again where it stands */
  last: { clientX: number; clientY: number }
  /** the press closed the right-click menu: it selects nothing, and as a click does nothing more */
  quiet: boolean
  /** the node whose title dot was pressed: it collapses or expands on release (a drag moves it) */
  dot: PNode | null
}

export function useLevel2Pointer(h: CanvasHost) {
  const layout = useLayout()
  const store = useCanvas()
  let press: Press2 | null = null
  /** the last click on a node (its second press of a double-click must not fold it straight back) */
  let lastClick: { n: PNode; t: number } | null = null

  function down(e: PointerEvent, quiet = false): void {
    const g2 = h.g2
    if (!g2) return
    const [gx, gy] = h.graphPoint(e)
    if (e.button === 0 && !h.space && !quiet)
      for (const gr of [...(g2.section ? [g2.section] : []), ...g2.groups2.filter(shown)])
        if (h.foldArrowHit(gr, gx, gy)) {
          h.toggleFold(gr)
          return
        }
    if (e.button !== 0 && e.button !== 1) return
    h.stopTween()
    const item = h.space || e.button !== 0 ? null : h.itemAt(gx, gy)
    const mods = e.ctrlKey || e.metaKey || e.shiftKey
    // the title dot collapses or expands the node: the press selects nothing
    const dot = e.button === 0 && !quiet && !mods && item instanceof PNode && item.dotHit(gx, gy) ? item : null
    const effect = item && !quiet && !dot ? pressSelect(item, mods) : null
    const movable = item instanceof PNode || item instanceof EventGroup || item instanceof AnySection
    press = {
      x: e.clientX,
      y: e.clientY,
      v: h.getView(),
      at: [gx, gy],
      item,
      mods,
      btn: e.button,
      space: h.spaceDown,
      moved: false,
      id: e.pointerId,
      effect,
      session: movable ? beginMove(g2, item, [...(h.lgc?.selectedItems ?? [])]) : null,
      noted: false,
      last: { clientX: e.clientX, clientY: e.clientY },
      quiet,
      dot,
    }
    h.cv.value?.setPointerCapture?.(e.pointerId)
  }
  function move(e: PointerEvent): void {
    const p = press!
    if (!p.moved && Math.hypot(e.clientX - p.x, e.clientY - p.y) < 4) return
    if (!p.moved) {
      p.moved = true
      h.takeView()
      h.hideTip()
      if (p.session) h.liftL2(p.session, true)
    }
    const session = p.session
    if (!session) {
      h.setView({ s: p.v.s, tx: p.v.tx + e.clientX - p.x, ty: p.v.ty + e.clientY - p.y })
      return
    }
    p.last = { clientX: e.clientX, clientY: e.clientY }
    moveSession(p, session, e.shiftKey)
  }
  /** Move what the press carries to where the pointer is, snapped while Shift is held. */
  function moveSession(p: Press2, session: MoveSession, snap: boolean): void {
    const [gx, gy] = h.graphPoint(p.last)
    h.setGuides(moveTo(session, gx - p.at[0], gy - p.at[1], h.getView().s, snap).guides)
    // lifting a group over the one before it would change the priority, an edit: say so once
    if (session.reorder && !p.noted) {
      p.noted = true
      store.refuse()
    }
    h.dirty()
  }
  /** The press ends: released (a click when it did not move), or cancelled (no click). */
  function up(cancelled = false): void {
    const p = press!
    press = null
    const cv = h.cv.value
    if (cv?.hasPointerCapture?.(p.id)) cv.releasePointerCapture(p.id)
    if (p.moved && p.session) {
      h.liftL2(p.session, false)
      h.setGuides([])
      const end = endMove(p.session)
      // a reorder is refused whole: everything the move carried slides back
      if (end.outcome === 'refused') h.slideL2(end.restore)
      else if (end.outcome === 'kept') {
        h.saveL2()
        h.movedL2()
      }
      h.dirty()
      return
    }
    if (cancelled || p.moved || p.btn !== 0 || !h.lgc || p.quiet) return
    if (p.dot) {
      h.toggleNodeFold(p.dot)
      return
    }
    const had = h.lgc.selectedItems.size > 0
    click(p.item, p.mods, p.effect)
    // empty space (no node, no group title): the click clears the selection, and with nothing selected
    // closes the inspector, as Esc does; a drag
    // (above), Space or a modifier never; a maximised one covers the canvas, so is never here
    if (!p.item && !had && !p.mods && !p.space && layout.inspectorOpen && !layout.maximised && !h.wireAt(p.at[0], p.at[1])) layout.close()
  }
  /** The press selects (ComfyUI): an unselected item becomes the selection, or is added to it with
   * Ctrl/Shift; a selected one keeps the selection, so a drag moves all of it. The inspector, if
   * open, shows what was pressed; a closed one stays closed. */
  function pressSelect(it: Item, mods: boolean): PressEffect | null {
    const lgc = h.lgc
    if (!lgc) return null
    if (lgc.selectedItems.has(it)) return 'wasSelected'
    if (!mods) lgc.deselectAll()
    lgc.select(it)
    h.picked = it
    h.fromCanvas()
    h.dirty()
    return 'newlySelected'
  }
  /** A click: a node is selected and its preview opens (a second click closes it); a group's title
   * selects the group; Ctrl/Shift adds or removes; empty space clears the selection. */
  function click(it: Item | null, mods: boolean, effect: PressEffect | null = null): void {
    const lgc = h.lgc
    if (!lgc) return
    const now = performance.now()
    if (mods) {
      // a Ctrl/Shift press just added it: the click only shows it (a second one removes it)
      if (it && effect === 'newlySelected') h.picked = it
      else if (it) {
        if (lgc.selectedItems.has(it)) lgc.deselect(it)
        else lgc.select(it)
        h.picked = it
      }
    } else if (it instanceof PNode) {
      // (a press that just selected it is this click's own selecting: it opens the preview)
      const only = effect !== 'newlySelected' && lgc.selectedItems.size === 1 && lgc.selectedItems.has(it)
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
    // the section has nothing of its own to inspect: selecting it leaves the inspector as it is
    if (it && !mods && !(it instanceof AnySection)) layout.open()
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
    /** Shift went down or up: a move in progress snaps or goes free at once, where the pointer is */
    shift: (on: boolean) => {
      if (press?.moved && press.session) moveSession(press, press.session, on)
    },
    /** the pointer was cancelled (a pen, touch or system gesture): the press ends without a click */
    cancel: () => {
      if (press) up(true)
    },
    click,
  }
}
