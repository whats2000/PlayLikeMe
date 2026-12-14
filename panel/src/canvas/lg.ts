// The only file that imports the litegraph package. Everything else imports
// from here, so swapping to a vendored copy touches one file.
import '@comfyorg/litegraph/style.css'
import { LGraphGroup, LGraphNode, LiteGraph } from '@comfyorg/litegraph'

export { CanvasPointer, LGraph, LGraphCanvas, LGraphGroup, LGraphNode, LiteGraph } from '@comfyorg/litegraph'
export type { Point, Positionable } from '@comfyorg/litegraph'

export const FONT = 'system-ui,"Segoe UI","Microsoft JhengHei","PingFang TC","Noto Sans CJK TC",sans-serif'
export const MONO = 'ui-monospace,Consolas,monospace'

let done = false
/** Global litegraph settings for a view-only canvas, applied once. */
export function setupLiteGraph(): void {
  if (done) return
  done = true
  Object.assign(LiteGraph, {
    NODE_FONT: FONT,
    NODE_TEXT_SIZE: 13,
    NODE_SUBTEXT_SIZE: 11,
    NODE_TITLE_HEIGHT: 30,
    ROUND_RADIUS: 8,
    GROUP_FONT: FONT,
    release_link_on_empty_shows_menu: false,
    middle_click_slot_add_default_node: false,
    alwaysSnapToGrid: false,
    snaps_for_comfy: false,
    alt_drag_do_clone_nodes: false,
    click_do_break_link_to: false,
    ctrl_alt_click_do_break_link: false,
    shift_click_do_break_link_from: false,
    // 'legacy': drag on empty space pans, Ctrl+drag box-selects, the wheel zooms
    canvasNavigationMode: 'legacy',
  })
  // the corner a resize starts from (cursor only, no handles drawn)
  LGraphNode.resizeHandleSize = 15
  // a folded group is only its title bar
  LGraphGroup.minHeight = 20
  LGraphGroup.minWidth = 60
}
