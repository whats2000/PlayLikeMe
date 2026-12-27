// Entering a state and leaving it, as one camera move each (levelCamera): entering, level 1's
// picture zooms into the node and level 2 then fades in where it stands; leaving, level 2 shrinks
// back into the node while level 1 fades in, the camera never pausing. While a change plays the
// host is `busy`: clicks, keys and the wheel wait in `pending` / `wheelQ` and happen when it settles.
import type { UiRun, UiScenario } from '../api/contract'
import { titleScale, zoomAbout, type View } from '../domain/viewport'
import { levelKey, useCanvas, type Level } from '../stores/canvas'
import { useLayout } from '../stores/layout'
import { useRun } from '../stores/run'
import { useSelection } from '../stores/selection'
import type { CanvasHost } from './host'
import * as L1 from './level1'
import * as L2 from './level2'
import { enterFrame, leaveFrame, LEVEL_MS, mapInto, type Camera, type Rect, type Similar } from './levelCamera'
import { env } from './env'
import { LGraph } from './lg'
import { motionMs, scaled } from './motion'

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
const onScreen = (r: readonly number[], v: View): Rect => ({ x: r[0] * v.s + v.tx, y: r[1] * v.s + v.ty, w: r[2] * v.s, h: r[3] * v.s })
const mid = (r: Rect): [number, number] => [r.x + r.w / 2, r.y + r.h / 2]
const toSaved = (v: View) => ({ offset: [v.tx / v.s, v.ty / v.s] as [number, number], scale: v.s })
const fromSaved = (v: { offset: [number, number]; scale: number }): View => ({ s: v.scale, tx: v.offset[0] * v.scale, ty: v.offset[1] * v.scale })

