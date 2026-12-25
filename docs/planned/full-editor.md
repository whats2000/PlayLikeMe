# The full editor

Status: later, only if needed; not approved for building. Part of [the design](../design.md).

Not part of milestone 1. It is considered only after recording is mature
(milestone 2), and built only if people turn out to need it: with a recording
and an agent, building by hand may never be wanted. The design is kept here so
that nothing built earlier rules it out.

The editor works the way ComfyUI does: nodes on a canvas, wired by typed
connections, parameters as widgets on each node, and every node showing its
output. It does not copy Klick'r's screens, but it must be as easy to pick
up. It has two levels: the state graph, and inside each state its events as
node wiring (frame -> preprocess -> detect -> decide -> act).

- **Add a node** from a searchable menu on the canvas, or **draw a box on
  the game frame**: the box becomes a Match condition with the crop as its
  template and the box as its region, already wired to the frame and tested
  on the spot. Reading a number works the same way.
- **Preprocess** nodes sit between the frame and a detector: crop,
  grayscale, colour mask, threshold, scale, blur, invert. A detector fed by a
  preprocess chain runs its template through the same chain, so like is
  always compared with like.
- **Every node shows its output**, as ComfyUI's preview does: preprocess
  nodes show the processed image, detectors their box, score and bar,
  readers the value they read, conditions their verdict (true, false or
  unknown). Changing a widget re-runs the chain on the current frame at
  once, so the effect of a threshold or a colour range is visible before it
  is saved.
- **Live view:** while a scenario runs, or a recording replays, the canvas
  shows each node's latest output and lights the path that fired, so the
  author watches how the graph handles each frame. It is the same evidence
  the incidents and the agent receive.
- **Test** any node, event or state on the live frame or a recording frame
  before saving.
- **Reorder, disable and delete** nodes, events and states; undo through
  the version history.
- Pattern nodes are nodes with parameters, so they appear as single nodes
  with widgets and can be expanded to show their wiring.
