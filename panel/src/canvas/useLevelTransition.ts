// Entering a state (level 1 zooms into its node, then its level 2 fades in) and leaving it (level 2
// shrinks into the node while level 1 zooms back out). While a change plays the host is `busy`:
// clicks, keys and the wheel wait in `pending` / `wheelQ` and happen when it settles.
import type { UiRun, UiScenario } from '../api/contract'
import { titleScale, zoomAbout, type Box, type View } from '../domain/viewport'
import { levelKey, useCanvas, type Level } from '../stores/canvas'
import { useLayout } from '../stores/layout'
import { useRun } from '../stores/run'
import { useSelection } from '../stores/selection'
import { env } from './env'
import type { CanvasHost } from './host'
import * as L1 from './level1'
import * as L2 from './level2'
import { LGraph } from './lg'
import { motionMs, scaled } from './motion'

const ZOOM_MS = 150
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
interface Rect {
  x: number
  y: number
  w: number
  h: number
}
const onScreen = (r: readonly number[], v: View): Rect => ({ x: r[0] * v.s + v.tx, y: r[1] * v.s + v.ty, w: r[2] * v.s, h: r[3] * v.s })
/** the view that puts graph box `b` inside screen rect `r` */
function mapInto(b: Box, r: Rect): View {
  const s = Math.max(0.02, Math.min(r.w / Math.max(1, b[2]), r.h / Math.max(1, b[3])))
  return { s, tx: r.x + r.w / 2 - (b[0] + b[2] / 2) * s, ty: r.y + r.h / 2 - (b[1] + b[3] / 2) * s }
}
const toSaved = (v: View) => ({ offset: [v.tx / v.s, v.ty / v.s] as [number, number], scale: v.s })
const fromSaved = (v: { offset: [number, number]; scale: number }): View => ({ s: v.scale, tx: v.offset[0] * v.scale, ty: v.offset[1] * v.scale })

