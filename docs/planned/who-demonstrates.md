# Who demonstrates

Status: planned, not approved for building. Part of [the design](../design.md).

**"Me" is whoever demonstrates: the author or an AI agent.** Both produce the
same recording, and everything after it is the same: infer the graph, verify
by replay, go live. An agent works toward a goal the author sets, its play is
turned into a scenario, and from then on the Runner plays it without the
agent.

- A recording names who demonstrated each step and may hold the step's
  **intent**: the screen it was taken for and why, what was acted on, and what
  was expected next. An agent writes it as it plays; for an author's steps it
  may be empty, guessed later and confirmed by them.
- The two may alternate in one recording. An author's correction of an agent's
  step is kept as a demonstration.
- A goal says how to tell it is reached. Several passes are needed, as one
  covers only the path that went well, and steps that were mistakes are left
  out, with the author confirming.
- An agent's timing is thinking time, not play: the graph never learns its
  pacing from it.
- An agent's input is sent only under the approval mode the author chose in
  the panel, and every step is shown there. The author alone sets the goal and
  decides what goes live.

Order, each usable on its own:

1. Record the author's play, with intent, in this format.
2. The agent turns a recording into a draft scenario, verified by replay.
3. The agent demonstrates toward a goal; the author approves each step in the
   panel.
4. Approval without waiting, then free exploration behind a warning, with
   limits. It cannot reliably tell which actions are irreversible, and the
   warning says so.

Until step 3 is built, no MCP tool sends input to a game. The current work is
the operating panel (runs, incidents, handing over to the agent); none of this
belongs to it.
