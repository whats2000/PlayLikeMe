// What the canvas host (GraphCanvas.vue) shares with its composables: the live graph objects and
// the few flags they read and set, as accessors onto the host's own variables, plus the view
// helpers they call. Nothing here is reactive; the host owns every value.
import type { Ref as VueRef } from 'vue'
import type { Box, View } from '../domain/viewport'
import type { Level } from '../stores/canvas'
import type { FoldGroup } from './nodes/FoldGroup'
import type * as L1 from './level1'
import type * as L2 from './level2'
import type { MoveSession } from './level2Move'
import type { LGraphCanvas, LGraphNode } from './lg'
import type { PNode } from './nodes/level2Nodes'

export type Item = LGraphNode | FoldGroup

export interface CanvasHost {
  // ---- state (accessors onto the host's variables)
  readonly lgc: LGraphCanvas | null
  readonly g: L1.Level1Graph | null
  g2: L2.Level2Graph | null
  /** the level on screen */
  at: Level
  /** a level change is playing: input waits for it */
  busy: boolean
  pending: (() => void)[]
  /** the wheel turned while busy: n is the zoom it asked for, as a power of e (wheelZoomLog) */
  wheelQ: { n: number; x: number; y: number } | null
  /** when the canvas last came back up to level 1 */
  leftAt: number
  lastIndex: number
  picked: Item | null
  syncing: boolean
  readonly space: boolean
  /** Space is held, however it was seen (litegraph keeps it to itself): a press made now pans */
  readonly spaceDown: boolean
  readonly size: { w: number; h: number }

  // ---- elements
  cv: VueRef<HTMLCanvasElement | null>
  shotEl: VueRef<HTMLCanvasElement | null>
  /** the zoom the readout names while the level changes */
  readout: VueRef<number | null>

  // ---- view
  getView(): View
  setView(v: View): void
  target(): View
  stopTween(): void
  /** the author moved the view (or a thing on level 2): it no longer goes along with the run */
  takeView(): void
  tweenP(to: View, ms: number): Promise<void>
  fitTarget(boxOf: () => readonly number[], margin?: number): View
  groupTarget(gr: FoldGroup): View
  /** the view is still where the last fit put it (the author has not moved it) */
  fitted(): boolean
  /** `v` is a fit of the level shown: a resize fits again (with `again`, else the fit button's fit) until the author moves it */
  markFit(v: View, again?: () => View): void
  applyK(k: number): boolean
  graphPoint(e: { clientX: number; clientY: number }): [number, number]
  dirty(): void

  // ---- graph
  step(): void
  step2(): void
  paint(): void
  boxOf(gr: FoldGroup): Box
  itemAt(gx: number, gy: number): Item | null
  /** a drawn wire is under this graph point (level 2: wires are not items, but they are not empty space) */
  wireAt(gx: number, gy: number): boolean
  fromCanvas(): void
  animateNodes(animate: boolean): void
  /** forget level 2's node animations, hints and breadcrumb */
  clearLevel2(): void
  /** end a press, a drag, the focus ring and the guides; close the tip and the menus */
  calmInput(): void
  hideTip(): void
  /** a toast; `undo` is its button (labelled `label`, default Undo) */
  showToast(text: string, undo: (() => void) | null, label?: string): void
  /** the dot at the left of a node's title was clicked: collapse or expand it (kept) */
  toggleNodeFold(n: PNode): void
  foldArrowHit(gr: FoldGroup, gx: number, gy: number): boolean
  toggleFold(gr: FoldGroup): void
  /** the snap guides drawn while something is dragged */
  setGuides(gs: { x?: number; y?: number }[]): void
  /** a level-2 drag starts (lift what it carries: shadow, drawn on top) or ends */
  liftL2(s: MoveSession, on: boolean): void
  /** keep level 2's offsets (panel layout) for its state */
  saveL2(): void
  /** level 2's offsets slide to `to` (200 ms), then are kept */
  slideL2(to: Map<string, L2.Off>, done?: () => void): void
  /** a level-2 drag moved something and was kept: the first one says it is layout only */
  movedL2(): void
}