export function useLevelTransition(h: CanvasHost) {
  const run = useRun()
  const store = useCanvas()
  const sel = useSelection()
  const layout = useLayout()

  /** the view that makes screen rect `r` (seen at `v`) fill the pane, with a margin */
  function zoomOn(r: Rect, v: View): View {
    const M = 24
    const { w, h: hh } = h.size
    const s = v.s * Math.min((w - 2 * M) / Math.max(1, r.w), (hh - 2 * M) / Math.max(1, r.h))
    const gx = (r.x + r.w / 2 - v.tx) / v.s
    const gy = (r.y + r.h / 2 - v.ty) / v.s
    return { s, tx: w / 2 - gx * s, ty: hh / 2 - gy * s }
  }

  /** The picture on screen now, laid over the canvas (it fades out over the level coming in). */
  function shoot(): HTMLCanvasElement | null {
    const c = h.cv.value
    const o = h.shotEl.value
    if (!c || !o || !h.lgc) return null
    h.lgc.draw(true, true)
    o.width = c.width
    o.height = c.height
    o.getContext('2d')?.drawImage(c, 0, 0)
    o.style.display = 'block'
    return o
  }
  /** the level coming in fades in while the picture of the one left fades out (and shrinks, going up) */
  function crossFade(shot: HTMLCanvasElement, ms: number, shrink: boolean): Promise<void> {
    const ease = 'ease-out'
    h.cv.value?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ms, easing: ease })
    const a = shot.animate(
      [
        { opacity: 1, transform: 'scale(1)' },
        { opacity: 0, transform: shrink ? 'scale(0.85)' : 'scale(1)' },
      ],
      { duration: ms, easing: ease, fill: 'forwards' },
    )
    return a.finished.then(
      () => {
        shot.style.display = 'none'
        a.cancel()
      },
      () => {
        shot.style.display = 'none'
      },
    )
  }

  /** Entering or leaving ends what is in progress: a drag, the menus, the tip; a maximised
   * inspector gives the canvas back first. */
  async function calm(): Promise<void> {
    h.calmInput()
    if (layout.maximised) {
      layout.maximised = false
      await wait(motionMs() + 60)
    }
  }

  /** Zoom into the state's node (150 ms), then its level 2 fades in (150 ms). */
  async function enter(sid: string): Promise<void> {
    const d = run.doc
    const g = h.g
    const n = g ? L1.statesOf(g).find((x) => x.sid === sid) : undefined
    const st = d?.scenario.states.find((x) => x.id === sid)
    if (!h.lgc || !g || !d || !n || !st) {
      store.leave()
      return
    }
    // the state entered is what the inspector shows (its selection on level 1 may not have been
    // reported yet when Enter follows the click at once)
    h.syncing = true
    sel.set([{ kind: 'state', id: sid }], { kind: 'state', id: sid })
    h.syncing = false
    h.busy = true
    try {
      await enterBody(sid)
    } finally {
      settle()
    }
  }
  async function enterBody(sid: string): Promise<void> {
    await calm()
    // built from the document (and level 1) as they are now: a reload may have come in meanwhile
    const d = run.doc
    const g = h.g
    const lgc = h.lgc
    const st = d?.scenario.states.find((x) => x.id === sid)
    const n = g ? L1.statesOf(g).find((x) => x.sid === sid) : undefined
    if (!lgc || !g || !d || !st || !n) return
    const v0 = h.target()
    h.stopTween()
    store.saveView({ kind: 'states' }, toSaved(v0))
    const ms = scaled(ZOOM_MS)
    const gg = makeL2(d, st)
    // where level 2 will stand: its own last view, else the group that decided, laid out at that zoom
    const k1 = env.k
    const prev = h.g2
    const prevAt = h.at
    h.g2 = gg
    h.at = { kind: 'state', id: sid }
    h.lastIndex = -1
    h.step2()
    const saved = store.viewOf(h.at)
    const to = saved ? fromSaved(saved) : h.groupTarget(L2.focusGroup(gg) ?? gg.groups2[0])
    h.applyK(titleScale(to.s))
    const fb = L2.focusGroup(gg)
    const box = fb ? h.boxOf(fb) : L2.contentBox(gg)
    // level 1 stays on screen while it zooms in
    h.g2 = prev
    h.at = prevAt
    L1.setTitleK(null, k1)
    h.readout.value = to.s
    if (ms > 0) await h.tweenP(zoomOn(onScreen(L1.nodeRect(n), v0), v0), ms)
    const shot = ms > 0 ? shoot() : null
    h.g2 = gg
    h.at = { kind: 'state', id: sid }
    lgc.deselectAll()
    lgc.setGraph(gg)
    h.paint()
    h.applyK(titleScale(to.s))
    if (shot) {
      h.setView(mapInto(box, { x: 24, y: 24, w: h.size.w - 48, h: h.size.h - 48 }))
      lgc.draw(true, true)
      void crossFade(shot, ms, false)
      await h.tweenP(to, ms)
    } else h.setView(to)
    h.readout.value = null
  }

  /** Level 2 shrinks and fades into its node while level 1 zooms back out of it to its own view
   * (about 300 ms); the node is selected. */
  async function leaveLevel(): Promise<void> {
    if (!h.lgc || !h.g || !h.g2) {
      dropLevel2()
      // nothing of level 2 stays on the canvas
      if (h.lgc) h.lgc.setGraph(h.g ?? new LGraph())
      return
    }
    h.busy = true
    try {
      await leaveBody()
    } finally {
      settle()
    }
  }
  async function leaveBody(): Promise<void> {
    if (!h.lgc || !h.g || !h.g2) return
    await calm()
    const lgc = h.lgc
    const graph = h.g
    const g2 = h.g2
    if (!lgc || !graph || !g2) return
    const sid = g2.sid
    const vc = h.target()
    h.stopTween()
    store.saveView(h.at, toSaved(vc))
    const ms = scaled(ZOOM_MS)
    const shot = ms > 0 ? shoot() : null
    dropLevel2()
    lgc.deselectAll()
    lgc.setGraph(graph)
    h.paint()
    const saved = store.viewOf({ kind: 'states' })
    let v1: View
    if (saved) {
      v1 = fromSaved(saved)
      L1.setTitleK(null, titleScale(v1.s))
    } else v1 = h.fitTarget(() => L1.contentBox(graph))
    for (const gr of graph.groups1) gr.fitTitle()
    h.lastIndex = -1
    h.step()
    h.readout.value = v1.s
    const n = L1.statesOf(graph).find((x) => x.sid === sid)
    if (shot && n) {
      h.setView(zoomOn(onScreen(L1.nodeRect(n), v1), v1))
      lgc.draw(true, true)
      await crossFade(shot, ms, true)
      await h.tweenP(v1, ms)
    } else h.setView(v1)
    h.readout.value = null
    h.leftAt = performance.now()
    h.busy = false
    if (n && !n.hidden) {
      lgc.select(n)
      h.picked = n
      h.fromCanvas()
    }
  }

  /** the level-2 key of the entered state in `d`, or null when the state is gone */
  function l2KeyOf(d: UiRun): string | null {
    const g2 = h.g2
    const st = g2 ? d.scenario.states.find((x) => x.id === g2.sid) : undefined
    return st ? L2.level2Key(st, d.scenario.global_events) : null
  }
  /** The entered state's events changed (a reload, a reconnect): build level 2 again, in place;
   * when the state is gone, back to level 1. */
  function rebuild2(d: UiRun): void {
    const old = h.g2
    const lgc = h.lgc
    const st = old ? d.scenario.states.find((x) => x.id === old.sid) : undefined
    if (!lgc || !old || !st) {
      dropLevel2()
      if (lgc && h.g) lgc.setGraph(h.g)
      h.lastIndex = -1
      h.step()
      return
    }
    const gg = makeL2(d, st)
    h.g2 = gg
    lgc.deselectAll()
    lgc.setGraph(gg)
    h.paint()
    h.lastIndex = -1
    h.step2()
  }
  /** Build a state's level 2 and forget folds of events it no longer has. */
  function makeL2(d: UiRun, st: UiScenario['states'][number]): L2.Level2Graph {
    const gg = L2.build(st, d.scenario.global_events, d.scenario.on_unknown, null, null, d.scenario.viewport)
    gg.key = L2.level2Key(st, d.scenario.global_events)
    store.keepFolds(d.scenario.id, gg.groups2.map((x) => x.key), `l2:${st.id}:`)
    return gg
  }

  /** Back to level 1 at once (a new scenario, or nothing to leave). */
  function dropLevel2(): void {
    h.g2 = null
    h.at = { kind: 'states' }
    h.clearLevel2()
    if (store.level.kind !== 'states') store.leave()
  }

  /** The level change is over: what was pressed meanwhile happens now. */
  function settle(): void {
    h.busy = false
    const q = h.pending
    h.pending = []
    for (const f of q) f()
    if (h.wheelQ && h.lgc) {
      const w = h.wheelQ
      h.wheelQ = null
      h.setView(zoomAbout(h.getView(), h.getView().s * Math.pow(1.12, w.n), w.x, w.y))
    }
    // a reload that came in during the change: level 2 shows the entered state as it is now
    const g2 = h.g2
    if (h.at.kind === 'state' && g2 && run.doc && l2KeyOf(run.doc) !== g2.key) rebuild2(run.doc)
    if (levelKey(store.level) !== levelKey(h.at)) goTo(store.level)
    h.dirty()
  }

  /** Go where the store says (entering only from level 1, one level at a time). */
  function goTo(l: Level): void {
    if (h.busy) return
    if (levelKey(l) === levelKey(h.at)) return
    if (l.kind === 'state') {
      if (h.at.kind === 'state') void leaveLevel()
      else void enter(l.id)
    } else void leaveLevel()
  }

  return { goTo, dropLevel2, rebuild2, l2KeyOf }
}