export function useLevelTransition(h: CanvasHost) {
  const run = useRun()
  const store = useCanvas()
  const sel = useSelection()
  const layout = useLayout()
  /** level 1's title size when a state was entered: leaving restores it with level 1's view, so
   * level 1 comes back laid out as it was (a zoom does not resize the titles, see L1.zoomed) */
  let k1: number | null = null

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
  /** Play a level change frame by frame for `ms`: each frame sets the live view, the picture's
   * place and both opacities, and draws at once so the two never part. */
  function fly(ms: number, shot: HTMLCanvasElement, frame: (t: number) => { view: View; shot: Similar; shotOpacity: number; live: number }): Promise<void> {
    const c = h.cv.value
    const put = (t: number) => {
      const f = frame(t)
      h.setView(f.view)
      h.lgc?.draw(true, true)
      shot.style.transform = `translate(${f.shot.x}px, ${f.shot.y}px) scale(${f.shot.k})`
      shot.style.opacity = String(f.shotOpacity)
      if (c) c.style.opacity = String(f.live)
    }
    put(0)
    return new Promise((done) => {
      // the clock starts on the first frame shown, so a slow first frame (the switch of graphs)
      // does not eat the zoom
      let t0 = -1
      const tick = () => {
        const now = performance.now()
        if (t0 < 0) t0 = now
        const t = Math.min(1, (now - t0) / ms)
        put(t)
        if (t < 1) requestAnimationFrame(tick)
        else {
          shot.style.display = 'none'
          shot.style.transform = ''
          shot.style.opacity = ''
          if (c) c.style.opacity = ''
          done()
        }
      }
      requestAnimationFrame(tick)
    })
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

  /** One move into the state (LEVEL_MS): level 1's picture zooms into the node over the first
   * half, then level 2 fades in where it stands. */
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
    // level 1's own title size, before level 2 sizes the shared titles for its zoom (groupTarget)
    k1 = env.k
    h.setView(v0)
    // kept only if the author moved it: left fitted, level 1 fits again on the way back
    store.saveView({ kind: 'states' }, toSaved(v0), !h.fitted())
    const ms = scaled(LEVEL_MS)
    // the node on screen now, and level 1's picture to zoom into it
    const r0 = onScreen(L1.nodeRect(n), v0)
    const shot = ms > 0 ? shoot() : null
    const gg = makeL2(d, st)
    // where level 2 will stand: its own last view, else the group that decided, laid out at that zoom
    h.g2 = gg
    h.at = { kind: 'state', id: sid }
    h.lastIndex = -1
    h.step2()
    const saved = store.viewOf(h.at)
    const to = saved ? fromSaved(saved) : h.groupTarget(L2.focusGroup(gg) ?? gg.groups2[0])
    h.applyK(titleScale(to.s))
    const fb = L2.focusGroup(gg)
    const box = fb ? h.boxOf(fb) : L2.contentBox(gg)
    h.readout.value = to.s
    lgc.deselectAll()
    lgc.setGraph(gg)
    h.paint()
    if (shot) {
      // level 2 starts inside the node's rect and grows with level 1's picture
      const from = mapInto(box, r0)
      const g0: [number, number] = [box[0] + box[2] / 2, box[1] + box[3] / 2]
      const cam: Camera = { from, to, g: g0, c0: mid(r0), c1: [g0[0] * to.s + to.tx, g0[1] * to.s + to.ty] }
      await fly(ms, shot, (t) => {
        const f = enterFrame(cam, t)
        return { view: f.view, shot: f.shot, shotOpacity: 1 - f.live, live: f.live }
      })
    }
    h.setView(to)
    if (!saved) {
      const fg = L2.focusGroup(gg) ?? gg.groups2[0]
      h.markFit(to, fg ? () => h.groupTarget(fg) : undefined)
    }
    h.readout.value = null
  }

  /** One move out (LEVEL_MS): level 2 shrinks into its node and fades over the first half while
   * level 1 zooms back out to its own view and fades in over the second; the node is selected. */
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
    h.setView(vc)
    store.saveView(h.at, toSaved(vc), !h.fitted())
    const ms = scaled(LEVEL_MS)
    // what level 2 shrinks by: the group it is about (else all of it)
    const fb = L2.focusGroup(g2)
    const box = fb ? h.boxOf(fb) : L2.contentBox(g2)
    const shot = ms > 0 ? shoot() : null
    dropLevel2()
    lgc.deselectAll()
    lgc.setGraph(graph)
    h.paint()
    const saved = store.viewOf({ kind: 'states' })
    let v1: View
    if (saved) {
      v1 = fromSaved(saved)
      L1.setTitleK(null, k1 ?? titleScale(v1.s))
    } else v1 = h.fitTarget(() => L1.contentBox(graph))
    k1 = null
    for (const gr of graph.groups1) gr.fitTitle()
    h.lastIndex = -1
    h.step()
    h.readout.value = v1.s
    const n = L1.statesOf(graph).find((x) => x.sid === sid)
    if (shot && n) {
      const r1 = onScreen(L1.nodeRect(n), v1)
      const g0: [number, number] = [box[0] + box[2] / 2, box[1] + box[3] / 2]
      const cam: Camera = { from: vc, to: mapInto(box, r1), g: g0, c0: [g0[0] * vc.s + vc.tx, g0[1] * vc.s + vc.ty], c1: mid(r1) }
      await fly(ms, shot, (t) => leaveFrame(cam, t, v1))
    } else if (shot) shot.style.display = 'none'
    h.setView(v1)
    if (!saved) h.markFit(v1)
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
    // the group picked from ☰ stays the focus (it falls back to the rule if it is gone)
    gg.focus = old.focus
    h.g2 = gg
    lgc.deselectAll()
    lgc.setGraph(gg)
    h.paint()
    h.lastIndex = -1
    h.step2()
  }
  /** Build a state's level 2 and forget folds of events it no longer has. */
  function makeL2(d: UiRun, st: UiScenario['states'][number]): L2.Level2Graph {
    const gg = L2.build(st, d.scenario.global_events, d.scenario.on_unknown, null, null, d.run?.viewport ?? d.scenario.viewport)
    gg.key = L2.level2Key(st, d.scenario.global_events)
    // where the author dragged its nodes and groups (panel layout)
    gg.off = new Map(Object.entries(store.l2Offsets(d.scenario.id, st.id)))
    // the nodes the author left collapsed
    const ck = (n: L2.PNode) => `l2:${st.id}:c:${L2.offKey(n)}`
    for (const n of L2.nodesOf(gg))
      if (store.foldOf(d.scenario.id, ck(n))) {
        n.folded = true
        n.ck = 1
      }
    L2.relayout(gg)
    store.keepFolds(d.scenario.id, [...(gg.section ? [gg.section.key] : []), ...gg.groups2.map((x) => x.key), ...L2.nodesOf(gg).map(ck)], `l2:${st.id}:`)
    return gg
  }

  /** Back to level 1 at once (a new scenario, or nothing to leave). */
  function dropLevel2(): void {
    const was = h.at
    h.g2 = null
    h.at = { kind: 'states' }
    h.clearLevel2()
    // the store still names the state left: back to level 1 there too. One naming another state
    // (a review going from one state's level 2 into another's) is where to go next: kept
    if (levelKey(store.level) === levelKey(was)) store.leave()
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
      h.takeView()
      // n is the zoom the queued wheel asked for, as a power of e (see wheelZoomLog)
      h.setView(zoomAbout(h.getView(), h.getView().s * Math.exp(w.n), w.x, w.y))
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
